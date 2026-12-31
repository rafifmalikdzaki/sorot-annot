import type { SorotBundle } from "./sorot-json.js";
import type { BuildExportResult, ExportFile, ExportLoss } from "./tabular.js";

function xmlEsc(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function latestPayloadByItem(bundle: SorotBundle) {
  return bundle.items.map((item) => {
    const revs = bundle.revisions.filter((r) => r.itemId === item.id);
    const latest = revs[revs.length - 1];
    return { item, payload: latest?.payload ?? [] };
  });
}

export function buildCocoJson(bundle: SorotBundle): BuildExportResult {
  const categoryIds = new Map<string, number>();
  const getCatId = (name: string): number => {
    let id = categoryIds.get(name);
    if (!id) {
      id = categoryIds.size + 1;
      categoryIds.set(name, id);
    }
    return id;
  };

  const images: Array<Record<string, unknown>> = [];
  const annotations: Array<Record<string, unknown>> = [];
  let annId = 1;

  latestPayloadByItem(bundle).forEach(({ item, payload }, idx) => {
    const imageId = idx + 1;
    const width = Number(item.content.width ?? 640);
    const height = Number(item.content.height ?? 480);
    const fileName = String(item.content.fileName ?? item.content.image ?? `${item.id}.jpg`);
    images.push({ id: imageId, file_name: fileName, width, height });

    for (const p of payload) {
      if (p.type === "bbox") {
        annotations.push({
          id: annId++,
          image_id: imageId,
          category_id: getCatId(p.label),
          bbox: [p.x, p.y, p.w, p.h],
          area: p.w * p.h,
          iscrowd: 0
        });
      } else if (p.type === "polygon") {
        const flat = p.rings.map((ring) => ring.flat());
        annotations.push({
          id: annId++,
          image_id: imageId,
          category_id: getCatId(p.label),
          segmentation: flat,
          iscrowd: 0
        });
      } else if (p.type === "keypoints") {
        annotations.push({
          id: annId++,
          image_id: imageId,
          category_id: getCatId(p.label),
          keypoints: p.points.flat(),
          num_keypoints: p.points.filter(([, , v]) => v > 0).length,
          iscrowd: 0
        });
      } else if (p.type === "mask") {
        annotations.push({
          id: annId++,
          image_id: imageId,
          category_id: getCatId(p.label),
          segmentation: { size: [p.height, p.width], counts: p.counts },
          iscrowd: 1
        });
      } else if (p.type === "text" && p.name === "caption") {
        annotations.push({
          id: annId++,
          image_id: imageId,
          caption: p.text
        });
      }
    }
  });

  const categories = [...categoryIds.entries()].map(([name, id]) => ({ id, name }));
  return {
    files: [
      {
        name: "annotations_coco.json",
        mimeType: "application/json",
        content: JSON.stringify({ images, annotations, categories }, null, 2)
      }
    ],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: annotations.length }
  };
}

/**
 * YOLO detection/pose export. Never emits a `path:` key in data.yaml so exported folders stay portable.
 * Images without boxes still receive an empty `.txt` label file.
 */
export function buildYoloExport(
  bundle: SorotBundle,
  options: { flipIdx?: number[] } = {}
): BuildExportResult {
  const classes: string[] = [];
  const classIndex = (label: string): number => {
    let idx = classes.indexOf(label);
    if (idx === -1) {
      idx = classes.length;
      classes.push(label);
    }
    return idx;
  };

  const files: ExportFile[] = [];
  for (const { item, payload } of latestPayloadByItem(bundle)) {
    const w = Number(item.content.width ?? 100);
    const h = Number(item.content.height ?? 100);
    const lines: string[] = [];

    for (const p of payload) {
      if (p.type === "bbox") {
        const cx = (p.x + p.w / 2) / w;
        const cy = (p.y + p.h / 2) / h;
        lines.push(`${classIndex(p.label)} ${cx.toFixed(6)} ${cy.toFixed(6)} ${(p.w / w).toFixed(6)} ${(p.h / h).toFixed(6)}`);
      } else if (p.type === "keypoints") {
        const kpFlat = p.points
          .map(([px, py, v]) => `${(px / w).toFixed(6)} ${(py / h).toFixed(6)} ${v}`)
          .join(" ");
        lines.push(`${classIndex(p.label)} 0.5 0.5 1.0 1.0 ${kpFlat}`);
      }
    }

    const base = String(item.content.fileName ?? item.content.image ?? item.id).replace(/\.[^.]+$/, "");
    files.push({
      name: `labels/${base}.txt`,
      mimeType: "text/plain",
      content: lines.join("\n")
    });
  }

  const namesYaml = classes.map((c, i) => `  ${i}: ${c}`).join("\n");
  const flipLine = options.flipIdx ? `\nflip_idx: [${options.flipIdx.join(", ")}]` : "";
  // Intentionally omits `path:` so folder remains movable
  const yaml = `train: images/train\nval: images/val\nnames:\n${namesYaml}${flipLine}\n`;
  files.push({ name: "data.yaml", mimeType: "text/yaml", content: yaml });

  return { files, losses: [], stats: { neutralizedCells: 0, rowCount: files.length - 1 } };
}

export function buildPascalVocXml(
  imageName: string,
  width: number,
  height: number,
  boxes: readonly { label: string; x: number; y: number; w: number; h: number }[]
): string {
  const objs = boxes
    .map(
      (b) =>
        `  <object><name>${xmlEsc(b.label)}</name><bndbox><xmin>${Math.round(b.x)}</xmin><ymin>${Math.round(b.y)}</ymin><xmax>${Math.round(b.x + b.w)}</xmax><ymax>${Math.round(b.y + b.h)}</ymax></bndbox></object>`
    )
    .join("\n");
  return `<annotation>\n  <filename>${xmlEsc(imageName)}</filename>\n  <size><width>${width}</width><height>${height}</height><depth>3</depth></size>\n${objs}\n</annotation>\n`;
}

/** TRL SFTTrainer multimodal chat JSONL and DPO preference JSONL (excludes ties/both_bad). */
export function buildTrlChatJsonl(bundle: SorotBundle): BuildExportResult {
  const lines = latestPayloadByItem(bundle).map(({ item, payload }) => {
    const img = item.content.image ? [String(item.content.image)] : [];
    const prompt = String(item.content.question ?? item.content.instruction ?? item.content.text ?? "");
    const ans = payload.find((p) => p.type === "text" || p.type === "reply");
    const answerText = ans && (ans.type === "text" || ans.type === "reply") ? ans.text : "";
    return JSON.stringify({
      ...(img.length ? { images: img } : {}),
      messages: [
        {
          role: "user",
          content: [
            ...(img.length ? [{ type: "image" }] : []),
            { type: "text", text: prompt }
          ]
        },
        {
          role: "assistant",
          content: [{ type: "text", text: answerText }]
        }
      ]
    });
  });

  return {
    files: [{ name: "trl-chat.jsonl", mimeType: "application/x-ndjson", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}

export function buildDpoPreferencesJsonl(bundle: SorotBundle): BuildExportResult {
  const lines: string[] = [];
  let droppedTies = 0;

  for (const { item, payload } of latestPayloadByItem(bundle)) {
    const pref = payload.find((p) => p.type === "prefer");
    if (!pref) continue;
    if (pref.choice === null) {
      droppedTies += 1;
      continue;
    }
    const responses = Array.isArray(item.content.responses) ? item.content.responses.map(String) : ["", ""];
    const chosen = responses[pref.choice] ?? "";
    const rejected = responses[pref.choice === 0 ? 1 : 0] ?? "";
    lines.push(
      JSON.stringify({
        prompt: String(item.content.instruction ?? item.content.text ?? ""),
        chosen,
        rejected,
        ...(item.content.image ? { images: [String(item.content.image)] } : {})
      })
    );
  }

  const losses: ExportLoss[] =
    droppedTies > 0
      ? [{ kind: "dpo_tie_or_both_bad", count: droppedTies, message: `${droppedTies} tie/both_bad item(s) excluded from DPO export.` }]
      : [];

  return {
    files: [{ name: "dpo-preferences.jsonl", mimeType: "application/x-ndjson", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses,
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}

/** PaddleOCR Label.txt: unreadable regions ALWAYS write "###", never guessed text. */
export function buildPaddleOcrExport(bundle: SorotBundle): BuildExportResult {
  const lines: string[] = [];
  for (const { item, payload } of latestPayloadByItem(bundle)) {
    const regions = payload
      .filter((p) => p.type === "region")
      .sort((a, b) => a.order - b.order)
      .map((r) => {
        const pts =
          r.shape.kind === "bbox"
            ? [
                [r.shape.x, r.shape.y],
                [r.shape.x + r.shape.w, r.shape.y],
                [r.shape.x + r.shape.w, r.shape.y + r.shape.h],
                [r.shape.x, r.shape.y + r.shape.h]
              ]
            : [];
        return {
          transcription: r.unreadable ? "###" : r.text,
          points: pts
        };
      });
    lines.push(`${String(item.content.image ?? item.id)}\t${JSON.stringify(regions)}`);
  }
  return {
    files: [{ name: "Label.txt", mimeType: "text/plain", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}

export function buildFunsdJson(bundle: SorotBundle): BuildExportResult {
  const forms = latestPayloadByItem(bundle).map(({ item, payload }) => ({
    id: item.id,
    fields: payload.filter((p) => p.type === "fields"),
    links: payload.filter((p) => p.type === "link")
  }));
  return {
    files: [{ name: "funsd.json", mimeType: "application/json", content: JSON.stringify(forms, null, 2) }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: forms.length }
  };
}

export function buildPageXml(
  imageFilename: string,
  width: number,
  height: number,
  regions: readonly { id: string; text: string; unreadable: boolean; x: number; y: number; w: number; h: number }[]
): string {
  const body = regions
    .map(
      (r) =>
        `      <TextRegion id="${xmlEsc(r.id)}"><Coords points="${r.x},${r.y} ${r.x + r.w},${r.y} ${r.x + r.w},${r.y + r.h} ${r.x},${r.y + r.h}"/><TextEquiv><Unicode>${xmlEsc(r.unreadable ? "" : r.text)}</Unicode></TextEquiv></TextRegion>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<PcGts xmlns="http://schema.primaresearch.org/PAGE/gts/pagecontent/2019-07-15">\n  <Page imageFilename="${xmlEsc(imageFilename)}" imageWidth="${width}" imageHeight="${height}">\n${body}\n  </Page>\n</PcGts>\n`;
}

/** SQuAD 2 export: reports answers not found verbatim in passage inside `losses`. */
export function buildSquad2Json(bundle: SorotBundle): BuildExportResult {
  const data: Array<Record<string, unknown>> = [];
  let unaligned = 0;

  for (const { item, payload } of latestPayloadByItem(bundle)) {
    const context = String(item.content.text ?? "");
    const qas: Array<Record<string, unknown>> = [];
    for (const p of payload) {
      if (p.type !== "qa") continue;
      if (p.unanswerable) {
        qas.push({ id: p.id, question: p.question, is_impossible: true, answers: [] });
        continue;
      }
      const start = context.indexOf(p.answer);
      if (start === -1) {
        unaligned += 1;
        qas.push({ id: p.id, question: p.question, is_impossible: false, answers: [] });
      } else {
        qas.push({
          id: p.id,
          question: p.question,
          is_impossible: false,
          answers: [{ text: p.answer, answer_start: start }]
        });
      }
    }
    data.push({ title: item.id, paragraphs: [{ context, qas }] });
  }

  const losses: ExportLoss[] =
    unaligned > 0
      ? [{ kind: "squad_unaligned_answer", count: unaligned, message: `${unaligned} QA answer(s) did not appear verbatim in context.` }]
      : [];

  return {
    files: [{ name: "squad-v2.json", mimeType: "application/json", content: JSON.stringify({ version: "v2.0", data }, null, 2) }],
    losses,
    stats: { neutralizedCells: 0, rowCount: data.length }
  };
}
