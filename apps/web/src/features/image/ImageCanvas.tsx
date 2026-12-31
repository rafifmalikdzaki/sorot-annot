import { useEffect, useRef, useState } from "react";
import { clampBoxToImage, decodeCocoRle, encodeCocoRle, zoomAroundCursor, type Point, type Rect } from "./geometry";

export interface CanvasBox extends Rect {
  id: string;
  label: string;
  color: string;
  angle?: number | undefined;
}

export interface CanvasPolygon {
  id: string;
  label: string;
  color: string;
  points: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
}

export interface CanvasMask {
  id: string;
  label: string;
  color: string;
  width: number;
  height: number;
  counts: number[];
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
  masks = [],
  marks = [],
  tool = "box",
  label,
  color,
  readOnly = false,
  labels,
  onBoxes,
  onPolygons,
  onMasks,
  onMark
}: {
  src: string;
  boxes: CanvasBox[];
  polygons?: CanvasPolygon[];
  masks?: CanvasMask[];
  marks?: CanvasMark[];
  tool?: "box" | "polygon" | "point" | "select" | "mask" | "hole";
  label: string;
  color: string;
  readOnly?: boolean;
  labels: { fit: string; zoomIn: string; zoomOut: string; missing: string };
  onBoxes?: (next: CanvasBox[]) => void;
  onPolygons?: (next: CanvasPolygon[]) => void;
  onMasks?: (next: CanvasMask[]) => void;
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
  const drag = useRef<{ kind: Handle | "draw" | "pan"; id?: string; from: Point; box?: CanvasBox; pan: Point } | null>(null);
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

  const paint = useRef<Uint8Array | null>(null);
  const painting = useRef(false);

  const commitBox = (box: Rect & { angle?: number | undefined }, id: string, name: string, paintColor: string) => {
    if (!onBoxes || natural.w === 0) return;
    const fitted = clampBoxToImage(box, natural.w, natural.h);
    const base = live ?? boxes;
    const next = base.some((b) => b.id === id)
      ? base.map((b) => (b.id === id ? { ...b, ...fitted, ...(box.angle ?? b.angle ? { angle: box.angle ?? b.angle } : {}) } : b))
      : [...base, { id, label: name, color: paintColor, ...fitted, ...(box.angle ? { angle: box.angle } : {}) }];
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
        if (tool === "hole" && selected) {
          onPolygons(polygons.map((shape) => (shape.id === selected ? { ...shape, holes: [...(shape.holes ?? []), poly] } : shape)));
        } else {
          onPolygons([...polygons, { id: crypto.randomUUID(), label, color, points: poly }]);
        }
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
  }, [boxes, color, label, natural, onBoxes, onPolygons, polygons, poly, readOnly, selected, tool]);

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
          if (tool === "polygon" || tool === "hole") {
            setPoly((prev) => [...prev, [Math.round(p.x), Math.round(p.y)]]);
            return;
          }
          if (tool === "mask" && natural.w > 0) {
            if (!paint.current || paint.current.length !== natural.w * natural.h) paint.current = new Uint8Array(natural.w * natural.h);
            painting.current = true;
            const x = Math.max(0, Math.min(natural.w - 1, Math.round(p.x)));
            const y = Math.max(0, Math.min(natural.h - 1, Math.round(p.y)));
            for (let dy = -4; dy <= 4; dy += 1) {
              for (let dx = -4; dx <= 4; dx += 1) {
                const xx = x + dx;
                const yy = y + dy;
                if (xx >= 0 && yy >= 0 && xx < natural.w && yy < natural.h) paint.current[yy * natural.w + xx] = 1;
              }
            }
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
          if (painting.current && paint.current && tool === "mask") {
            const p = toImage(e);
            const x = Math.max(0, Math.min(natural.w - 1, Math.round(p.x)));
            const y = Math.max(0, Math.min(natural.h - 1, Math.round(p.y)));
            for (let dy = -4; dy <= 4; dy += 1) {
              for (let dx = -4; dx <= 4; dx += 1) {
                const xx = x + dx;
                const yy = y + dy;
                if (xx >= 0 && yy >= 0 && xx < natural.w && yy < natural.h) paint.current[yy * natural.w + xx] = 1;
              }
            }
            return;
          }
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
          let next: CanvasBox = { ...box };
          if (current.kind === "move") next = { ...box, x: box.x + dx, y: box.y + dy };
          if (current.kind === "se") next = { ...box, w: box.w + dx, h: box.h + dy };
          if (current.kind === "nw") next = { ...box, x: box.x + dx, y: box.y + dy, w: box.w - dx, h: box.h - dy };
          if (current.kind === "ne") next = { ...box, x: box.x, y: box.y + dy, w: box.w + dx, h: box.h - dy };
          if (current.kind === "sw") next = { ...box, x: box.x + dx, y: box.y, w: box.w - dx, h: box.h + dy };
          if (current.kind === "rotate") {
            const cx = box.x + box.w / 2;
            const cy = box.y + box.h / 2;
            next = { ...box, angle: (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI + 90 };
          }
          if (next.w < 0) next = { ...next, x: next.x + next.w, w: -next.w };
          if (next.h < 0) next = { ...next, y: next.y + next.h, h: -next.h };
          commitBox(next, current.id, shown.find((b) => b.id === current.id)?.label ?? label, shown.find((b) => b.id === current.id)?.color ?? color);
        }}
        onPointerUp={() => {
          if (painting.current && paint.current && onMasks) {
            painting.current = false;
            onMasks([
              ...masks,
              { id: crypto.randomUUID(), label, color, width: natural.w, height: natural.h, counts: encodeCocoRle(paint.current, natural.w, natural.h) }
            ]);
            paint.current = null;
          }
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
                style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderColor: b.color, transform: b.angle ? `rotate(${b.angle}deg)` : undefined, transformOrigin: "center center" }}
              >
                <span style={{ background: b.color }}>{b.label}</span>
              </div>
            ))}
            {draft && <div className="sorot-image-box" style={{ left: draft.x, top: draft.y, width: draft.w, height: draft.h, borderColor: color }} />}
            <svg className="sorot-image-shapes" width={natural.w || 1} height={natural.h || 1}>
              {masks.map((mask) => {
                const bits = decodeCocoRle(mask.counts, mask.width, mask.height);
                const cells: Array<[number, number]> = [];
                for (let y = 0; y < mask.height; y += 2) {
                  for (let x = 0; x < mask.width; x += 2) {
                    if (bits[y * mask.width + x]) cells.push([x, y]);
                  }
                }
                return cells.map(([x, y], i) => <rect key={`${mask.id}-${i}`} x={x} y={y} width={2} height={2} fill={mask.color} fillOpacity={0.45} />);
              })}
              {polygons.map((shape) => (
                <path
                  key={shape.id}
                  d={[shape.points, ...(shape.holes ?? [])].map((ring) => `M ${ring.map((pt) => pt.join(" ")).join(" L ")} Z`).join(" ")}
                  fill={shape.color}
                  fillOpacity={0.25}
                  fillRule="evenodd"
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
