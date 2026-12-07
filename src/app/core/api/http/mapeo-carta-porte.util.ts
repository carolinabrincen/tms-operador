/**
 * Traducción de la Carta Porte (contrato 13f). LISTA BLANCA: se arma campo por campo con los únicos 5 del contrato;
 * cualquier otro que mande el servidor (UUID, RFC, serie, importes, tarifas…) se descarta aquí y nunca llega a la app.
 */
import { EstadoCartaPorte } from '../carta-porte.modelos';
import { invalida, obj, txt } from './mapeo-api.util';

export function estadoCartaPorteDesdeApi(json: unknown): EstadoCartaPorte {
  const que = 'Carta Porte';
  const o = obj(json, que);
  const bool = (k: string): boolean =>
    typeof o[k] === 'boolean' ? (o[k] as boolean) : invalida(`${que}.${k}`);
  const fecha = o['fechaTimbrado'];
  if (fecha !== null && fecha !== undefined && typeof fecha !== 'string')
    invalida(`${que}.fechaTimbrado`);
  const timbrada = bool('timbrada');
  return {
    viajeId: txt(o, 'viajeId', que),
    viajeFolio: txt(o, 'viajeFolio', que),
    timbrada,
    esDePruebas: bool('esDePruebas'),
    // Sin timbrar no hay fecha, aunque llegara una.
    fechaTimbrado: timbrada && typeof fecha === 'string' ? fecha : null,
  };
}

/** ¿Es un PDF? Por su firma "%PDF-" (no basta con el tipo que diga el servidor). */
export async function esPdf(archivo: Blob): Promise<boolean> {
  if (archivo.size < 5) return false;
  const firma = new Uint8Array(await archivo.slice(0, 5).arrayBuffer());
  return String.fromCharCode(...firma) === '%PDF-';
}
