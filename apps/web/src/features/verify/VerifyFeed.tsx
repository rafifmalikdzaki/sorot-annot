import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { verifyCall, type Feed, type FeedEvent, type Summary } from "./api";
import { MarkedText, RowPanel, useLabelColors } from "./RowPanel";
import { useLoaded } from "./useLoaded";

const WHAT_COLOR: Record<string, string> = {
  clean: "var(--sorot-label-1)",
  approve: "var(--sorot-label-1)",
  changed: "var(--sorot-unsure)",
  flagged: "var(--sorot-unsure)",
  request_revision: "var(--sorot-label-2)"
};
const KINDS = ["", "clean", "changed", "decision"] as const;

export function FeedList({ events, picked, onPick }: { events: FeedEvent[]; picked?: string | null; onPick: (event: FeedEvent) => void }) {
  const { t } = useTranslation();
  const colors = useLabelColors();
  return (
    <ul className="sorot-feed">
      {events.map((e) => (
        <li key={e.id}>
          <button type="button" aria-pressed={picked === e.id} onClick={() => onPick(e)}>
            <span className="sorot-feed-head">
              <strong>{e.who}</strong>
              <span>{formatTime(e.at)}</span>
              <Badge bg={WHAT_COLOR[e.what] ?? "var(--sorot-paper)"}>{t(`verify:what.${e.what}`)}</Badge>
            </span>
            <span className="sorot-clamp">
              <MarkedText text={e.text} entities={e.entities} colors={colors} cut={e.cut} />
            </span>
            {e.comment && <span>“{e.comment}”</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Checks and decisions as they come in. */
export function VerifyFeed() {
  const { t } = useTranslation();
  const [who, setWho] = useState("");
  const [what, setWhat] = useState<(typeof KINDS)[number]>("");
  const [older, setOlder] = useState<{ events: FeedEvent[]; next: string | null } | null>(null);
  const [picked, setPicked] = useState<FeedEvent | null>(null);
  const query = new URLSearchParams({ ...(who ? { who } : {}), ...(what ? { what } : {}) }).toString();
  const { data, previous, failed, reload } = useLoaded<Feed>(`/feed${query ? `?${query}` : ""}`, 15_000);
  const { data: summary } = useLoaded<Summary>("/summary");
  useEffect(() => setOlder(null), [query]);

  const next = older ? older.next : data?.next;
  const more = async () => {
    const page = await verifyCall<Feed>(`/feed?${query}&before=${encodeURIComponent(next!)}`).catch(() => null);
    if (page) setOlder((known) => ({ events: [...(known?.events ?? []), ...page.events], next: page.next }));
  };
  const known = new Set<string>();
  const events = [...(previous?.events ?? []), ...(older?.events ?? [])].filter((e) => !known.has(e.id) && known.add(e.id));

  return (
    <div className={picked ? "sorot-verify-grid" : undefined}>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          <h1 style={{ fontSize: "24px" }}>{t("verify:feedTitle")}</h1>
          <span className="sorot-muted">{t("verify:feedLive")}</span>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <select className="sorot-input" style={{ width: "auto" }} aria-label={t("verify:person")} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{t("verify:mapEveryone")}</option>
            {(summary?.team?.people ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {KINDS.map((k) => (
            <button key={k} type="button" className="sorot-pill" aria-pressed={what === k} onClick={() => setWhat(k)}>
              {t(`verify:feedKind.${k || "all"}`)}
            </button>
          ))}
        </div>
        {!previous ? (
          <Card>
            <p>{t(failed ? "verify:loadFailed" : "verify:loading")}</p>
            {failed && <Button onClick={() => void reload()}>{t("verify:retry")}</Button>}
          </Card>
        ) : events.length === 0 ? (
          <Card>{t("verify:feedEmpty")}</Card>
        ) : (
          <Card className="sorot-flush">
            <FeedList events={events} picked={picked?.id ?? null} onPick={setPicked} />
          </Card>
        )}
        {next && (
          <div>
            <Button onClick={() => void more()}>{t("verify:feedOlder")}</Button>
          </div>
        )}
      </div>
      {picked && <RowPanel key={picked.itemId} id={picked.itemId} onClose={() => setPicked(null)} />}
    </div>
  );
}
