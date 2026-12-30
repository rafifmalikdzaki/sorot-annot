import type { BuildExportResult } from "./tabular.js";

export interface TimeSegment {
  id: string;
  start: number;
  end: number;
  speaker: string;
  text: string;
}

function fmtVttTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${rem.toFixed(3).padStart(6, "0")}`;
}

export function buildWebVtt(segments: readonly TimeSegment[]): BuildExportResult {
  const cues = [...segments]
    .sort((a, b) => a.start - b.start)
    .map((s) => `${fmtVttTime(s.start)} --> ${fmtVttTime(s.end)}\n<v ${s.speaker}>${s.text}`)
    .join("\n\n");
  return {
    files: [{ name: "transcript.vtt", mimeType: "text/vtt", content: `WEBVTT\n\n${cues}\n` }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: segments.length }
  };
}

/**
 * Praat TextGrid export: overlapping intervals from the SAME speaker are automatically
 * split into a second tier (`speaker#2`) so intervals within each tier never overlap.
 */
export function buildPraatTextGrid(segments: readonly TimeSegment[], duration: number): BuildExportResult {
  const tiers = new Map<string, TimeSegment[]>();
  const bySpeaker = new Map<string, TimeSegment[]>();
  for (const s of [...segments].sort((a, b) => a.start - b.start)) {
    const arr = bySpeaker.get(s.speaker) ?? [];
    arr.push(s);
    bySpeaker.set(s.speaker, arr);
  }

  for (const [speaker, segs] of bySpeaker) {
    const lanes: TimeSegment[][] = [];
    for (const seg of segs) {
      let placed = false;
      for (const lane of lanes) {
        if (lane[lane.length - 1]!.end <= seg.start) {
          lane.push(seg);
          placed = true;
          break;
        }
      }
      if (!placed) lanes.push([seg]);
    }
    lanes.forEach((lane, idx) => {
      tiers.set(idx === 0 ? speaker : `${speaker}#${idx + 1}`, lane);
    });
  }

  const parts = [
    'File type = "ooTextFile"',
    'Object class = "TextGrid"',
    "",
    "xmin = 0",
    `xmax = ${duration}`,
    "tiers? <exists>",
    `size = ${tiers.size}`,
    "item []:"
  ];
  let tierIdx = 1;
  for (const [name, segs] of tiers) {
    parts.push(`    item [${tierIdx}]:`);
    parts.push('        class = "IntervalTier"');
    parts.push(`        name = "${name}"`);
    parts.push("        xmin = 0");
    parts.push(`        xmax = ${duration}`);
    parts.push(`        intervals: size = ${segs.length}`);
    segs.forEach((s, i) => {
      parts.push(`        intervals [${i + 1}]: xmin = ${s.start}, xmax = ${s.end}, text = "${s.text.replaceAll('"', '""')}"`);
    });
    tierIdx += 1;
  }

  return {
    files: [{ name: "transcript.TextGrid", mimeType: "text/plain", content: parts.join("\n") + "\n" }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: segments.length }
  };
}

export function buildRttm(fileId: string, segments: readonly TimeSegment[]): BuildExportResult {
  const lines = segments.map(
    (s) => `SPEAKER ${fileId} 1 ${s.start.toFixed(3)} ${(s.end - s.start).toFixed(3)} <NA> <NA> ${s.speaker} <NA> <NA>`
  );
  return {
    files: [{ name: `${fileId}.rttm`, mimeType: "text/plain", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}

export interface TrackKeyFrame {
  f: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * MOTChallenge export: interpolates linearly across EVERY frame from first to last keyframe
 * (skipping `off` ranges), writing 1-indexed frame numbers.
 */
export function buildMotChallenge(
  tracks: readonly { id: number; keys: readonly TrackKeyFrame[]; off: readonly [number, number][] }[]
): BuildExportResult {
  const lines: string[] = [];
  for (const tr of tracks) {
    const keys = [...tr.keys].sort((a, b) => a.f - b.f);
    if (keys.length === 0) continue;
    const isOff = (f: number) => tr.off.some(([a, b]) => f >= a && f <= b);

    if (keys.length === 1) {
      const k = keys[0]!;
      if (!isOff(k.f)) {
        lines.push(`${k.f + 1},${tr.id},${k.x.toFixed(2)},${k.y.toFixed(2)},${k.w.toFixed(2)},${k.h.toFixed(2)},1,-1,-1,-1`);
      }
      continue;
    }

    for (let i = 0; i < keys.length - 1; i += 1) {
      const a = keys[i]!;
      const b = keys[i + 1]!;
      const endF = i === keys.length - 2 ? b.f : b.f - 1;
      for (let f = a.f; f <= endF; f += 1) {
        if (isOff(f)) continue;
        const t = b.f === a.f ? 0 : (f - a.f) / (b.f - a.f);
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const w = a.w + (b.w - a.w) * t;
        const h = a.h + (b.h - a.h) * t;
        lines.push(`${f + 1},${tr.id},${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)},1,-1,-1,-1`);
      }
    }
  }
  return {
    files: [{ name: "gt.txt", mimeType: "text/plain", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}

export function buildOpenPCDet(
  cuboids: readonly { label: string; x: number; y: number; z: number; l: number; w: number; h: number; yaw: number }[]
): BuildExportResult {
  const lines = cuboids.map(
    (c) => `${c.x.toFixed(3)} ${c.y.toFixed(3)} ${c.z.toFixed(3)} ${c.l.toFixed(3)} ${c.w.toFixed(3)} ${c.h.toFixed(3)} ${c.yaw.toFixed(4)} ${c.label}`
  );
  return {
    files: [{ name: "labels_3d.txt", mimeType: "text/plain", content: lines.join("\n") + (lines.length ? "\n" : "") }],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}
