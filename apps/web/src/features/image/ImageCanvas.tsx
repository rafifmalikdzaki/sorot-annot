import { useEffect, useRef, useState } from "react";
import { clampBoxToImage, zoomAroundCursor, type Point, type Rect } from "./geometry";

export interface CanvasBox extends Rect {
  id: string;
  label: string;
  color: string;
}

export interface CanvasPolygon {
  id: string;
  label: string;
  color: string;
  points: Array<[number, number]>;
}

export interface CanvasMark {
  id: string;
  x: number;
  y: number;
  label: string;
  color: string;
}

type Handle = "move" | "nw" | "ne" | "sw" | "se" | "rotate";

/**
 * Picture labeling. Coordinates are pixels of the original picture.
 * `tool` says what a drag does: draw a box, add polygon points, or place a point.
 */
export function ImageCanvas({
  src,
  boxes,
  polygons = [],
  marks = [],
  tool = "box",
  label,
  color,
  readOnly = false,
  labels,
  onBoxes,
  onPolygons,
  onMark
}: {
  src: string;
  boxes: CanvasBox[];
  polygons?: CanvasPolygon[];
  marks?: CanvasMark[];
  tool?: "box" | "polygon" | "point" | "select";
  label: string;
  color: string;
  readOnly?: boolean;
  labels: { fit: string; zoomIn: string; zoomOut: string; missing: string };
  onBoxes?: (next: CanvasBox[]) => void;
  onPolygons?: (next: CanvasPolygon[]) => void;
  onMark?: (point: Point) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [fit, setFit] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [poly, setPoly] = useState<Array<[number, number]>>([]);
  const [live, setLive] = useState<CanvasBox[] | null>(null);
  const shown = live ?? boxes;
  const drag = useRef<{ kind: Handle | "draw" | "pan"; id?: string; from: Point; box?: Rect; pan: Point } | null>(null);
  const space = useRef(false);

  const scale = fit * zoom;

  useEffect(() => {
    setFailed(false);
    setNatural({ w: 0, h: 0 });
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSelected(null);
    setPoly([]);
  }, [src]);

  useEffect(() => {
    const el = stage.current;
    if (!el || natural.w === 0) return;
    const fitNow = () => {
      const next = Math.min(el.clientWidth / natural.w, el.clientHeight / natural.h, 1) || 1;
      setFit(next);
    };
    fitNow();
    const watcher = new ResizeObserver(fitNow);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [natural]);

  const toImage = (e: { clientX: number; clientY: number }): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - pan.x) / scale, y: (e.clientY - rect.top - pan.y) / scale };
  };

  const hitBox = (p: Point): CanvasBox | undefined =>
    [...shown].reverse().find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);

  const handleAt = (b: CanvasBox, p: Point): Handle => {
    const near = 8 / scale;
    const corners: Array<[Handle, number, number]> = [
      ["nw", b.x, b.y],
      ["ne", b.x + b.w, b.y],
      ["sw", b.x, b.y + b.h],
      ["se", b.x + b.w, b.y + b.h],
      ["rotate", b.x + b.w / 2, b.y - 12]
    ];
    return corners.find(([, x, y]) => Math.abs(p.x - x) <= near && Math.abs(p.y - y) <= near)?.[0] ?? "move";
  };

  const commitBox = (box: Rect, id: string, name: string, paint: string) => {
    if (!onBoxes || natural.w === 0) return;
    const fitted = clampBoxToImage(box, natural.w, natural.h);
    const base = live ?? boxes;
    const next = base.some((b) => b.id === id)
      ? base.map((b) => (b.id === id ? { ...b, ...fitted } : b))
      : [...base, { id, label: name, color: paint, ...fitted }];
    setLive(next);
    setSelected(id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === "Space") {
        space.current = e.type === "keydown";
        if (e.type === "keydown") e.preventDefault();
      }
      if (e.type !== "keydown" || readOnly) return;
      if (e.key === "Enter" && poly.length >= 3 && onPolygons) {
        onPolygons([...polygons, { id: crypto.randomUUID(), label, color, points: poly }]);
        setPoly([]);
      }
      if (e.key === "Escape") setPoly([]);
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        onBoxes?.(boxes.filter((b) => b.id !== selected));
        onPolygons?.(polygons.filter((p) => p.id !== selected));
        setSelected(null);
      }
      const box = boxes.find((b) => b.id === selected);
      if (!box || !e.key.startsWith("Arrow") || !onBoxes) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      onBoxes(boxes.map((b) => (b.id === box.id ? { ...b, ...clampBoxToImage({ ...b, x: b.x + dx, y: b.y + dy }, natural.w, natural.h) } : b)));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, [boxes, color, label, natural, onBoxes, onPolygons, polygons, poly, readOnly, selected]);

  const zoomBy = (factor: number) => {
    const el = stage.current;
    if (!el) return;
    const next = zoomAroundCursor(zoom, zoom * factor, pan, { x: el.clientWidth / 2, y: el.clientHeight / 2 });
    setZoom(next.zoom);
    setPan(next.pan);
  };

  return (
    <div className="sorot-image">
      <div className="sorot-toolbar">
        <button type="button" className="sorot-btn" onClick={() => zoomBy(1.25)}>{labels.zoomIn}</button>
        <button type="button" className="sorot-btn" onClick={() => zoomBy(1 / 1.25)}>{labels.zoomOut}</button>
        <button type="button" className="sorot-btn" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>{labels.fit}</button>
        <span className="sorot-muted">{`${Math.round(zoom * 100)}%`}</span>
      </div>
      <div
        ref={stage}
        className="sorot-image-stage"
        data-testid="image-stage"
        onWheel={(e) => {
          e.preventDefault();
          const rect = stage.current!.getBoundingClientRect();
          const next = zoomAroundCursor(zoom, zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), pan, { x: e.clientX - rect.left, y: e.clientY - rect.top });
          setZoom(next.zoom);
          setPan(next.pan);
        }}
        onPointerDown={(e) => {
          if (failed || natural.w === 0) return;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          const p = toImage(e);
          if (space.current || e.button === 1) {
            drag.current = { kind: "pan", from: { x: e.clientX, y: e.clientY }, pan };
            return;
          }
          if (readOnly) return;
          if (tool === "point") {
            onMark?.(p);
            return;
          }
          if (tool === "polygon") {
            setPoly((prev) => [...prev, [Math.round(p.x), Math.round(p.y)]]);
            return;
          }
          const hit = hitBox(p);
          if (hit && (tool === "select" || tool === "box")) {
            setSelected(hit.id);
            drag.current = { kind: handleAt(hit, p), id: hit.id, from: p, box: hit, pan };
            return;
          }
          if (tool === "box") {
            setSelected(null);
            drag.current = { kind: "draw", from: p, pan };
            setDraft({ x: p.x, y: p.y, w: 0, h: 0 });
          }
        }}
        onPointerMove={(e) => {
          const current = drag.current;
          if (!current) return;
          if (current.kind === "pan") {
            setPan({ x: current.pan.x + e.clientX - current.from.x, y: current.pan.y + e.clientY - current.from.y });
            return;
          }
          const p = toImage(e);
          if (current.kind === "draw") {
            setDraft({
              x: Math.min(current.from.x, p.x),
              y: Math.min(current.from.y, p.y),
              w: Math.abs(p.x - current.from.x),
              h: Math.abs(p.y - current.from.y)
            });
            return;
          }
          const box = current.box;
          if (!box || !current.id) return;
          const dx = p.x - current.from.x;
          const dy = p.y - current.from.y;
          let next = { ...box };
          if (current.kind === "move") next = { ...box, x: box.x + dx, y: box.y + dy };
          if (current.kind === "se") next = { ...box, w: box.w + dx, h: box.h + dy };
          if (current.kind === "nw") next = { x: box.x + dx, y: box.y + dy, w: box.w - dx, h: box.h - dy };
          if (current.kind === "ne") next = { x: box.x, y: box.y + dy, w: box.w + dx, h: box.h - dy };
          if (current.kind === "sw") next = { x: box.x + dx, y: box.y, w: box.w - dx, h: box.h + dy };
          if (current.kind === "rotate") next = { ...box };
          if (next.w < 0) next = { ...next, x: next.x + next.w, w: -next.w };
          if (next.h < 0) next = { ...next, y: next.y + next.h, h: -next.h };
          commitBox(next, current.id, shown.find((b) => b.id === current.id)?.label ?? label, shown.find((b) => b.id === current.id)?.color ?? color);
        }}
        onPointerUp={() => {
          const current = drag.current;
          drag.current = null;
          if (current?.kind === "draw" && draft && draft.w >= 2 && draft.h >= 2) {
            commitBox(draft, crypto.randomUUID(), label, color);
          }
          setDraft(null);
          setLive((next) => {
            if (next) onBoxes?.(next);
            return null;
          });
        }}
      >
        {failed || !src ? (
          <p className="sorot-image-missing">{labels.missing}</p>
        ) : (
          <div
            className="sorot-image-world"
            style={{ width: natural.w || 1, height: natural.h || 1, transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
          >
            <img
              src={src}
              alt=""
              draggable={false}
              onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              onError={() => setFailed(true)}
            />
            {shown.map((b) => (
              <div
                key={b.id}
                className="sorot-image-box"
                data-selected={selected === b.id}
                style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderColor: b.color }}
              >
                <span style={{ background: b.color }}>{b.label}</span>
              </div>
            ))}
            {draft && <div className="sorot-image-box" style={{ left: draft.x, top: draft.y, width: draft.w, height: draft.h, borderColor: color }} />}
            <svg className="sorot-image-shapes" width={natural.w || 1} height={natural.h || 1}>
              {polygons.map((shape) => (
                <polygon
                  key={shape.id}
                  points={shape.points.map((pt) => pt.join(",")).join(" ")}
                  fill={shape.color}
                  fillOpacity={0.25}
                  stroke={shape.color}
                  strokeWidth={2 / scale}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelected(shape.id);
                  }}
                />
              ))}
              {poly.length > 0 && (
                <polyline points={poly.map((pt) => pt.join(",")).join(" ")} fill="none" stroke={color} strokeWidth={2 / scale} />
              )}
              {marks.map((m) => (
                <circle key={m.id} cx={m.x} cy={m.y} r={5 / scale} fill={m.color} stroke="#17201d" strokeWidth={1 / scale} />
              ))}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
