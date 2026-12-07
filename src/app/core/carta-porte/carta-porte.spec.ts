import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { OperadorApiEjemplo } from '../api/ejemplo/operador-api-ejemplo';
import { VIAJE_CON_CARTA_PORTE_EJEMPLO } from '../api/ejemplo/datos-ejemplo';
import { CAMPOS_CARTA_PORTE } from '../api/carta-porte.modelos';
import { CODIGOS_CARTA_PORTE, ErrorApiOperador, OPERADOR_API } from '../api/operador-api';
import { Viaje } from '../api/operador-api.modelos';
import { MensajesService } from '../mensajes/mensajes.service';
import { ColaReportesService } from '../reportes/cola-reportes.service';
import { SesionService } from '../sesion/sesion.service';
import { AsignacionService } from '../viaje/asignacion.service';
import { MiViajePage } from '../../features/viaje/mi-viaje.page';
import { ViajePage } from '../../features/viaje/viaje.page';
import {
  EntornoPruebas,
  configurar,
  crearEntorno,
  entrarComo,
  ponerEnLinea,
} from '../../testing/entorno-pruebas';
import {
  ALMACEN_CARTAS_PORTE,
  AlmacenCartasPorteIndexedDb,
  claveCartaPorte,
} from './almacen-cartas-porte';
import { ABRIR_PDF, CartaPorteService } from './carta-porte.service';

const OPERADOR = 'ej-op-8112345678';
const SALIDA = 'ej-sal-418';
const DINERO = /\$|importe|subtotal|total|tarifa|precio|costo|forma de pago|iva\b|monto/i;

interface Ctx {
  e: EntornoPruebas;
  api: OperadorApiEjemplo;
  servicio: CartaPorteService;
  abiertos: { pdf: Blob; nombre: string }[];
  viaje: (id: string) => Viaje;
}

async function iniciar(e: EntornoPruebas = crearEntorno()): Promise<Ctx> {
  const abiertos: { pdf: Blob; nombre: string }[] = [];
  configurar(e, [
    {
      provide: ABRIR_PDF,
      useValue: (pdf: Blob, nombre: string) => (abiertos.push({ pdf, nombre }), true),
    },
  ]);
  await entrarComo();
  await TestBed.inject(AsignacionService).cargar();
  const viaje = (id: string) =>
    TestBed.inject(AsignacionService)
      .asignacion()!
      .salida!.viajes.find((v) => v.id === id)!;
  return {
    e,
    api: TestBed.inject(OPERADOR_API) as OperadorApiEjemplo,
    servicio: TestBed.inject(CartaPorteService),
    abiertos,
    viaje,
  };
}

const enDisco = (e: EntornoPruebas) => new AlmacenCartasPorteIndexedDb(e.idb).todas();

async function codigoDe(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
  } catch (e) {
    return (e as ErrorApiOperador).codigo;
  }
  throw new Error('Se esperaba un error');
}

describe('Carta Porte de ejemplo (sin servidor)', () => {
  it('el viaje 2 está timbrado DE PRUEBAS; solo los campos del contrato, sin dinero', async () => {
    const { api } = await iniciar();
    const e = await api.estadoCartaPorte(VIAJE_CON_CARTA_PORTE_EJEMPLO);
    expect(Object.keys(e).sort()).toEqual([...CAMPOS_CARTA_PORTE].sort());
    expect(e).toMatchObject({
      viajeId: 'ej-via-771',
      viajeFolio: 'VIA-2026-00771',
      timbrada: true,
      esDePruebas: true,
    });
    expect(JSON.stringify(e)).not.toMatch(DINERO);
  });

  it('su PDF de muestra es un PDF válido que dice "PRUEBAS, sin validez fiscal" y no trae importes', async () => {
    const { api } = await iniciar();
    const pdf = await api.pdfCartaPorte(VIAJE_CON_CARTA_PORTE_EJEMPLO);
    expect(pdf.type).toBe('application/pdf');
    const texto = await pdf.text();
    expect(texto.startsWith('%PDF-1.4')).toBe(true);
    expect(texto.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(texto).toContain('PRUEBAS, sin validez fiscal');
    expect(texto).toContain('VIA-2026-00771');
    // Fuera de las frases que dicen que NO trae importes, nada de dinero.
    expect(
      texto.replace(/no lleva tarifas, importes ni forma de pago|sin importes/gi, ''),
    ).not.toMatch(DINERO);
  });

  it('reglas de acceso como las evidencias: sin timbrar 409, vacío 404, salida cerrada hace más de 72 h 409', async () => {
    const { api } = await iniciar();
    expect((await api.estadoCartaPorte('ej-via-772')).timbrada).toBe(false);
    expect(await codigoDe(api.pdfCartaPorte('ej-via-772'))).toBe(CODIGOS_CARTA_PORTE.noTimbrada);
    expect(await codigoDe(api.estadoCartaPorte('ej-via-770'))).toBe(
      CODIGOS_CARTA_PORTE.viajeNoEncontrado,
    );
    expect(await codigoDe(api.estadoCartaPorte('otro'))).toBe(
      CODIGOS_CARTA_PORTE.viajeNoEncontrado,
    );
    api.cerrarSalida(OPERADOR);
    expect((await api.estadoCartaPorte('ej-via-771')).timbrada).toBe(true); // cerrada hace menos de 72 h
    api.vencerSalidaCerrada(OPERADOR);
    expect(await codigoDe(api.estadoCartaPorte('ej-via-771'))).toBe(
      CODIGOS_CARTA_PORTE.salidaCerrada,
    );
  });
});

describe('CartaPorteService: el PDF sin importes guardado en el teléfono para verlo sin señal', () => {
  it('timbrada: consulta, descarga con el token y la GUARDA; el PDF se abre después SIN SEÑAL', async () => {
    const { e, servicio, abiertos, viaje } = await iniciar();
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    expect(servicio.vista('ej-via-771')).toEqual({
      tipo: 'timbrada',
      esDePruebas: true,
      guardada: true,
      folio: 'VIA-2026-00771',
    });
    const guardadas = await enDisco(e);
    expect(guardadas.map((c) => [c.clave, c.salidaId, c.viajeFolio])).toEqual([
      [claveCartaPorte(OPERADOR, 'ej-via-771'), SALIDA, 'VIA-2026-00771'],
    ]);
    expect(guardadas[0].pdf.byteLength).toBeGreaterThan(100);
    // Sin señal: se abre lo guardado (no hay petición).
    ponerEnLinea(e, false);
    expect(await servicio.abrir('ej-via-771')).toBe('abierta');
    expect(abiertos[0].nombre).toBe('Carta-Porte-VIA-2026-00771.pdf');
    expect(abiertos[0].pdf.type).toBe('application/pdf');
    expect(await abiertos[0].pdf.text()).toContain('%PDF-');
  });

  it('con la app abierta de nuevo y sin señal, la copia guardada sigue disponible', async () => {
    const primero = await iniciar();
    await primero.servicio.consultar(primero.viaje('ej-via-771'), SALIDA);
    TestBed.resetTestingModule();
    const e = crearEntorno({ idb: primero.e.idb, almacenLocal: primero.e.almacenLocal });
    const { servicio, viaje } = await iniciar(e);
    ponerEnLinea(e, false);
    const pide = vi.spyOn(TestBed.inject(OPERADOR_API), 'estadoCartaPorte');
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    expect(pide).not.toHaveBeenCalled();
    expect(servicio.vista('ej-via-771')).toMatchObject({ tipo: 'timbrada', guardada: true });
  });

  it('no se vuelve a descargar si no cambió; sí si la oficina volvió a timbrar', async () => {
    const { api, servicio, viaje } = await iniciar();
    const pdf = vi.spyOn(api, 'pdfCartaPorte');
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    expect(pdf).toHaveBeenCalledTimes(1);
    api.timbrarCartaPorte('ej-via-771', false); // otra fecha y ya sin pruebas
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    expect(pdf).toHaveBeenCalledTimes(2);
    expect(servicio.vista('ej-via-771')).toMatchObject({
      tipo: 'timbrada',
      esDePruebas: false,
      guardada: true,
    });
  });

  it('sin timbrar: "Pídala a la oficina"; al recuperar la señal vuelve a consultar (la oficina pudo timbrar después)', async () => {
    const { e, api, servicio, viaje } = await iniciar();
    await servicio.consultar(viaje('ej-via-772'), SALIDA);
    expect(servicio.vista('ej-via-772')).toEqual({ tipo: 'no-timbrada' });
    ponerEnLinea(e, false);
    api.timbrarCartaPorte('ej-via-772');
    ponerEnLinea(e, true);
    await vi.waitFor(() =>
      expect(servicio.vista('ej-via-772')).toMatchObject({ tipo: 'timbrada', guardada: true }),
    );
  });

  it('sin señal y sin copia: se dirá que se descargará con señal; al volver la señal se descarga sola', async () => {
    const { e, servicio, viaje } = await iniciar();
    ponerEnLinea(e, false);
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    expect(servicio.vista('ej-via-771')).toEqual({ tipo: 'sin-senal' });
    expect(await servicio.abrir('ej-via-771')).toBe('sin-senal');
    ponerEnLinea(e, true);
    await vi.waitFor(() =>
      expect(servicio.vista('ej-via-771')).toMatchObject({ tipo: 'timbrada', guardada: true }),
    );
  });

  it('409 OPERADOR_SALIDA_CERRADA: se oculta y el PDF ya guardado se CONSERVA', async () => {
    const { e, api, servicio, viaje } = await iniciar();
    const v = viaje('ej-via-771');
    await servicio.consultar(v, SALIDA);
    api.cerrarSalida(OPERADOR);
    api.vencerSalidaCerrada(OPERADOR);
    await servicio.consultar(v, SALIDA);
    expect(servicio.vista('ej-via-771')).toEqual({ tipo: 'oculta' });
    expect(await enDisco(e)).toHaveLength(1);
  });

  it('al terminar o cambiar de salida (según el servidor) se borran los PDF de las salidas anteriores', async () => {
    const { e, api, servicio, viaje } = await iniciar();
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    // Una de otra salida, que quedó de antes.
    const vieja = {
      ...(await enDisco(e))[0],
      clave: claveCartaPorte(OPERADOR, 'viejo'),
      viajeId: 'viejo',
      salidaId: 'sal-anterior',
    };
    await TestBed.inject(ALMACEN_CARTAS_PORTE).guardar(vieja);
    await TestBed.inject(AsignacionService).cargar();
    await vi.waitFor(async () =>
      expect((await enDisco(e)).map((c) => c.salidaId)).toEqual([SALIDA]),
    );
    api.cerrarSalida(OPERADOR);
    await TestBed.inject(AsignacionService).cargar();
    await vi.waitFor(async () => expect(await enDisco(e)).toEqual([]));
  });

  it('una copia vieja de la asignación (sin señal) no borra nada', async () => {
    const { e, servicio, viaje } = await iniciar();
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    ponerEnLinea(e, false);
    await TestBed.inject(AsignacionService).cargar();
    expect(await enDisco(e)).toHaveLength(1);
  });

  it('al salir de la sesión se borran los PDF de ese operador', async () => {
    const { e, servicio, viaje } = await iniciar();
    await servicio.consultar(viaje('ej-via-771'), SALIDA);
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await TestBed.inject(SesionService).salir();
    expect(await enDisco(e)).toEqual([]);
  });
});

describe('Renglón "Carta Porte" en Mi viaje y en el detalle', () => {
  /** El operador termina el viaje 1 (vacío): el que toca es el 2, cargado y timbrado de pruebas. */
  async function hastaElViajeCargado(): Promise<void> {
    const cola = TestBed.inject(ColaReportesService);
    for (const estatus of ['EnTransitoVacio', 'EnPatio'] as const) {
      await cola.registrar({
        tipo: 'estatus',
        viajeId: 'ej-via-770',
        estatus,
        ocurrioEn: '2026-11-23T16:00:00Z',
        ubicacion: null,
        nota: null,
        resumen: 'Viaje 1',
      });
    }
    await cola.inactivo();
  }
  const limpio = (n: Element | null) => n?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

  it('Mi viaje con el viaje cargado timbrado: renglón "Carta Porte" con "PRUEBAS, sin validez fiscal" que abre el PDF', async () => {
    const { abiertos } = await iniciar();
    await hastaElViajeCargado();
    const f = TestBed.createComponent(MiViajePage);
    const el = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(el.querySelector('.tarjeta-ruta .carta-porte')).not.toBeNull();
    });
    const renglon = el.querySelector<HTMLButtonElement>('.tarjeta-ruta .carta-porte')!;
    expect(limpio(renglon.querySelector('.cp-titulo'))).toBe('Carta Porte');
    expect(limpio(renglon.querySelector('.cp-pruebas'))).toBe('PRUEBAS, sin validez fiscal');
    // Va después del renglón de la hoja de ruta, en la misma tarjeta; el botón principal sigue fijo aparte.
    expect(
      el.querySelector('.renglon-hoja')!.compareDocumentPosition(renglon) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(el.querySelector('app-panel-avance')!.classList).toContain('fija');
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(renglon.querySelector('.cp-detalle')).toBeNull(); // ya quedó guardada
    });
    renglon.click();
    await vi.waitFor(() => expect(abiertos).toHaveLength(1));
    expect(el.textContent).not.toMatch(DINERO);
  });

  it('el viaje vacío no muestra nada de Carta Porte (y no se consulta)', async () => {
    const { api } = await iniciar();
    const pide = vi.spyOn(api, 'estadoCartaPorte');
    const f = TestBed.createComponent(MiViajePage);
    await f.whenStable();
    expect((f.nativeElement as HTMLElement).querySelector('app-renglon-carta-porte')).toBeNull();
    expect(pide).not.toHaveBeenCalled();
  });

  it('detalle de un viaje sin timbrar: "La Carta Porte todavía no está timbrada. Pídala a la oficina."', async () => {
    await iniciar();
    const f = TestBed.createComponent(ViajePage);
    f.componentRef.setInput('id', 'ej-via-772');
    const el = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(limpio(el.querySelector('.cp-aviso'))).toBe(
        'La Carta Porte todavía no está timbrada. Pídala a la oficina.',
      );
    });
    expect(el.querySelector('.carta-porte')).toBeNull();
  });

  it('sin señal y sin copia: un mensaje claro de que se descargará cuando haya señal', async () => {
    const { e } = await iniciar();
    ponerEnLinea(e, false);
    const f = TestBed.createComponent(ViajePage);
    f.componentRef.setInput('id', 'ej-via-771');
    const el = f.nativeElement as HTMLElement;
    await vi.waitFor(async () => {
      await f.whenStable();
      expect(limpio(el.querySelector('.cp-aviso'))).toBe(
        'Carta Porte: sin señal. Se descargará sola cuando haya señal.',
      );
    });
    expect(TestBed.inject(MensajesService)).toBeTruthy();
  });
});
