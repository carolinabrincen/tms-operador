import { InjectionToken } from '@angular/core';
import {
  TABLA_CARTAS_PORTE,
  abrirBaseDatos,
  comoPromesa,
  transaccionTerminada,
} from '../almacen/base-datos';
import { IsoUtc } from '../api/operador-api.modelos';

/**
 * El PDF de la Carta Porte SIN IMPORTES guardado en el teléfono, para abrirlo sin señal durante el viaje (es lo que el
 * operador muestra en una revisión). Solo los datos del contrato y el archivo; nunca importes.
 */
export interface CartaPorteLocal {
  /** `${operadorId}|${viajeId}`: en un teléfono compartido, cada operador ve solo las suyas. */
  clave: string;
  operadorId: string;
  /** Salida a la que pertenece el viaje: al cambiar o terminar la salida, se borra. */
  salidaId: string;
  viajeId: string;
  viajeFolio: string;
  esDePruebas: boolean;
  fechaTimbrado: IsoUtc | null;
  guardadaEn: IsoUtc;
  /** Los bytes del PDF (ArrayBuffer: IndexedDB los guarda tal cual en cualquier navegador). */
  pdf: ArrayBuffer;
}

export const claveCartaPorte = (operadorId: string, viajeId: string) => `${operadorId}|${viajeId}`;

export interface AlmacenCartasPorte {
  /** false = no hay IndexedDB: el PDF no queda para verlo sin señal después de cerrar la app. */
  readonly persistente: boolean;
  obtener(clave: string): Promise<CartaPorteLocal | null>;
  todas(): Promise<CartaPorteLocal[]>;
  guardar(c: CartaPorteLocal): Promise<void>;
  eliminar(clave: string): Promise<void>;
}

function esCartaPorteLocal(x: unknown): x is CartaPorteLocal {
  const c = x as CartaPorteLocal | null;
  return (
    !!c &&
    typeof c.clave === 'string' &&
    typeof c.operadorId === 'string' &&
    typeof c.salidaId === 'string' &&
    typeof c.viajeId === 'string' &&
    // No `instanceof`: lo que devuelve IndexedDB puede venir de otro contexto (otra ventana o un service worker).
    Object.prototype.toString.call(c.pdf) === '[object ArrayBuffer]'
  );
}

export class AlmacenCartasPorteMemoria implements AlmacenCartasPorte {
  readonly persistente: boolean = false;
  private readonly datos = new Map<string, CartaPorteLocal>();

  async obtener(clave: string): Promise<CartaPorteLocal | null> {
    const c = this.datos.get(clave);
    return c ? structuredClone(c) : null;
  }

  async todas(): Promise<CartaPorteLocal[]> {
    return [...this.datos.values()].map((c) => structuredClone(c));
  }

  async guardar(c: CartaPorteLocal): Promise<void> {
    this.datos.set(c.clave, structuredClone(c));
  }

  async eliminar(clave: string): Promise<void> {
    this.datos.delete(clave);
  }
}

/** En IndexedDB (la misma base que reportes y fotos). Si no abre, sigue en memoria. */
export class AlmacenCartasPorteIndexedDb implements AlmacenCartasPorte {
  private bd: Promise<IDBDatabase | null> | null = null;
  private respaldo: AlmacenCartasPorteMemoria | null = null;

  constructor(
    private readonly idb: IDBFactory,
    private readonly nombreBd?: string,
  ) {}

  get persistente(): boolean {
    return this.respaldo == null;
  }

  async obtener(clave: string): Promise<CartaPorteLocal | null> {
    const bd = await this.abrir();
    if (!bd) return this.respaldo!.obtener(clave);
    const tx = bd.transaction(TABLA_CARTAS_PORTE, 'readonly');
    const c = await comoPromesa(
      tx.objectStore(TABLA_CARTAS_PORTE).get(clave) as IDBRequest<unknown>,
    );
    return esCartaPorteLocal(c) ? c : null;
  }

  async todas(): Promise<CartaPorteLocal[]> {
    const bd = await this.abrir();
    if (!bd) return this.respaldo!.todas();
    const tx = bd.transaction(TABLA_CARTAS_PORTE, 'readonly');
    const todas = await comoPromesa(
      tx.objectStore(TABLA_CARTAS_PORTE).getAll() as IDBRequest<unknown[]>,
    );
    return todas.filter(esCartaPorteLocal);
  }

  async guardar(c: CartaPorteLocal): Promise<void> {
    const bd = await this.abrir();
    if (!bd) return this.respaldo!.guardar(c);
    const tx = bd.transaction(TABLA_CARTAS_PORTE, 'readwrite');
    tx.objectStore(TABLA_CARTAS_PORTE).put(c);
    await transaccionTerminada(tx);
  }

  async eliminar(clave: string): Promise<void> {
    const bd = await this.abrir();
    if (!bd) return this.respaldo!.eliminar(clave);
    const tx = bd.transaction(TABLA_CARTAS_PORTE, 'readwrite');
    tx.objectStore(TABLA_CARTAS_PORTE).delete(clave);
    await transaccionTerminada(tx);
  }

  private abrir(): Promise<IDBDatabase | null> {
    this.bd ??= abrirBaseDatos(this.idb, this.nombreBd).catch(() => {
      this.respaldo = new AlmacenCartasPorteMemoria();
      return null;
    });
    return this.bd;
  }
}

export const ALMACEN_CARTAS_PORTE = new InjectionToken<AlmacenCartasPorte>('ALMACEN_CARTAS_PORTE', {
  providedIn: 'root',
  factory: () =>
    typeof indexedDB !== 'undefined'
      ? new AlmacenCartasPorteIndexedDb(indexedDB)
      : new AlmacenCartasPorteMemoria(),
});
