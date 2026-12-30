import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { createId, toCodePoints, type CommentKind, type GuidelineVersion } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { errorKey, verifyCall, type ThreadList, type ThreadView } from "./api";
import type { TextRange } from "./spans";
import { useLoaded } from "./useLoaded";

const KINDS: readonly CommentKind[] = ["tanya", "alasan", "usul_aturan"];

export const useIsManager = () => useAppStore((s) => s.role === "admin" || s.role === "organizer");

function Quote({ text, range }: { text: string; range: TextRange | null }) {
  const { t } = useTranslation();
  if (!range) return <span>{t("discuss:wholeRow")}</span>;
  return <q className="sorot-quote">{toCodePoints(text).slice(range.start, range.end).join("")}</q>;
}

/** One thread: what it is about, everything said, and what can be done with it. */
export function ThreadCard({ thread, text, number, onChanged }: { thread: ThreadView; text: string; number?: number; onChanged: () => void }) {
  const { t } = useTranslation();
  const manager = useIsManager();
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (path: string, body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      await verifyCall(`/threads/${thread.id}${path}`, body);
      onChanged();
      return true;
    } catch (err) {
      setError(t(errorKey(err)));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const answer = async () => {
    if (reply.trim() && (await send("/comments", { id: createId(), body: reply }))) setReply("");
  };
  return (
    <div className="sorot-thread" data-done={thread.done}>
      <p style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", fontSize: "13px" }}>
        <strong>
          {number ? `${number}. ` : ""}
          {t(`discuss:kind.${thread.comments[0]!.kind}`)}
        </strong>
        <Quote text={text} range={thread.segment} />
        {thread.done && <Badge bg="var(--sorot-label-1)">{t("discuss:done")}</Badge>}
        {thread.rule === "published" && <Badge>{t("discuss:inGuideline")}</Badge>}
      </p>
      {thread.comments.map((m) => (
        <p key={m.id} style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
          <strong>{m.mine ? t("discuss:you") : (m.who ?? (m.by === "organizer" ? t("discuss:organizer") : t("discuss:reviewer", { number: m.number })))}</strong>{" "}
          <small className="sorot-muted">{formatTime(m.at)}</small>
          <br />
          {m.body}
        </p>
      ))}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <input
          className="sorot-input"
          style={{ flex: "1 1 160px", width: "auto" }}
          aria-label={t("discuss:reply")}
          placeholder={t("discuss:reply")}
          maxLength={4000}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.stopPropagation(); // Ctrl+Enter must not submit the row as well.
            void answer();
          }}
        />
        <Button disabled={busy || !reply.trim()} onClick={() => void answer()}>
          {t("discuss:send")}
        </Button>
        {thread.canFinish && (
          <Button disabled={busy} onClick={() => void send("/done", { done: !thread.done })}>
            {t(thread.done ? "discuss:reopen" : "discuss:finish")}
          </Button>
        )}
        {manager && thread.rule !== "published" && (
          <Button disabled={busy} onClick={() => void send("/rule", { rule: thread.rule === null })}>
            {t(thread.rule === "draft" ? "discuss:dropRule" : "discuss:makeRule")}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Comments on the open row, with a box to add one. `range` is the part picked in the sentence. */
export function RowThreads({
  itemId,
  text,
  list,
  range,
  onRange,
  onUnsent,
  onChanged
}: {
  itemId: string;
  text: string;
  list: { blind: boolean; threads: ThreadView[] } | null;
  range: TextRange | null;
  onRange: (range: TextRange | null) => void;
  onUnsent?: (unsent: boolean) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const unsent = body.trim() !== "";
  useEffect(() => onUnsent?.(unsent), [onUnsent, unsent]);
  const add = async (kind: CommentKind) => {
    if (!unsent || busy) return;
    setBusy(true);
    setError(null);
    try {
      await verifyCall(`/items/${itemId}/threads`, { id: createId(), commentId: createId(), kind, body, segment: range });
      setBody("");
      onRange(null);
      onChanged();
    } catch (err) {
      setError(t(errorKey(err)));
    } finally {
      setBusy(false);
    }
  };
  // Closed until needed, so the questions stay close to the sentence on a phone.
  if (!opened && !range && !unsent && (list?.threads ?? []).length === 0) {
    return (
      <div>
        <Button onClick={() => setOpened(true)}>{t("discuss:title")}</Button>
      </div>
    );
  }
  return (
    <Card>
      <h2 style={{ fontSize: "16px", marginBottom: "4px" }}>{t("discuss:title")}</h2>
      <p className="sorot-muted" style={{ marginBottom: "10px" }}>{t(list?.blind ? "discuss:blind" : "discuss:open")}</p>
      {(list?.threads ?? []).map((th, i) => (
        <ThreadCard key={th.id} thread={th} text={text} number={i + 1} onChanged={onChanged} />
      ))}
      <label style={{ display: "block", fontWeight: 600, marginTop: "10px" }}>
        {t("discuss:about")} <Quote text={text} range={range} />
        <textarea
          id="row-comment"
          className="sorot-input"
          rows={2}
          maxLength={4000}
          style={{ marginTop: "6px", fontWeight: 400 }}
          placeholder={t("discuss:placeholder")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            e.stopPropagation(); // This sends the comment, not the whole row.
            void add("tanya");
          }}
        />
      </label>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "8px" }}>
        <span style={{ fontSize: "13px" }}>{t("discuss:sendAs")}</span>
        {KINDS.map((kind) => (
          <Button key={kind} disabled={busy || !unsent} onClick={() => void add(kind)}>
            {t(`discuss:kind.${kind}`)}
          </Button>
        ))}
        {range && <Button onClick={() => onRange(null)}>{t("discuss:useWholeRow")}</Button>}
      </div>
      {error && <p role="alert" style={{ marginTop: "8px", fontWeight: 600 }}>{error}</p>}
    </Card>
  );
}

/** Rules picked from comments. Reviewers see them only once they are published. */
function GuidelineDraft({ stamp }: { stamp: unknown }) {
  const { t } = useTranslation();
  const guidelines = useAppStore((s) => s.guidelines);
  const { data, reload } = useLoaded<{ rules: Array<{ id: string; text: string }> }>("/guideline-draft");
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  useEffect(() => void reload(), [stamp, reload]);
  const rules = (data?.rules ?? []).map((r) => ({ id: r.id, text: edited[r.id] ?? r.text }));
  const publish = async () => {
    setError(null);
    try {
      const { guideline } = await verifyCall<{ guideline: GuidelineVersion }>("/guideline", { version: guidelines.at(-1)?.version ?? 0, rules });
      useAppStore.setState((s) => ({ guidelines: [...s.guidelines, guideline] }));
      setPublished(true);
      await reload();
    } catch (err) {
      setError(t(errorKey(err)));
    }
  };
  if (rules.length === 0 && !published) return null;
  return (
    <Card style={{ background: "var(--sorot-paper)" }}>
      <h2 style={{ fontSize: "16px", marginBottom: "4px" }}>{t("discuss:draftTitle")}</h2>
      {rules.length === 0 ? (
        <p role="status">{t("discuss:published")}</p>
      ) : (
        <>
          <p style={{ marginBottom: "8px" }}>{t("discuss:draftBody")}</p>
          {rules.map((r) => (
            <textarea
              key={r.id}
              className="sorot-input"
              rows={2}
              aria-label={t("discuss:ruleText")}
              style={{ marginBottom: "8px" }}
              value={r.text}
              onChange={(e) => setEdited({ ...edited, [r.id]: e.target.value })}
            />
          ))}
          <Button variant="ink" disabled={rules.some((r) => !r.text.trim())} onClick={() => void publish()}>
            {t("discuss:publish")}
          </Button>
          {error && <p role="alert" style={{ marginTop: "8px", fontWeight: 600 }}>{error}</p>}
        </>
      )}
    </Card>
  );
}

const SHOW = ["open", "done", "all"] as const;

/** Every thread this person may read, newest activity first. */
export function VerifyDiscussion() {
  const { t } = useTranslation();
  const manager = useIsManager();
  const [show, setShow] = useState<(typeof SHOW)[number]>("open");
  const { data, previous, failed, reload } = useLoaded<ThreadList>(`/threads?show=${show}`, 20_000);
  const threads = previous?.threads ?? [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "24px" }}>{t("discuss:tab")}</h1>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {SHOW.map((k) => (
          <button key={k} type="button" className="sorot-pill" aria-pressed={show === k} onClick={() => setShow(k)}>
            {t(`discuss:show.${k}`)}
          </button>
        ))}
      </div>
      {manager && <GuidelineDraft stamp={data} />}
      {failed && !previous && (
        <Card role="alert">
          <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
          <Button onClick={() => void reload()}>{t("verify:retry")}</Button>
        </Card>
      )}
      {previous && threads.length === 0 && <Card>{t(show === "done" ? "discuss:noneDone" : "discuss:none")}</Card>}
      {threads.map((th) => (
        <Card key={th.id}>
          <p className="sorot-clamp" style={{ overflowWrap: "anywhere" }}>{th.text}</p>
          <ThreadCard thread={th} text={th.text} onChanged={() => void reload()} />
        </Card>
      ))}
    </div>
  );
}
