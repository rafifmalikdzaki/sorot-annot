import { useState } from "react";
import { useTranslation } from "react-i18next";
import { advance, grade, startLesson, trainResult, type LessonState } from "@sorot/quality";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { BILINGUAL_LESSONS } from "./lessons";

const TOUR_WORDS = "Dosennya sabar banget tapi wifi di gedung F sering putus.".split(" ");

const HELP_TOPICS = [
  { key: "unsure", id: "Tekan R saat ragu untuk mengirim ke reviewer.", en: "Press R when unsure to route to a reviewer." },
  { key: "highlight", id: "Pilih stabilo atau tekan 1-9, lalu klik kata awal dan akhir.", en: "Pick a highlighter or press 1-9, then click first and last words." },
  { key: "zoom", id: "Gunakan tombol + / - atau tahan spasi untuk menggeser gambar.", en: "Use + / - or hold Space to pan images." },
  { key: "export", id: "Buka layar Hasil lalu pilih isi, format, dan unduh.", en: "Open Results, pick scope and format, then download." }
];

export function TourScreen() {
  const { t, i18n } = useTranslation();
  const { completeTour, setRoute } = useAppStore();
  const lesson = i18n.language.startsWith("en")
    ? BILINGUAL_LESSONS[0]!.enLesson
    : BILINGUAL_LESSONS[0]!.idLesson;

  const [state, setState] = useState<LessonState>(() => startLesson(lesson));
  const [pen, setPen] = useState<string | null>(null);
  const [startIdx, setStartIdx] = useState<number | null>(null);
  const [endIdx, setEndIdx] = useState<number | null>(null);

  const step = lesson.steps[state.at];

  const handleWordClick = (idx: number) => {
    if (state.at === 0) {
      setState((prev) => advance(lesson, prev, { event: "pen.pick", data: { label: "Positif" } }));
      return;
    }
    if (state.at !== 1) return;
    if (startIdx === null) {
      if (idx === 4) {
        setStartIdx(4);
      } else {
        setState((prev) => advance(lesson, prev, { event: "span.make", data: { from: idx, to: idx } }));
      }
      return;
    }
    const lo = Math.min(startIdx, idx);
    const hi = Math.max(startIdx, idx);
    setStartIdx(lo);
    setEndIdx(hi);
    setState((prev) => advance(lesson, prev, { event: "span.make", data: { from: lo, to: hi } }));
  };

  const finishAndGo = (next: "home" | "practice") => {
    completeTour();
    setRoute(next);
  };

  return (
    <Card style={{ maxWidth: "820px", margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
        <h1 style={{ fontSize: "24px" }}>{t("learn:tourTitle")}</h1>
        <Button onClick={() => finishAndGo("home")}>{t("common:skip")}</Button>
      </div>

      {!state.done && step ? (
        <>
          <Badge bg="var(--sorot-active)">
            {t("learn:tourStepCounter", { current: state.at + 1, total: lesson.steps.length })}
          </Badge>
          <p aria-live="polite" style={{ fontSize: "18px", fontWeight: 600, margin: "12px 0" }}>
            {state.hint ?? step.say}
          </p>

          <div style={{ display: "flex", gap: "8px", marginBottom: "14px" }}>
            {[
              { id: "Positif", color: "var(--sorot-label-1)" },
              { id: "Negatif", color: "var(--sorot-label-2)" },
              { id: "Netral", color: "var(--sorot-label-3)" }
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPen(p.id);
                  setState((prev) => advance(lesson, prev, { event: "pen.pick", data: { label: p.id } }));
                }}
                style={{
                  padding: "8px 14px",
                  borderRadius: "10px",
                  border: pen === p.id ? "3px solid var(--sorot-ink)" : "2px solid var(--sorot-ink)",
                  background: p.color,
                  fontWeight: 700,
                  cursor: "pointer"
                }}
              >
                {p.id}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", padding: "14px", background: "var(--sorot-paper)", borderRadius: "12px", marginBottom: "14px" }}>
            {TOUR_WORDS.map((w, idx) => {
              const inMine =
                startIdx !== null &&
                ((endIdx !== null && idx >= startIdx && idx <= endIdx) || idx === startIdx);
              const inBima = state.at === 3 && idx >= 8 && idx <= 9;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleWordClick(idx)}
                  style={{
                    fontSize: "19px",
                    padding: "2px 6px",
                    borderRadius: "6px",
                    border: "1px solid transparent",
                    background: inMine && inBima
                      ? "var(--sorot-label-2)"
                      : inMine
                        ? "rgba(255,157,184,0.45)"
                        : "transparent",
                    cursor: "pointer"
                  }}
                >
                  {w}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button onClick={() => setState((prev) => advance(lesson, prev, { event: "show" }))}>
              {t("common:showMeHow")}
            </Button>
            {state.at === 2 && (
              <Button
                variant="primary"
                onClick={() => setState((prev) => advance(lesson, prev, { event: "answer.send" }))}
              >
                {t("learn:tourSend")}
              </Button>
            )}
            {state.at === 3 && (
              <Button
                variant="primary"
                onClick={() => setState((prev) => advance(lesson, prev, { event: "decision.make" }))}
              >
                {t("review:decideApprove")}
              </Button>
            )}
          </div>
        </>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <p aria-live="polite" style={{ fontSize: "20px", fontWeight: 700 }}>
            {t("learn:tourDone")}
          </p>
          <Button variant="primary" onClick={() => finishAndGo("practice")}>
            {t("learn:tourGoPractice")}
          </Button>
        </div>
      )}
    </Card>
  );
}

const PRACTICE_ITEMS = [
  { id: "p1", text: "Wifi sering putus saat ujian.", answer: "negatif" },
  { id: "p2", text: "Dosen ramah dan menjelaskan pelan-pelan.", answer: "positif" },
  { id: "p3", text: "Jadwal kuliah semester depan sudah terbit.", answer: "netral" },
  { id: "p4", text: "AC ruang 201 tidak dingin sama sekali.", answer: "negatif" },
  { id: "p5", text: "Perpustakaan buka sampai malam, sangat membantu.", answer: "positif" }
];

export function PracticeScreen() {
  const { t } = useTranslation();
  const [marks, setMarks] = useState<Array<{ id: string; ok: boolean }>>([]);
  const [idx, setIdx] = useState(0);
  const [reported, setReported] = useState<string[]>([]);

  const item = PRACTICE_ITEMS[idx];
  const summary = trainResult(marks, { pass: 0.8, min: 5 });

  const pick = (choice: string) => {
    if (!item) return;
    const res = grade({ type: "choice", answer: item.answer }, choice);
    setMarks((prev) => [...prev.filter((m) => m.id !== item.id), { id: item.id, ok: res.ok }]);
    if (idx < PRACTICE_ITEMS.length - 1) setIdx(idx + 1);
  };

  return (
    <Card style={{ maxWidth: "720px", margin: "0 auto" }}>
      <h1 style={{ fontSize: "24px", marginBottom: "10px" }}>{t("learn:practiceTitle")}</h1>
      {summary.state === "passed" ? (
        <div style={{ background: "var(--sorot-label-1)", padding: "14px", borderRadius: "10px", fontWeight: 700 }}>
          {t("learn:practicePassed", { right: summary.right, n: summary.n })}
        </div>
      ) : summary.state === "again" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <p>{t("learn:practiceAgain", { count: summary.wrong.length })}</p>
          <Button
            variant="primary"
            onClick={() => {
              const firstWrongIdx = PRACTICE_ITEMS.findIndex((p) => summary.wrong.includes(p.id));
              setIdx(Math.max(0, firstWrongIdx));
              setMarks((prev) => prev.filter((m) => !summary.wrong.includes(m.id)));
            }}
          >
            {t("common:retry")}
          </Button>
        </div>
      ) : summary.state === "going" && item ? (
        <>
          <p style={{ fontSize: "13px", marginBottom: "8px" }}>
            {t("learn:practiceGoing", { right: summary.right, n: summary.n, left: summary.left })}
          </p>
          <p style={{ fontSize: "20px", padding: "14px", background: "var(--sorot-paper)", borderRadius: "10px" }}>
            {item.text}
          </p>
          <div style={{ display: "flex", gap: "8px", marginTop: "12px", flexWrap: "wrap" }}>
            {(
              [
                { id: "positif", bg: "var(--sorot-label-1)" },
                { id: "netral", bg: "var(--sorot-label-3)" },
                { id: "negatif", bg: "var(--sorot-label-2)" }
              ] as const
            ).map((opt) => (
              <Button key={opt.id} className="sorot-on-label" onClick={() => pick(opt.id)} style={{ background: opt.bg }}>
                {opt.id}
              </Button>
            ))}
            <Button
              onClick={() => setReported((prev) => [...new Set([...prev, item.id])])}
              disabled={reported.includes(item.id)}
            >
              {t("learn:reportBadKey")}
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}

export function LearnScreen() {
  const { t, i18n } = useTranslation();
  const { setRoute, tourCompleted } = useAppStore();
  const [roleTab, setRoleTab] = useState<"annotator" | "reviewer" | "organizer">("annotator");
  const [query, setQuery] = useState("");
  const isEn = i18n.language.startsWith("en");

  const filteredHelp = HELP_TOPICS.filter((h) => {
    const q = query.trim().toLowerCase();
    if (!q) return false;
    return h.key.includes(q) || h.id.toLowerCase().includes(q) || h.en.toLowerCase().includes(q);
  });

  const lessonsForRole = BILINGUAL_LESSONS.filter((l) => l.role === roleTab);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("learn:title")}</h1>
      <p>{t("learn:subtitle")}</p>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {(["annotator", "reviewer", "organizer"] as const).map((r) => (
          <Button
            key={r}
            variant={roleTab === r ? "primary" : "default"}
            onClick={() => setRoleTab(r)}
          >
            {t(`learn:tab${r.charAt(0).toUpperCase()}${r.slice(1)}`)}
          </Button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {lessonsForRole.map((b) => {
          const l = isEn ? b.enLesson : b.idLesson;
          return (
            <Card key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
              <div>
                <strong>{l.title}</strong>
                <div style={{ fontSize: "13px" }}>
                  {t("learn:minutes", { minutes: l.minutes })}
                  {b.id === "sorot-kata" && tourCompleted ? ` · ${t("learn:completed")}` : ""}
                </div>
              </div>
              <Button
                variant="primary"
                onClick={() => setRoute(b.id === "sorot-kata" ? "tour" : "practice")}
              >
                {b.id === "sorot-kata" && tourCompleted ? t("learn:repeatLesson") : t("learn:startLesson")}
              </Button>
            </Card>
          );
        })}
      </div>

      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "8px" }}>{t("learn:helpSearchTitle")}</h2>
        <input
          className="sorot-input"
          placeholder={t("learn:helpSearchPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {filteredHelp.length > 0 && (
          <ul style={{ marginTop: "10px", fontSize: "14px" }}>
            {filteredHelp.map((h) => (
              <li key={h.key}>{isEn ? h.en : h.id}</li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
