/**
 * Generates a self-contained single-page PDF 1.4 summary report with zero external dependencies.
 */
function pdfEscape(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)")
    .replace(/[^\x20-\x7e]/g, "?");
}

export function buildReportPdf(title: string, lines: readonly string[]): Uint8Array {
  const commands: string[] = [
    "BT",
    "/F1 18 Tf",
    "50 760 Td",
    `(${pdfEscape(title)}) Tj`,
    "/F1 11 Tf",
    "0 -28 Td"
  ];
  for (const line of lines.slice(0, 45)) {
    commands.push(`(${pdfEscape(line)}) Tj`);
    commands.push("0 -16 Td");
  }
  commands.push("ET");
  const stream = commands.join("\n");

  const objects: string[] = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj"
  ];

  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(out.length);
    out += `${obj}\n`;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n`;
  out += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
