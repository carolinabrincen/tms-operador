/**
 * PDF de MUESTRA para el modo de ejemplo: una página con texto, válida para cualquier visor (con su tabla xref). No es
 * una Carta Porte real ni trae importes; solo sirve para ver el flujo sin servidor.
 */

/** Texto seguro para un literal de PDF: solo ASCII imprimible, con ( ) y \ escapados. */
function literal(texto: string): string {
  const ascii = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita acentos
    .replace(/[^\x20-\x7e]/g, '?');
  return `(${ascii.replace(/[\\()]/g, (c) => `\\${c}`)})`;
}

/** Una página tamaño carta con un título y renglones. Devuelve los bytes del PDF. */
export function pdfDeMuestra(
  titulo: string,
  renglones: readonly string[],
  marca: string | null = null,
): Uint8Array {
  const partes: string[] = [
    'BT',
    '/F1 18 Tf',
    '56 730 Td',
    `${literal(titulo)} Tj`,
    '/F1 11 Tf',
    '0 -28 Td',
  ];
  for (const r of renglones) partes.push(`${literal(r)} Tj`, '0 -18 Td');
  partes.push('ET');
  if (marca) {
    // Franja arriba y pie, como el PDF de pruebas del servidor.
    partes.push(
      'BT',
      '/F1 12 Tf',
      '56 760 Td',
      `${literal(marca)} Tj`,
      'ET',
      'BT',
      '/F1 10 Tf',
      '56 40 Td',
      `${literal(marca)} Tj`,
      'ET',
    );
  }
  const contenido = partes.join('\n');
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const desplazamientos: number[] = [];
  objetos.forEach((o, i) => {
    desplazamientos.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (const d of desplazamientos) pdf += `${String(d).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf); // todo ASCII: un byte por carácter, los desplazamientos cuadran
}
