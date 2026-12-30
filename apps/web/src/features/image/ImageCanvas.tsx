import { useEffect, useState } from "react";
import { clampBoxToImage, placeLoupe, zoomAroundCursor, type Point, type Rect } from "./geometry";
import { Badge, Button } from "../../ui/primitives";

export interface ImageCanvasProps {
  src: string;
  imageWidth: number;
  imageHeight: number;
  boxes: Array<Rect & { id: string; label: string; color: string }>;
  onChangeBoxes: (next: Array<Rect & { id: string; label: string; color: string }>) => void;
  zoomFitLabel: string;
  zoomInLabel: string;
  zoomOutLabel: string;
  deleteLabel: string;
}

export function ImageCanvas({
  src,
  imageWidth,
  imageHeight,
  boxes,
  onChangeBoxes,
  zoomFitLabel,
  zoomInLabel,
  zoomOutLabel,
  deleteLabel
}: ImageCanvasProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeCorner, setActiveCorner] = useState<0 | 1 | 2 | 3>(0);
  const [spacePan, setSpacePan] = useState(false);

  const selected = boxes.find((b) => b.id === selectedId) ?? null;

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(true);
      if (e.key === "0") {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
      if (!selected) return;
      if (e.key.toLowerCase() === "c") {
        setActiveCorner((c) => ((c + 1) % 4) as 0 | 1 | 2 | 3);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        onChangeBoxes(boxes.filter((b) => b.id !== selected.id));
        setSelectedId(null);
      } else if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const updated = clampBoxToImage(
          { x: selected.x + dx, y: selected.y + dy, w: selected.w, h: selected.h },
          imageWidth,
          imageHeight
        );
        onChangeBoxes(boxes.map((b) => (b.id === selected.id ? { ...b, ...updated } : b)));
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePan(false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [selected, boxes, imageWidth, imageHeight, onChangeBoxes]);

  const cornerPos = selected
    ? activeCorner === 0
      ? { x: selected.x, y: selected.y }
      : activeCorner === 1
        ? { x: selected.x + selected.w, y: selected.y }
        : activeCorner === 2
          ? { x: selected.x + selected.w, y: selected.y + selected.h }
          : { x: selected.x, y: selected.y + selected.h }
    : null;

  const loupePos = cornerPos
    ? placeLoupe(
        { x: cornerPos.x * zoom + pan.x, y: cornerPos.y * zoom + pan.y },
        640,
        420
      )
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <Button
          onClick={() => {
            const res = zoomAroundCursor(zoom, zoom * 1.25, pan, { x: 320, y: 210 });
            setZoom(res.zoom);
            setPan(res.pan);
          }}
        >
          {zoomInLabel}
        </Button>
        <Button
          onClick={() => {
            const res = zoomAroundCursor(zoom, zoom / 1.25, pan, { x: 320, y: 210 });
            setZoom(res.zoom);
            setPan(res.pan);
          }}
        >
          {zoomOutLabel}
        </Button>
        <Button
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          {zoomFitLabel}
        </Button>
        <Badge>{`${Math.round(zoom * 100)}%`}</Badge>
        {selected && (
          <Button onClick={() => onChangeBoxes(boxes.filter((b) => b.id !== selected.id))}>
            {deleteLabel}
          </Button>
        )}
      </div>

      <div
        style={{
          position: "relative",
          width: "100%",
          height: "420px",
          overflow: "hidden",
          border: "2px solid var(--sorot-ink)",
          borderRadius: "12px",
          background: "#17201d",
          cursor: spacePan ? "grab" : "crosshair"
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
            position: "relative",
            width: `${imageWidth}px`,
            height: `${imageHeight}px`
          }}
        >
          <img src={src} alt="" width={imageWidth} height={imageHeight} draggable={false} />
          {boxes.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setSelectedId(b.id)}
              aria-label={`${b.label} ${b.x},${b.y}`}
              style={{
                position: "absolute",
                left: `${b.x}px`,
                top: `${b.y}px`,
                width: `${b.w}px`,
                height: `${b.h}px`,
                border: `${2 / zoom}px solid ${b.color}`,
                background: "transparent",
                padding: 0,
                cursor: "pointer"
              }}
            />
          ))}
        </div>

        {zoom > 1 && (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              right: "10px",
              bottom: "10px",
              width: "90px",
              height: "60px",
              border: "2px solid #fff",
              background: "rgba(23,32,29,0.75)",
              borderRadius: "6px"
            }}
          />
        )}

        {cornerPos && loupePos && selected && (
          <div
            aria-live="polite"
            style={{
              position: "absolute",
              left: `${loupePos.x}px`,
              top: `${loupePos.y}px`,
              background: "var(--sorot-surface)",
              border: "2px solid var(--sorot-ink)",
              borderRadius: "8px",
              padding: "6px 8px",
              fontSize: "11px",
              fontFamily: "monospace",
              pointerEvents: "none"
            }}
          >
            {`(${cornerPos.x}, ${cornerPos.y}) ${selected.w}×${selected.h}px`}
          </div>
        )}
      </div>
    </div>
  );
}
