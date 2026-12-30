import { useState } from "react";
import { Button } from "../../ui/primitives";

export interface SorterItem {
  id: string;
  src: string;
  label: string | null;
}

export function ImageSorter({
  items,
  labels,
  onChange,
  undoLabel
}: {
  items: SorterItem[];
  labels: string[];
  onChange: (next: SorterItem[]) => void;
  undoLabel: string;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<SorterItem[][]>([]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const applyBatch = (label: string) => {
    if (selected.size === 0) return;
    setHistory((prev) => [...prev, items]);
    onChange(items.map((it) => (selected.has(it.id) ? { ...it, label } : it)));
    setSelected(new Set());
  };

  const undoBatch = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    onChange(prev);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {labels.map((lbl) => (
          <Button key={lbl} onClick={() => applyBatch(lbl)} disabled={selected.size === 0}>
            {lbl}
          </Button>
        ))}
        <Button onClick={undoBatch} disabled={history.length === 0}>
          {undoLabel}
        </Button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: "8px" }}>
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            aria-pressed={selected.has(it.id)}
            onClick={() => toggle(it.id)}
            style={{
              padding: "4px",
              borderRadius: "8px",
              border: selected.has(it.id) ? "3px solid var(--sorot-active)" : "2px solid var(--sorot-ink)",
              background: "var(--sorot-surface)",
              cursor: "pointer"
            }}
          >
            <img src={it.src} alt="" style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px" }} />
            <div style={{ fontSize: "11px", fontWeight: 600 }}>{it.label ?? "—"}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
