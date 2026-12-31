import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface PaletteLabel {
  id: string;
  name: string;
  color: string;
}

/** Pinned labels come first and get the number keys. Kept on this device, for each project. */
export function useLabelOrder<T extends PaletteLabel>(projectId: string | null, labels: readonly T[]) {
  const key = `sorot-pins:${projectId}`;
  const read = () => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const [pins, setPins] = useState<string[]>(read);
  useEffect(() => setPins(read()), [key]);
  const ordered = useMemo(() => {
    const pinned = pins.flatMap((id) => labels.find((l) => l.id === id) ?? []);
    return [...pinned, ...labels.filter((l) => !pins.includes(l.id))];
  }, [labels, pins]);
  const togglePin = (id: string) => {
    const next = pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id];
    setPins(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };
  return { ordered, pins, togglePin };
}

/** `ordered` decides the number keys; `shown` is the part left after searching. */
export function LabelPalette({
  ordered,
  shown = ordered,
  pins,
  active,
  counts,
  onPick,
  onPin
}: {
  ordered: readonly PaletteLabel[];
  shown?: readonly PaletteLabel[];
  pins: readonly string[];
  active: string | null;
  counts: ReadonlyMap<string, number>;
  onPick: (id: string) => void;
  onPin: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="sorot-palette">
      {shown.map((l) => {
        const n = ordered.findIndex((o) => o.id === l.id) + 1;
        const pinned = pins.includes(l.id);
        return (
          <li key={l.id}>
            <button type="button" className="sorot-palette-pick" aria-pressed={active === l.id} onClick={() => onPick(l.id)}>
              <kbd>{n > 0 && n < 10 ? n : ""}</kbd>
              <span className="sorot-swatch" style={{ background: l.color }} />
              <span className="sorot-palette-name">{l.name}</span>
              {counts.get(l.id) ? <span className="sorot-palette-count">{counts.get(l.id)}</span> : null}
            </button>
            <button
              type="button"
              className="sorot-palette-pin"
              aria-pressed={pinned}
              aria-label={t(pinned ? "work:adv.unpin" : "work:adv.pin", { name: l.name })}
              title={t(pinned ? "work:adv.unpin" : "work:adv.pin", { name: l.name })}
              onClick={() => onPin(l.id)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M5 1.5h6l-1 5 2.5 2.5h-9L6 6.5z M8 9v5.5" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              </svg>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
