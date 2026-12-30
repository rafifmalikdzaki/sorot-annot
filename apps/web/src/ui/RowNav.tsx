import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./primitives";

/** Remembers, on this device, the furthest row opened, so people can go back and return to where they were. */
export function useLastSeen(key: string, ids: readonly string[], index: number): number {
  const storageKey = `sorot:last-seen:${key}`;
  const [saved, setSaved] = useState(() => localStorage.getItem(storageKey));
  const last = useMemo(() => (saved ? ids.indexOf(saved) : -1), [ids, saved]);
  const id = ids[index];
  useEffect(() => {
    if (id === undefined || index <= last) return;
    localStorage.setItem(storageKey, id);
    setSaved(id);
  }, [storageKey, id, index, last]);
  return Math.max(last, index);
}

/** The same four buttons on every labelling screen. `index` equals `total` once every row is finished. */
export function RowNav(props: { index: number; total: number; lastSeen: number; disabled?: boolean; onGo: (index: number) => void }) {
  const { t } = useTranslation();
  const { index, total, lastSeen, disabled = false, onGo } = props;
  const targets = [
    ["work:first", 0, index > 0],
    ["work:prev", index - 1, index > 0],
    ["work:next", index + 1, index < total - 1],
    ["work:lastSeen", lastSeen, lastSeen < total && lastSeen !== index]
  ] as const;
  return (
    <div role="group" aria-label={t("work:rowNav")} className="sorot-row-nav">
      {targets.map(([key, to, usable]) => (
        <Button key={key} disabled={disabled || !usable} onClick={() => onGo(to)}>
          {t(key)}
        </Button>
      ))}
    </div>
  );
}
