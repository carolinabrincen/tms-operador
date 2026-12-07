import {
  DestroyRef,
  Injectable,
  InjectionToken,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ahoraIsoUtc } from '../../shared/utils/zona-negocio.util';
import { CODIGOS_CARTA_PORTE, OPERADOR_API, comoErrorApi } from '../api/operador-api';
import { Viaje } from '../api/operador-api.modelos';
import { ConexionService } from '../conexion/conexion.service';
import { RELOJ } from '../plataforma';
import { AlmacenSesion, MENSAJE_SESION_VENCIDA } from '../sesion/almacen-sesion';
import { AsignacionService } from '../viaje/asignacion.service';
import { ALMACEN_CARTAS_PORTE, CartaPorteLocal, claveCartaPorte } from './almacen-cartas-porte';

/**
 * Lo que la pantalla muestra de la Carta Porte de un viaje:
 *  - consultando: aún no se sabe (no se muestra nada).
 *  - timbrada: renglón "Carta Porte" (con "PRUEBAS, sin validez fiscal" si aplica). `guardada` = el PDF ya está en el
 *    teléfono y se abre sin señal.
 *  - no-timbrada: "La Carta Porte todavía no está timbrada. Pídala a la oficina."
 *  - oculta: no se muestra (salida cerrada hace más de 72 h, viaje que no es suyo, vacío).
 *  - sin-senal: sin señal y sin copia guardada: se descargará cuando haya señal.
 *  - error: el servidor no respondió bien y no hay copia: se intentará de nuevo.
 */
export type VistaCartaPorte =
  | { tipo: 'consultando' }
  | { tipo: 'timbrada'; esDePruebas: boolean; guardada: boolean; folio: string }
  | { tipo: 'no-timbrada' }
  | { tipo: 'oculta' }
  | { tipo: 'sin-senal' }
  | { tipo: 'error' };

/**
 * Abre un PDF con el visor del teléfono. Devuelve false si no se pudo (p. ej. el navegador bloqueó la ventana).
 * Token para poder reemplazarlo en pruebas (jsdom no tiene visor).
 */
export const ABRIR_PDF = new InjectionToken<(pdf: Blob, nombre: string) => boolean>('ABRIR_PDF', {
  providedIn: 'root',
  factory: () => {
    const documento = inject(DOCUMENT);
    return (pdf: Blob, nombre: string) => {
      const ventana = documento.defaultView;
      if (!ventana?.URL?.createObjectURL) return false;
      const url = ventana.URL.createObjectURL(pdf);
      // En una pestaña nueva lo abre el visor del navegador; si la bloquea, se descarga y lo abre el visor del teléfono.
      // Sin 'noopener': con esa opción open() siempre devuelve null (y la liga blob: es del mismo origen).
      const abierta = ventana.open(url, '_blank');
      if (!abierta) {
        const a = documento.createElement('a');
        a.href = url;
        a.download = nombre;
        a.rel = 'noopener';
        a.click();
      }
      ventana.setTimeout(() => ventana.URL.revokeObjectURL(url), 60_000);
      return true;
    };
  },
});

/** Resultado de tocar "Carta Porte". */
export type ResultadoAbrir = 'abierta' | 'sin-senal' | 'no-timbrada' | 'no-disponible' | 'error';

/**
 * Carta Porte SIN IMPORTES de los viajes cargados (contrato 13f).
 *  - Consulta el estado (GET viajes/{id}/carta-porte). Timbrada: descarga el PDF con el token y lo GUARDA en el
 *    teléfono (IndexedDB) para abrirlo sin señal; se vuelve a descargar solo si cambió la fecha de timbrado.
 *  - Al recuperar la señal vuelve a consultar: la oficina pudo timbrar después.
 *  - 409 OPERADOR_SALIDA_CERRADA: no se muestra, y el PDF ya guardado se conserva.
 *  - Al cambiar o terminar la salida (asignación leída del servidor), y al cerrar sesión, se borran los PDF de las
 *    salidas anteriores.
 * Nunca pide el XML ni el PDF del proveedor; nunca recibe importes.
 */
@Injectable({ providedIn: 'root' })
export class CartaPorteService {
  private readonly api = inject(OPERADOR_API);
  private readonly almacen = inject(ALMACEN_CARTAS_PORTE);
  private readonly sesion = inject(AlmacenSesion);
  private readonly conexion = inject(ConexionService);
  private readonly asignacion = inject(AsignacionService);
  private readonly reloj = inject(RELOJ);
  private readonly abrirPdf = inject(ABRIR_PDF);

  private readonly vistasSig = signal<Readonly<Record<string, VistaCartaPorte>>>({});
  /** Viajes consultados (para volver a consultar al recuperar la señal), con su salida. */
  private readonly consultados = new Map<string, { viaje: Viaje; salidaId: string }>();
  private readonly enCurso = new Map<string, Promise<void>>();

  constructor() {
    const baja = this.conexion.alRecuperar(() => {
      for (const { viaje, salidaId } of this.consultados.values())
        void this.consultar(viaje, salidaId);
    });
    inject(DestroyRef).onDestroy(baja);
    // Salida terminada o distinta (según el servidor, no una copia vieja): fuera los PDF de las anteriores.
    effect(() => {
      const a = this.asignacion.asignacion();
      if (!a || this.asignacion.desdeCopia()) return;
      const salidaId = a.salida?.id ?? null;
      untracked(() => void this.borrarOtrasSalidas(salidaId));
    });
  }

  vista(viajeId: string): VistaCartaPorte {
    return this.vistasSig()[viajeId] ?? { tipo: 'consultando' };
  }

  /** Consulta el estado de un viaje cargado y, si está timbrada, deja el PDF guardado en el teléfono. */
  consultar(viaje: Viaje, salidaId: string): Promise<void> {
    if (viaje.tipo !== 'cargado') {
      this.poner(viaje.id, { tipo: 'oculta' });
      return Promise.resolve();
    }
    this.consultados.set(viaje.id, { viaje, salidaId });
    let p = this.enCurso.get(viaje.id);
    if (!p) {
      p = this.consultarAhora(viaje, salidaId).finally(() => this.enCurso.delete(viaje.id));
      this.enCurso.set(viaje.id, p);
    }
    return p;
  }

  /** "Carta Porte": abre el PDF guardado; si aún no está y hay señal, lo descarga primero. */
  async abrir(viajeId: string): Promise<ResultadoAbrir> {
    const operadorId = this.sesion.operadorId();
    if (!operadorId) return 'error';
    let copia = await this.leerCopia(operadorId, viajeId);
    if (!copia) {
      const c = this.consultados.get(viajeId);
      if (!this.conexion.enLinea()) return 'sin-senal';
      if (!c) return 'error';
      await this.consultar(c.viaje, c.salidaId);
      copia = await this.leerCopia(operadorId, viajeId);
      if (!copia) {
        const v = this.vista(viajeId).tipo;
        return v === 'no-timbrada'
          ? 'no-timbrada'
          : v === 'oculta'
            ? 'no-disponible'
            : v === 'sin-senal'
              ? 'sin-senal'
              : 'error';
      }
    }
    const pdf = new Blob([copia.pdf], { type: 'application/pdf' });
    return this.abrirPdf(pdf, `Carta-Porte-${copia.viajeFolio}.pdf`) ? 'abierta' : 'error';
  }

  /** Al cerrar sesión: fuera los PDF de ese operador. */
  async olvidar(operadorId: string | null): Promise<void> {
    this.consultados.clear();
    this.vistasSig.set({});
    if (!operadorId) return;
    for (const c of await this.todasDe(operadorId)) await this.almacen.eliminar(c.clave);
  }

  // ------------------------------------------------------------------ internos

  private async consultarAhora(viaje: Viaje, salidaId: string): Promise<void> {
    const operadorId = this.sesion.operadorId();
    if (!operadorId) return;
    const copia = await this.leerCopia(operadorId, viaje.id);
    const conCopia = (c: CartaPorteLocal): VistaCartaPorte => ({
      tipo: 'timbrada',
      esDePruebas: c.esDePruebas,
      guardada: true,
      folio: c.viajeFolio,
    });
    if (!this.conexion.enLinea()) {
      this.poner(viaje.id, copia ? conCopia(copia) : { tipo: 'sin-senal' });
      return;
    }
    try {
      const estado = await this.api.estadoCartaPorte(viaje.id);
      if (!estado.timbrada) {
        // Sin timbrar (o el viaje se canceló): un PDF guardado antes ya no vale.
        if (copia) await this.almacen.eliminar(copia.clave);
        this.poner(viaje.id, { tipo: 'no-timbrada' });
        return;
      }
      const vigente =
        copia &&
        copia.fechaTimbrado === estado.fechaTimbrado &&
        copia.esDePruebas === estado.esDePruebas;
      if (vigente) {
        this.poner(viaje.id, conCopia(copia));
        return;
      }
      this.poner(viaje.id, {
        tipo: 'timbrada',
        esDePruebas: estado.esDePruebas,
        guardada: false,
        folio: estado.viajeFolio,
      });
      const pdf = await this.api.pdfCartaPorte(viaje.id);
      if (this.sesion.operadorId() !== operadorId) return;
      await this.almacen.guardar({
        clave: claveCartaPorte(operadorId, viaje.id),
        operadorId,
        salidaId,
        viajeId: viaje.id,
        viajeFolio: estado.viajeFolio,
        esDePruebas: estado.esDePruebas,
        fechaTimbrado: estado.fechaTimbrado,
        guardadaEn: ahoraIsoUtc(this.reloj()),
        pdf: await pdf.arrayBuffer(),
      });
      this.poner(viaje.id, {
        tipo: 'timbrada',
        esDePruebas: estado.esDePruebas,
        guardada: true,
        folio: estado.viajeFolio,
      });
    } catch (e) {
      const error = comoErrorApi(e);
      if (error.tipo === 'sesion') {
        this.sesion.vencer(MENSAJE_SESION_VENCIDA);
        return;
      }
      if (
        error.codigo === CODIGOS_CARTA_PORTE.salidaCerrada ||
        error.codigo === CODIGOS_CARTA_PORTE.viajeNoEncontrado
      ) {
        // Se oculta; el PDF ya guardado se conserva (se borra al cambiar o terminar la salida).
        this.poner(viaje.id, { tipo: 'oculta' });
        return;
      }
      if (error.codigo === CODIGOS_CARTA_PORTE.noTimbrada) {
        this.poner(viaje.id, { tipo: 'no-timbrada' });
        return;
      }
      // Sin señal o el servidor falló: lo guardado sigue sirviendo; si no hay, se intentará al volver la señal.
      if (copia) this.poner(viaje.id, conCopia(copia));
      else
        this.poner(
          viaje.id,
          error.tipo === 'sin-conexion' ? { tipo: 'sin-senal' } : { tipo: 'error' },
        );
    }
  }

  private async borrarOtrasSalidas(salidaId: string | null): Promise<void> {
    const operadorId = this.sesion.operadorId();
    if (!operadorId) return;
    try {
      for (const c of await this.todasDe(operadorId))
        if (c.salidaId !== salidaId) await this.almacen.eliminar(c.clave);
    } catch {
      // Si no se pudo borrar ahora, se intentará con la siguiente lectura de la asignación.
    }
  }

  private async todasDe(operadorId: string): Promise<CartaPorteLocal[]> {
    return (await this.almacen.todas()).filter((c) => c.operadorId === operadorId);
  }

  private async leerCopia(operadorId: string, viajeId: string): Promise<CartaPorteLocal | null> {
    try {
      return await this.almacen.obtener(claveCartaPorte(operadorId, viajeId));
    } catch {
      return null;
    }
  }

  private poner(viajeId: string, v: VistaCartaPorte): void {
    this.vistasSig.update((m) => ({ ...m, [viajeId]: v }));
  }
}
