import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { useActivity, useNames, useRows } from "./hooks";
import { MarkedText, RowPanel } from "./RowPanel";
import type { Activity, ActivityKind } from "./rows";

const KIND_COLOR: Record<ActivityKind, string> = {
  submitted: "var(--sorot-label-1)",
  changed: "var(--sorot-label-3)",
  flagged: "var(--sorot-unsure)",
  approve: "var(--sorot-label-1)",
  request_revision: "var(--sorot-label-2)"
};
const FILTERS = {
  all: null,
  answers: ["submitted", "changed", "flagged"],
  flagged: ["flagged"],
  decisions: ["approve", "request_revision"]
} as const satisfies Record<string, readonly ActivityKind[] | null>;
const PAGE = 30;

export function ActivityList({ events, picked, onPick }: { events: Activity[]; picked?: string | null; onPick: (event: Activity) => void }) {
  const { t } = useTranslation();
  const nameOf = useNames();
  return (
    <ul className="sorot-feed">
      {events.map((e) => (
        <li key={e.id}>
          <button type="button" aria-pressed={picked === e.id} onClick={() => onPick(e)}>
            <span className="sorot-feed-head">
              <strong>{nameOf(e.actorId)}</strong>
              <span>{formatTime(e.at)}</span>
              <Badge bg={KIND_COLOR[e.kind]}>{t(`overview:kind.${e.kind}`)}</Badge>
            </span>
            <span className="sorot-clamp">
              <MarkedText text={e.row.text} answer={e.answer} limit={280} />
            </span>
            {e.note && <span>“{e.note}”</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Answers and decisions as they come in. */
export function ActivityFeed({ onReview }: { onReview: (itemId: string) => void }) {
  const { t } = useTranslation();
  const online = useAppStore((s) => s.store.capabilities.auth);
  const rows = useRows();
  const activity = useActivity();
  const nameOf = useNames();
  const [who, setWho] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<Activity | null>(null);
  const kinds: readonly ActivityKind[] | null = FILTERS[filter];
  const events = activity.filter((e) => (!who || e.actorId === who) && (!kinds || kinds.includes(e.kind)));
  // The row may have changed since it was opened.
  const row = picked && rows.find((r) => r.item.id === picked.row.item.id);

  return (
    <div className={row ? "sorot-split" : undefined}>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          <h1 style={{ fontSize: "24px" }}>{t("overview:latest")}</h1>
          {online && <span className="sorot-muted">{t("overview:live")}</span>}
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <select className="sorot-input" style={{ width: "auto" }} aria-label={t("overview:person")} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{t("overview:everyone")}</option>
            {[...new Set(activity.map((e) => e.actorId))].map((id) => (
              <option key={id} value={id}>
                {nameOf(id)}
              </option>
            ))}
          </select>
          {(Object.keys(FILTERS) as Array<keyof typeof FILTERS>).map((k) => (
            <button key={k} type="button" className="sorot-pill" aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {t(`overview:filter.${k}`)}
            </button>
          ))}
        </div>
        {events.length === 0 ? (
          <Card>{t(activity.length === 0 ? "overview:feedEmpty" : "overview:noMatch")}</Card>
        ) : (
          <Card className="sorot-flush">
            <ActivityList events={events.slice(0, shown)} picked={picked?.id ?? null} onPick={setPicked} />
          </Card>
        )}
        {events.length > shown && (
          <div>
            <Button onClick={() => setShown(shown + PAGE)}>{t("overview:older")}</Button>
          </div>
        )}
      </div>
      {row && <RowPanel key={row.item.id} row={row} onClose={() => setPicked(null)} onReview={onReview} />}
    </div>
  );
}
