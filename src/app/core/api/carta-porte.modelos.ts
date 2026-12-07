/**
 * Carta Porte sin importes (contrato 13f, docs/contrato-app-operador-13f.md).
 *
 * REGLA: la app NUNCA recibe importes, tarifas ni datos fiscales de dinero. Estos son los ÚNICOS campos del estado; la
 * traducción de la API real los arma uno por uno (lista blanca) y una prueba de guarda falla si aparece otro. El XML
 * timbrado y el PDF del proveedor (con importes) nunca llegan a la app: solo el PDF "sin importes" de la ruta del
 * operador.
 */
import { IsoUtc } from './operador-api.modelos';

/** GET api/operador/viajes/{viajeId}/carta-porte. */
export interface EstadoCartaPorte {
  viajeId: string;
  viajeFolio: string;
  /** false si todavía no está timbrada o si el viaje está cancelado. */
  timbrada: boolean;
  /** true: el PDF dice "PRUEBAS, sin validez fiscal"; la app lo muestra también. */
  esDePruebas: boolean;
  /** null si no está timbrada. */
  fechaTimbrado: IsoUtc | null;
}

/** Los únicos campos del estado (para la prueba de guarda). */
export const CAMPOS_CARTA_PORTE: readonly (keyof EstadoCartaPorte)[] = [
  'viajeId',
  'viajeFolio',
  'timbrada',
  'esDePruebas',
  'fechaTimbrado',
];

/** Texto que se muestra con una Carta Porte de pruebas (el mismo que trae el PDF). */
export const TEXTO_PRUEBAS_CARTA_PORTE = 'PRUEBAS, sin validez fiscal';
