import { MetricDefinitionSchema, comparePii, piiOutcome, type Item, type MetricDefinition, type PiiAnswer, type Project } from "@sorot/core";
import { ApiError, parse, type Entered, type Row, type VerifyApi } from "./context.js";
import { organizerTags, readableTags, rowTags, sampleFields } from "./tags.js";
import { originalEntities } from "./routes.js";

const MAX_SAVED = 50;
const MAX_SOURCE = 4000;
const CHUNK = 500;

type FirstAnswers = Map<string, { need: number; answers: Array<{ actorId: string; guideline: number; seconds: number; answer: PiiAnswer }> }>;

export function registerFormulaRoutes({ db, route, audit }: VerifyApi, firstAnswers: (ctx: Entered) => Promise<FirstAnswers>): void {
  /** One line per finished shared row, for formulas: no text, names or row ids. */
  route("get", "/pairs", "project.manage", async (c, ctx) => {
    const complete = [...(await firstAnswers(ctx))].filter(([, r]) => r.answers.length >= Math.max(2, r.need));
    const fields = (await sampleFields(db, ctx.projectId)).filter((f) => !f.archived);
    const items = new Map<string, Item>();
    let tags = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < complete.length; i += CHUNK) {
      const ids = complete.slice(i, i + CHUNK).map(([id]) => id);
      for (const r of await db.all<Row>(`SELECT data_json FROM items WHERE id IN (${ids.map(() => "?").join(", ")})`, ids)) items.set(parse<Item>(r).id, parse<Item>(r));
      tags = new Map([...tags, ...(await organizerTags(db, ids))]);
    }
    const yesNo = (ok: boolean | null) => (ok ? "yes" : "no");
    const rows = complete.map(([id, row]) => {
      // The same person always comes first, as in the agreement score.
      const [a, b] = [...row.answers].sort((x, y) => (x.actorId < y.actorId ? -1 : 1)) as [(typeof row.answers)[0], (typeof row.answers)[0]];
      const item = items.get(id)!;
      const kind = comparePii(a.answer, b.answer).kind;
      const own = { ...rowTags(fields, item, tags.get(id) as never), ...a.answer.tags };
      const named = Object.entries(readableTags(fields, own)).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : v]);
      return {
        beda: kind === "agree" ? 0 : 1,
        jenis: kind,
        detik: (a.seconds + b.seconds) / 2,
        A: piiOutcome(originalEntities(item), a.answer),
        B: piiOutcome(originalEntities(item), b.answer),
        masker_A: yesNo(a.answer.maskOk),
        masker_B: yesNo(b.answer.maskOk),
        kalimat_A: yesNo(a.answer.sentenceOk),
        kalimat_B: yesNo(b.answer.sentenceOk),
        guideline: `v${Math.max(...row.answers.map((x) => x.guideline))}`,
        bagian: item.batch,
        ...Object.fromEntries(named)
      };
    });
    return c.json({ rows, tags: fields.map((f) => Object.keys(readableTags([{ ...f, kind: "text" }], { [f.id]: "x" }))[0]!) });
  });

  route("post", "/formulas", "project.manage", async (c, ctx) => {
    const { formula, remove } = (await c.req.json()) as { formula?: unknown; remove?: string };
    const parsed = formula ? MetricDefinitionSchema.safeParse({ ...(formula as object), projectId: ctx.projectId, view: {} }) : null;
    if (!remove && (!parsed?.success || parsed.data.source.length > MAX_SOURCE || !parsed.data.name.trim() || parsed.data.name.length > 80 || parsed.data.language === "python")) {
      throw new ApiError(400, "invalid_request");
    }
    const project = await db.tx(function* (q) {
      const current = parse<Project>((yield q.get<Row>("SELECT data_json FROM projects WHERE id = ?", [ctx.projectId])) as Row);
      const id = remove ?? parsed!.data!.id;
      const others: MetricDefinition[] = (current.formulas ?? []).filter((m) => m.id !== id);
      if (!remove && others.length >= MAX_SAVED) throw new ApiError(400, "too_many");
      const next: Project = { ...current, formulas: remove ? others : [...others, parsed!.data!] };
      yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [JSON.stringify(next), ctx.projectId]);
      yield* audit(q, ctx, remove ? "formula.removed" : "formula.saved", null);
      return next;
    });
    return c.json({ project });
  });
}
