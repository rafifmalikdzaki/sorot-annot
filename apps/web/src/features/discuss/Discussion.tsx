import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { isSubmitted, toCodePoints, type CommentKind, type Thread } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { useNames, useRows } from "../overview/hooks";

const KINDS: readonly CommentKind[] = ["tanya", "alasan", "usul_aturan"];
export type TextRange = { start: number; end: number };

const useIsManager = () => useAppStore((s) => s.role === "admin" || s.role === "organizer");

/** Runs one save at a time and keeps the text on screen when it fails. */
function useSaving() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, failed, save };
}

function Quote({ text, range }: { text: string; range: TextRange | null }) {
  const { t } = useTranslation();
  if (!range) return <span>{t("discuss:wholeRow")}</span>;
  return <q className="sorot-quote">{toCodePoints(text).slice(range.start, range.end).join("")}</q>;
}

/** One thread: what it is about, everything said, and what can be done with it. */
function ThreadCard({ thread, text }: { thread: Thread; text: string }) {
  const { t } = useTranslation();
  const manager = useIsManager();
  const nameOf = useNames();
  const { actorId, addComment, changeThread } = useAppStore();
  const [reply, setReply] = useState("");
  const { busy, failed, save } = useSaving();
  const answer = async () => {
    if (!reply.trim() || busy) return;
    if (await save(() => addComment({ itemId: thread.itemId, threadId: thread.id, kind: "alasan", body: reply }))) setReply("");
  };
  const published = thread.rule?.version != null;
  return (
    <div className="sorot-thread">
      <p style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", fontSize: "13px" }}>
        <strong>{t(`review:commentKind.${thread.comments[0]!.kind}`)}</strong>
        <Quote text={text} range={thread.segment} />
        {thread.doneAt && <Badge bg="var(--sorot-label-1)">{t("discuss:done")}</Badge>}
        {published && <Badge>{t("discuss:inGuideline")}</Badge>}
      </p>
      {thread.comments.map((m) => (
        <p key={m.id} style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
          <strong>{m.authorId === actorId ? t("discuss:you") : nameOf(m.authorId)}</strong> <small className="sorot-muted">{formatTime(m.createdAt)}</small>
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
          onKeyDown={(e) => e.key === "Enter" && void answer()}
        />
        <Button disabled={busy || !reply.trim()} onClick={() => void answer()}>
          {t("discuss:send")}
        </Button>
        {(manager || thread.comments[0]!.authorId === actorId) && (
          <Button disabled={busy} onClick={() => void save(() => changeThread(thread.id, { doneAt: thread.doneAt ? null : new Date().toISOString() }))}>
            {t(thread.doneAt ? "discuss:reopen" : "discuss:finish")}
          </Button>
        )}
        {manager && !published && (
          <Button disabled={busy} onClick={() => void save(() => changeThread(thread.id, { rule: thread.rule ? null : { version: null } }))}>
            {t(thread.rule ? "discuss:dropRule" : "discuss:makeRule")}
          </Button>
        )}
      </div>
      {failed && <p role="alert">{t("work:saveError")}</p>}
    </div>
  );
}

/** Threads this person may read. In a blind project labellers see only their own messages on rows they have not submitted. */
function useReadableThreads(): { threads: Thread[]; waiting: (itemId: string) => boolean } {
  const { threads, revisions, submittedItemIds, role, actorId, projects, activeProjectId } = useAppStore();
  const blind = role === "annotator" && projects.find((p) => p.id === activeProjectId)?.blindMode !== false;
  return useMemo(() => {
    const submitted = new Set(
      blind
        ? [...submittedItemIds, ...revisions.filter((r) => r.actorId === actorId && isSubmitted(r)).map((r) => r.itemId)]
        : []
    );
    const waiting = (itemId: string) => blind && !submitted.has(itemId);
    const readable = threads
      .map((th) => (waiting(th.itemId) ? { ...th, comments: th.comments.filter((m) => m.authorId === actorId) } : th))
      .filter((th) => th.comments.length > 0);
    return { threads: readable, waiting };
  }, [threads, revisions, submittedItemIds, blind, actorId]);
}

/** Messages about the open row, with a box to add one. `range` is the part of the text picked elsewhere on the screen. */
export function RowThreads({ itemId, text, range = null, onUnsent }: { itemId: string; text: string; range?: TextRange | null; onUnsent?: (unsent: boolean) => void }) {
  const { t } = useTranslation();
  const { addComment, loadThreads, store } = useAppStore();
  const { threads, waiting } = useReadableThreads();
  const [body, setBody] = useState("");
  const [opened, setOpened] = useState(false);
  const { busy, failed, save } = useSaving();
  const blind = waiting(itemId);
  const list = threads.filter((th) => th.itemId === itemId);
  const unsent = body.trim() !== "";
  useEffect(() => onUnsent?.(unsent), [onUnsent, unsent]);
  // Submitting a row opens what others wrote about it.
  const onServer = store.capabilities.auth;
  useEffect(() => {
    if (onServer) void loadThreads().catch(() => undefined);
  }, [onServer, itemId, blind, loadThreads]);
  const add = async (kind: CommentKind) => {
    if (!unsent || busy) return;
    if (await save(() => addComment({ itemId, segment: range, kind, body }))) setBody("");
  };
  if (!opened && !range && !unsent && list.length === 0) {
    return (
      <div>
        <Button onClick={() => setOpened(true)}>{t("discuss:title")}</Button>
      </div>
    );
  }
  return (
    <Card>
      <h2 style={{ fontSize: "16px", marginBottom: "4px" }}>{t("discuss:title")}</h2>
      {blind && <p className="sorot-muted">{t("discuss:blind")}</p>}
      {list.map((th) => (
        <ThreadCard key={th.id} thread={th} text={text} />
      ))}
      <label style={{ display: "block", fontWeight: 600, marginTop: "10px" }}>
        {t("discuss:about")} <Quote text={text} range={range} />
        <textarea
          className="sorot-input"
          rows={2}
          maxLength={4000}
          style={{ marginTop: "6px", fontWeight: 400 }}
          placeholder={t("discuss:placeholder")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginTop: "8px" }}>
        <span style={{ fontSize: "13px" }}>{t("discuss:sendAs")}</span>
        {KINDS.map((kind) => (
          <Button key={kind} disabled={busy || !unsent} onClick={() => void add(kind)}>
            {t(`review:commentKind.${kind}`)}
          </Button>
        ))}
      </div>
      {failed && <p role="alert">{t("work:saveError")}</p>}
    </Card>
  );
}

/** Rules picked from messages. Labellers see them only once they are published. */
function GuidelineDraft() {
  const { t } = useTranslation();
  const { threads, publishRules } = useAppStore();
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [published, setPublished] = useState(false);
  const { busy, failed, save } = useSaving();
  const rules = threads
    .filter((th) => th.rule && th.rule.version === null)
    .map((th) => ({ threadId: th.id, text: edited[th.id] ?? (th.comments.find((m) => m.kind === "usul_aturan") ?? th.comments[0]!).body }));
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
              key={r.threadId}
              className="sorot-input"
              rows={2}
              aria-label={t("discuss:ruleText")}
              style={{ marginBottom: "8px" }}
              value={r.text}
              onChange={(e) => setEdited({ ...edited, [r.threadId]: e.target.value })}
            />
          ))}
          <Button variant="ink" disabled={busy || rules.some((r) => !r.text.trim())} onClick={() => void save(() => publishRules(rules)).then((ok) => ok && setPublished(true))}>
            {t("discuss:publish")}
          </Button>
          {failed && <p role="alert">{t("work:saveError")}</p>}
        </>
      )}
    </Card>
  );
}

const SHOW = ["open", "done", "all"] as const;

/** Every thread this person may read, newest activity first. With `mine`, only the ones they wrote in. */
export function DiscussionList({ mine = false }: { mine?: boolean }) {
  const { t } = useTranslation();
  const manager = useIsManager();
  const actorId = useAppStore((s) => s.actorId);
  const [show, setShow] = useState<(typeof SHOW)[number]>("open");
  const { threads } = useReadableThreads();
  const rows = useRows();
  const textOf = useMemo(() => new Map(rows.map((r) => [r.item.id, r.text])), [rows]);
  const readable = mine ? threads.filter((th) => th.comments.some((m) => m.authorId === actorId)) : threads;
  if (mine && readable.length === 0) return null;
  const shown = readable
    .filter((th) => show === "all" || Boolean(th.doneAt) === (show === "done"))
    .sort((a, b) => b.comments.at(-1)!.createdAt.localeCompare(a.comments.at(-1)!.createdAt));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ fontSize: "20px" }}>{t(mine ? "discuss:mine" : "discuss:tab")}</h2>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {SHOW.map((k) => (
          <button key={k} type="button" className="sorot-pill" aria-pressed={show === k} onClick={() => setShow(k)}>
            {t(`discuss:show.${k}`)}
          </button>
        ))}
      </div>
      {manager && <GuidelineDraft />}
      {shown.length === 0 && <Card>{t(show === "done" ? "discuss:noneDone" : "discuss:none")}</Card>}
      {shown.map((th) => (
        <Card key={th.id}>
          <p className="sorot-clamp" style={{ overflowWrap: "anywhere" }}>{textOf.get(th.itemId)}</p>
          <ThreadCard thread={th} text={textOf.get(th.itemId) ?? ""} />
        </Card>
      ))}
    </div>
  );
}
