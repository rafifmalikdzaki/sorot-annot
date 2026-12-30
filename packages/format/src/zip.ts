import { downloadZip } from "client-zip";
import type { ExportFile } from "./tabular.js";

export async function buildExportZip(files: readonly ExportFile[]): Promise<Uint8Array> {
  const inputs = files.map((f) => ({
    name: f.name,
    input: f.content
  }));
  const blob = await downloadZip(inputs).blob();
  return new Uint8Array(await blob.arrayBuffer());
}
