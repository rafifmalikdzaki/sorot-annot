import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface TimedSegment {
  id: string;
  start: number;
  end: number;
  label: string;
  text: string;
}

/** Sound: a waveform to drag a stretch, then a label and the words that were said. */
export function AudioStage({
  src,
  segments,
  label,
  readOnly = false,
  onChange
}: {
  src: string;
  segments: TimedSegment[];
  label: string;
  readOnly?: boolean;
  onChange?: (next: TimedSegment[]) => void;
}) {
  const { t } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [duration, setDuration] = useState(0);
  const [peaks, setPeaks] = useState<number[]>([]);
  const drag = useRef<number | null>(null);
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null);

  useEffect(() => {
    let live = true;
    setPeaks([]);
    setDuration(0);
    fetch(src)
      .then((res) => res.arrayBuffer())
      .then((buf) => new AudioContext().decodeAudioData(buf.slice(0)))
      .then((audioBuf) => {
        if (!live) return;
        const data = audioBuf.getChannelData(0);
        const bars = 240;
        const size = Math.max(1, Math.floor(data.length / bars));
        const next: number[] = [];
        for (let i = 0; i < bars; i += 1) {
          let peak = 0;
          for (let j = 0; j < size; j += 1) peak = Math.max(peak, Math.abs(data[i * size + j] ?? 0));
          next.push(peak);
        }
        setPeaks(next);
        setDuration(audioBuf.duration);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [src]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const draw = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      el.width = w;
      el.height = h;
      const ctx = el.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      const ink = getComputedStyle(el).color;
      peaks.forEach((peak, i) => {
        const x = (i / peaks.length) * w;
        const bh = Math.max(1, peak * h);
        ctx.fillStyle = ink;
        ctx.fillRect(x, (h - bh) / 2, Math.max(1, w / peaks.length - 1), bh);
      });
      if (duration <= 0) return;
      const paint = (start: number, end: number, color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect((start / duration) * w, 0, ((end - start) / duration) * w, h);
      };
      for (const seg of segments) paint(seg.start, seg.end, "rgba(255,233,77,0.35)");
      if (draft) paint(Math.min(draft.start, draft.end), Math.max(draft.start, draft.end), "rgba(127,208,255,0.45)");
    };
    draw();
    const watcher = new ResizeObserver(draw);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [peaks, segments, draft, duration]);

  const timeAt = (clientX: number) => {
    const rect = canvas.current!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - rect.left) / rect.width) * duration));
  };

  return (
    <div className="sorot-media">
      <audio
        ref={audio}
        src={src}
        controls
        onLoadedMetadata={(e) => setDuration((d) => d || e.currentTarget.duration)}
      />
      <canvas
        ref={canvas}
        className="sorot-wave"
        data-testid="audio-wave"
        aria-label={t("work:media.wave")}
        onPointerDown={(e) => {
          if (readOnly || duration <= 0) return;
          drag.current = timeAt(e.clientX);
          setDraft({ start: drag.current, end: drag.current });
        }}
        onPointerMove={(e) => {
          if (drag.current === null) return;
          setDraft({ start: drag.current, end: timeAt(e.clientX) });
        }}
        onPointerUp={() => {
          if (!draft || !onChange) {
            drag.current = null;
            setDraft(null);
            return;
          }
          const start = Math.min(draft.start, draft.end);
          const end = Math.max(draft.start, draft.end);
          drag.current = null;
          setDraft(null);
          if (end - start < 0.05) return;
          onChange([...segments, { id: crypto.randomUUID(), start, end, label, text: "" }]);
        }}
      />
      <ul className="sorot-mark-list">
        {segments.map((seg) => (
          <li key={seg.id}>
            <button type="button" onClick={() => { if (audio.current) { audio.current.currentTime = seg.start; void audio.current.play(); } }}>
              <span className="sorot-palette-name">{`${seg.start.toFixed(2)}–${seg.end.toFixed(2)} · ${seg.label}`}</span>
            </button>
            {!readOnly && (
              <input
                className="sorot-input"
                aria-label={t("work:media.said")}
                value={seg.text}
                onChange={(e) => onChange?.(segments.map((s) => (s.id === seg.id ? { ...s, text: e.target.value } : s)))}
              />
            )}
            {!readOnly && (
              <button type="button" className="sorot-btn" onClick={() => onChange?.(segments.filter((s) => s.id !== seg.id))}>
                {t("common:delete")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface VideoBox {
  id: string;
  label: string;
  color: string;
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Video: pause on a moment and drag a box. Each box is one key of a track. */
export function VideoStage({
  src,
  boxes,
  label,
  color,
  readOnly = false,
  onChange
}: {
  src: string;
  boxes: VideoBox[];
  label: string;
  color: string;
  readOnly?: boolean;
  onChange?: (next: VideoBox[]) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const shown = boxes.filter((b) => 0.15 >= Math.abs(b.t - time));

  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * size.w,
      y: ((e.clientY - rect.top) / rect.height) * size.h
    };
  };

  return (
    <div className="sorot-media">
      <div className="sorot-video" data-testid="video-stage">
        <video
          ref={video}
          src={src}
          controls
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        />
        {size.w > 0 && (
          <div
            className="sorot-video-layer"
            onPointerDown={(e) => {
              if (readOnly) return;
              video.current?.pause();
              from.current = point(e);
              setDraft({ ...from.current, w: 0, h: 0 });
            }}
            onPointerMove={(e) => {
              if (!from.current) return;
              const p = point(e);
              setDraft({
                x: Math.min(from.current.x, p.x),
                y: Math.min(from.current.y, p.y),
                w: Math.abs(p.x - from.current.x),
                h: Math.abs(p.y - from.current.y)
              });
            }}
            onPointerUp={() => {
              if (draft && draft.w >= 2 && draft.h >= 2) {
                onChange?.([...boxes, { id: crypto.randomUUID(), label, color, t: time, ...draft }]);
              }
              from.current = null;
              setDraft(null);
            }}
          >
            {[...shown, ...(draft ? [{ id: "draft", label, color, t: time, ...draft }] : [])].map((b) => (
              <div
                key={b.id}
                className="sorot-image-box"
                style={{
                  left: `${(b.x / size.w) * 100}%`,
                  top: `${(b.y / size.h) * 100}%`,
                  width: `${(b.w / size.w) * 100}%`,
                  height: `${(b.h / size.h) * 100}%`,
                  borderColor: b.color
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** One PDF page drawn to a canvas, so a box can be placed on it. */
export function PdfStage({
  src,
  page,
  onPage,
  boxes,
  label,
  color,
  readOnly = false,
  onBoxes
}: {
  src: string;
  page: number;
  onPage: (page: number, pages: number) => void;
  boxes: Array<{ id: string; x: number; y: number; w: number; h: number; label: string; color: string }>;
  label: string;
  color: string;
  readOnly?: boolean;
  onBoxes?: (next: Array<{ id: string; x: number; y: number; w: number; h: number; label: string; color: string }>) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pages, setPages] = useState(1);
  const [failed, setFailed] = useState(false);
  const draft = useRef<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  useEffect(() => {
    let liveDraw = true;
    setFailed(false);
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const doc = await pdfjs.getDocument({ url: src, withCredentials: true }).promise;
        if (!liveDraw) return;
        setPages(doc.numPages);
        const pdfPage = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
        const viewport = pdfPage.getViewport({ scale: 1.2 });
        const el = canvas.current;
        if (!el) return;
        el.width = viewport.width;
        el.height = viewport.height;
        await pdfPage.render({ canvas: el, canvasContext: el.getContext("2d")!, viewport }).promise;
      } catch {
        if (liveDraw) setFailed(true);
      }
    })();
    return () => {
      liveDraw = false;
    };
  }, [src, page]);

  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = canvas.current!;
    const rect = el.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * el.width, y: ((e.clientY - rect.top) / rect.height) * el.height };
  };

  return (
    <div className="sorot-media">
      <div className="sorot-toolbar">
        <button type="button" className="sorot-btn" disabled={page <= 1} onClick={() => onPage(page - 1, pages)}>{page}</button>
        <span>{pages}</span>
        <button type="button" className="sorot-btn" disabled={page >= pages} onClick={() => onPage(page + 1, pages)}>{page + 1}</button>
      </div>
      {failed ? null : (
        <div
          className="sorot-pdf"
          data-testid="pdf-stage"
          onPointerDown={(e) => {
            if (readOnly) return;
            draft.current = at(e);
            setLive({ ...draft.current, w: 0, h: 0 });
          }}
          onPointerMove={(e) => {
            if (!draft.current) return;
            const p = at(e);
            setLive({ x: Math.min(draft.current.x, p.x), y: Math.min(draft.current.y, p.y), w: Math.abs(p.x - draft.current.x), h: Math.abs(p.y - draft.current.y) });
          }}
          onPointerUp={() => {
            if (live && live.w >= 2 && live.h >= 2) onBoxes?.([...boxes, { id: crypto.randomUUID(), label, color, ...live }]);
            draft.current = null;
            setLive(null);
          }}
        >
          <canvas ref={canvas} />
          {[...boxes, ...(live ? [{ id: "draft", label, color, ...live }] : [])].map((b) => (
            <div key={b.id} className="sorot-image-box" style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderColor: b.color }} />
          ))}
        </div>
      )}
    </div>
  );
}
