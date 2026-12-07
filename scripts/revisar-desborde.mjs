// Revisión de desplazamiento horizontal: ninguna pantalla debe medir más que el ancho del teléfono.
//
// Abre cada pantalla (datos de ejemplo) en Chrome sin ventana a 360, 390 y 412 px de ancho, también con las hojas y
// secciones desplegables abiertas, y falla si la página se puede desplazar de lado. Dice qué elementos se salen.
//
// Uso (con la app corriendo con datos de ejemplo, p. ej. `npm start`):
//   npm run revisar:desborde                      → http://localhost:4300
//   node scripts/revisar-desborde.mjs http://localhost:4311
// Chrome: se busca en la ruta habitual de Windows; otra ruta con la variable CHROME.
// Sin dependencias: usa el protocolo de depuración de Chrome con fetch y WebSocket de Node 22.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = (process.argv[2] ?? 'http://localhost:4300').replace(/\/$/, '');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PUERTO = 9400 + Math.floor(Math.random() * 400);
const ANCHOS = [360, 390, 412];
/** Letra normal y letra grande del sistema (el tamaño de 1rem que da el teléfono). */
const LETRAS = [100, 130];
const SESION = { operadorId: 'ej-op-8112345678', nombre: 'Operador de ejemplo', celularTerminacion: '5678' };

/** Pantallas y lo que se abre en ellas antes de medir (clics por selector, en orden). */
const PANTALLAS = [
  { ruta: '/acceso', sesion: false },
  { ruta: '/viaje' },
  { ruta: '/viaje', nombre: 'Mi viaje · hoja de incidencia', clics: ['.fila .incidencia'] },
  { ruta: '/viaje/ej-via-771', nombre: '/viaje/ej-via-771 (Carta Porte timbrada de pruebas)' },
  { ruta: '/viaje/ej-via-772', nombre: '/viaje/ej-via-772 (Carta Porte sin timbrar)' },
  { ruta: '/hoja-ruta' },
  { ruta: '/hoja-ruta', nombre: 'Hoja de ruta · todo desplegado', clics: ['.ver-datos-salida', '.ver-todas', 'details.mas-datos summary'] },
  { ruta: '/hoja-ruta', nombre: 'Hoja de ruta · lista de tramos', clics: ['.ver-otros'] },
  { ruta: '/hoja-ruta', nombre: 'Hoja de ruta · tramo 3', clics: ['.ver-otros', '.lista-tramos li:nth-child(3) .tramo-opcion', '.ver-todas', 'details.mas-datos summary'] },
  { ruta: '/reportes' },
  { ruta: '/evidencias' },
  { ruta: '/cuenta' },
  { ruta: '/cuenta', nombre: 'Mi cuenta · salir', clics: ['.salir'] },
];

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(join(tmpdir(), 'revisar-desborde-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PUERTO}`, `--user-data-dir=${perfil}`, '--no-first-run', 'about:blank']);

let ws;
let n = 0;
const pendientes = new Map();
const cdp = (method, params = {}) =>
  new Promise((ok) => {
    pendientes.set(++n, (m) => ok(m.result));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const js = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value;

/** Lo que se sale del ancho: los elementos cuya orilla derecha pasa el ancho de la ventana (los más profundos). */
const MEDIR = `(() => {
  const ancho = document.documentElement.clientWidth;
  const desborde = document.documentElement.scrollWidth - ancho;
  const fuera = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.right > ancho + 0.5 || r.left < -0.5) {
      // Solo el más profundo: si un hijo también se sale, se informa el hijo.
      const hijoFuera = [...el.children].some((h) => { const q = h.getBoundingClientRect(); return q.width && (q.right > ancho + 0.5 || q.left < -0.5); });
      if (!hijoFuera) {
        const nombre = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 3).map((c) => '.' + c).join('');
        fuera.push(nombre + ' (' + Math.round(r.left) + '…' + Math.round(r.right) + ' px)');
      }
    }
  }
  return { ancho, desborde, fuera: [...new Set(fuera)].slice(0, 8) };
})()`;

let fallas = 0;
try {
  let url;
  for (let i = 0; i < 75 && !url; i++) {
    try {
      url = (await (await fetch(`http://127.0.0.1:${PUERTO}/json`)).json()).find((x) => x.type === 'page')?.webSocketDebuggerUrl;
    } catch {}
    if (!url) await espera(200);
  }
  if (!url) throw new Error(`No se pudo abrir Chrome (${CHROME}).`);
  ws = new WebSocket(url);
  await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendientes.has(m.id)) (pendientes.get(m.id)(m), pendientes.delete(m.id));
  });
  await cdp('Page.enable');

  for (const letra of LETRAS)
  for (const ancho of ANCHOS) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: ancho, height: 800, deviceScaleFactor: 1, mobile: true });
    for (const p of PANTALLAS) {
      await cdp('Page.navigate', { url: `${BASE}/acceso` });
      await espera(1500);
      await cdp('Storage.clearDataForOrigin', { origin: new URL(BASE).origin, storageTypes: 'all' });
      await js(`localStorage.clear(); ${p.sesion === false ? '' : `localStorage.setItem('ct-operador.sesion', ${JSON.stringify(JSON.stringify(SESION))})`}`);
      await cdp('Page.navigate', { url: `${BASE}${p.ruta}` });
      await espera(2500);
      if (letra !== 100) await js(`document.documentElement.style.fontSize = '${letra}%'`);
      for (const sel of p.clics ?? []) {
        await js(`(() => { for (const b of document.querySelectorAll(${JSON.stringify(sel)})) b.click(); })()`);
        await espera(500);
      }
      const r = await js(MEDIR);
      const nombre = `${p.nombre ?? p.ruta}${letra !== 100 ? ` · letra ${letra} %` : ''}`;
      if (r.desborde > 0) {
        fallas++;
        console.log(`✗ ${ancho} px · ${nombre}: se desplaza ${r.desborde} px de lado. Se salen: ${r.fuera.join(', ') || '(no se identificó)'}`);
      } else {
        console.log(`✓ ${ancho} px · ${nombre}`);
      }
    }
  }
} finally {
  ws?.close();
  chrome.kill();
  await espera(800);
  try {
    rmSync(perfil, { recursive: true, force: true });
  } catch {}
}
console.log(fallas ? `\n${fallas} pantalla(s) con desplazamiento lateral.` : '\nNinguna pantalla se desplaza de lado.');
process.exit(fallas ? 1 : 0);
