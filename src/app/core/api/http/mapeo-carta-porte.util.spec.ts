import { CAMPOS_CARTA_PORTE } from '../carta-porte.modelos';
import { estadoCartaPorteDesdeApi, esPdf } from './mapeo-carta-porte.util';

/** Palabras de dinero o datos fiscales que nunca deben llegar a la app. */
const DINERO =
  /importe|total|subtotal|tarifa|precio|costo|pago|iva|impuesto|moneda|monto|uuid|rfc|serie|condicion/i;

const DEL_SERVIDOR = {
  viajeId: 'via-1',
  viajeFolio: 'VJE-000045',
  timbrada: true,
  esDePruebas: true,
  fechaTimbrado: '2026-12-07T17:46:07Z',
};

describe('mapeo-carta-porte.util: GUARDA de los campos del contrato 13f', () => {
  it('solo los 5 campos del contrato; cualquier otro (UUID, RFC, serie, importes, tarifas, forma de pago) se descarta', () => {
    const conDeMas = {
      ...DEL_SERVIDOR,
      uuid: 'F1E2D3C4',
      rfcEmisor: 'XAXX010101000',
      serie: 'CP',
      subtotal: 10000,
      total: 11600,
      importe: 10000,
      iva: 1600,
      tarifa: 'Tarifa general',
      formaPago: '99',
      condicionesDePago: 'Contado',
      moneda: 'MXN',
    };
    const e = estadoCartaPorteDesdeApi(conDeMas);
    expect(Object.keys(e).sort()).toEqual([...CAMPOS_CARTA_PORTE].sort());
    expect(e).toEqual(DEL_SERVIDOR);
    expect(JSON.stringify(e)).not.toMatch(DINERO);
  });

  it('la lista de campos permitidos no incluye nada de dinero ni datos fiscales', () => {
    expect(CAMPOS_CARTA_PORTE).toEqual([
      'viajeId',
      'viajeFolio',
      'timbrada',
      'esDePruebas',
      'fechaTimbrado',
    ]);
    for (const c of CAMPOS_CARTA_PORTE) expect(c, c).not.toMatch(DINERO);
  });

  it('sin timbrar no hay fecha; una respuesta con tipos equivocados se rechaza', () => {
    expect(
      estadoCartaPorteDesdeApi({ ...DEL_SERVIDOR, timbrada: false, fechaTimbrado: null })
        .fechaTimbrado,
    ).toBeNull();
    expect(
      estadoCartaPorteDesdeApi({
        ...DEL_SERVIDOR,
        timbrada: false,
        fechaTimbrado: '2026-12-07T17:46:07Z',
      }).fechaTimbrado,
    ).toBeNull();
    expect(() => estadoCartaPorteDesdeApi({ ...DEL_SERVIDOR, timbrada: 'si' })).toThrow();
    expect(() => estadoCartaPorteDesdeApi({ ...DEL_SERVIDOR, viajeId: 5 })).toThrow();
    expect(() => estadoCartaPorteDesdeApi({ ...DEL_SERVIDOR, fechaTimbrado: 7 })).toThrow();
    expect(() => estadoCartaPorteDesdeApi(null)).toThrow();
  });

  it('un PDF se reconoce por su firma, no por el tipo que diga el servidor', async () => {
    expect(await esPdf(new Blob(['%PDF-1.7 …'], { type: 'application/octet-stream' }))).toBe(true);
    expect(await esPdf(new Blob(['<html>'], { type: 'application/pdf' }))).toBe(false);
    expect(await esPdf(new Blob([]))).toBe(false);
  });
});
