/** What signed-out visitors read. Set with SOROT_WELCOME; without it the app shows its own general text. */
export interface Welcome {
  title: { id: string; en: string };
  lead: { id: string; en: string };
  /** "masks" shows personal data being replaced by its label; otherwise a plain labelling example. */
  example?: "masks";
}

const MAX_LENGTH = 300;

function bilingual(value: unknown): { id: string; en: string } | null {
  const v = value as { id?: unknown; en?: unknown } | null | undefined;
  const ok = (s: unknown): s is string => typeof s === "string" && s.trim() !== "" && s.length <= MAX_LENGTH;
  return ok(v?.id) && ok(v?.en) ? { id: v.id, en: v.en } : null;
}

/** A typo here must not take the server down, so bad settings are reported and skipped. */
export function readWelcome(raw: string | undefined): Welcome | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    const title = bilingual(parsed?.title);
    const lead = bilingual(parsed?.lead);
    if (title && lead) return { title, lead, ...(parsed?.example === "masks" ? { example: "masks" as const } : {}) };
  } catch {
    // Reported below.
  }
  console.error("SOROT_WELCOME is ignored: it needs title and lead, each with id and en text up to 300 characters.");
  return null;
}
