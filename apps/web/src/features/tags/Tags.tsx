import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createId, type SampleField, type TagValue, type TagValues } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";

/** One tag to fill in, in the form the organizer chose. */
export function TagInput({ field, value, onChange }: { field: SampleField; value: TagValue | undefined; onChange: (value: TagValue) => void }) {
  const { t } = useTranslation();
  const legend = `${field.name}${field.required ? ` (${t("tags:required")})` : ""}`;
  if (field.kind === "one" || field.kind === "many") {
    const chosen = Array.isArray(value) ? value : value ? [String(value)] : [];
    const toggle = (id: string) => {
      const on = chosen.includes(id);
      if (field.kind === "one") return onChange(on ? null : id);
      onChange(on ? chosen.filter((x) => x !== id) : [...chosen, id]);
    };
    return (
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 600, marginBottom: "6px" }}>{legend}</legend>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {field.options.filter((o) => !o.archived || chosen.includes(o.id)).map((o) => (
            <button key={o.id} type="button" className="sorot-pill" aria-pressed={chosen.includes(o.id)} onClick={() => toggle(o.id)}>
              {o.name}
            </button>
          ))}
        </div>
        {field.meaning && <p className="sorot-muted">{field.meaning}</p>}
      </fieldset>
    );
  }
  return (
    <label style={{ fontWeight: 600 }}>
      {legend}
      <input
        className="sorot-input"
        style={{ marginTop: "6px", fontWeight: 400 }}
        type={field.kind}
        step="any"
        maxLength={500}
        value={value === null || value === undefined ? "" : String(value)}
        onChange={(e) => onChange(e.target.value === "" ? null : field.kind === "number" ? Number(e.target.value) : e.target.value)}
      />
      {field.meaning && <span className="sorot-muted">{field.meaning}</span>}
    </label>
  );
}

const KINDS = ["one", "many", "text", "number", "date"] as const;
const FILLERS = ["annotator", "organizer"] as const;

function Choice<K extends string>({ legend, values, value, name, locked, onChange }: { legend: string; values: readonly K[]; value: K; name: (k: K) => string; locked: boolean; onChange: (k: K) => void }) {
  return (
    <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 600, marginBottom: "6px" }}>{legend}</legend>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {values.map((k) => (
          <Button key={k} variant={k === value ? "primary" : "default"} aria-pressed={k === value} onClick={() => onChange(k)}>
            {name(k)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

function blank(): SampleField {
  return { id: createId(), name: "", meaning: "", kind: "one", options: [], filledBy: "annotator", required: false, visibleToAnnotator: true, inAgreement: false, order: 0, archived: false };
}

/** Where organizers decide what else to record about each row. */
export function TagSettings() {
  const { t } = useTranslation();
  const { labelSets, saveField } = useAppStore();
  const [draft, setDraft] = useState<SampleField | null>(null);
  const [option, setOption] = useState("");
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const fields = labelSets.at(-1)?.sampleFields ?? [];
  const isSaved = draft !== null && fields.some((f) => f.id === draft.id);
  const edit = (next: Partial<SampleField>) => {
    setSaved(false);
    setFailed(false);
    setDraft((old) => (old ? { ...old, ...next } : old));
  };
  const open = (field: SampleField) => {
    setSaved(false);
    setFailed(false);
    setOption("");
    setDraft(field);
  };
  const addOption = () => {
    const name = option.trim();
    if (!draft || !name) return;
    const known = draft.options.find((o) => o.name.toLowerCase() === name.toLowerCase());
    edit({ options: known ? draft.options.map((o) => (o === known ? { ...o, archived: false } : o)) : [...draft.options, { id: createId(), name, archived: false }] });
    setOption("");
  };
  const save = async (field: SampleField) => {
    setFailed(false);
    try {
      const clean = { ...field, name: field.name.trim() };
      await saveField(clean);
      setDraft(clean);
      setSaved(true);
    } catch {
      setFailed(true);
    }
  };
  const choices = draft?.kind === "one" || draft?.kind === "many";
  const fromData = draft?.filledBy === "dataset";
  const clash = draft !== null && fields.some((f) => f.id !== draft.id && f.name.toLowerCase() === draft.name.trim().toLowerCase());
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div>
        <h2 style={{ fontSize: "20px" }}>{t("tags:title")}</h2>
        <p>{t("tags:about")}</p>
      </div>
        <div className="sorot-tag-layout">
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {fields.map((f) => (
              <button key={f.id} type="button" className="sorot-choice" aria-pressed={draft?.id === f.id} onClick={() => open(f)}>
                <strong>{f.name}</strong>
                <span>{f.archived ? t("tags:off") : `${t(`tags:kind.${f.kind}`)}, ${t(`tags:by.${f.filledBy}`)}`}</span>
              </button>
            ))}
            <Button onClick={() => open(blank())}>{t("tags:add")}</Button>
          </div>
          {!draft ? (
            <Card>{t(fields.length === 0 ? "tags:none" : "tags:pick")}</Card>
          ) : (
            <Card>
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <label style={{ fontWeight: 600 }}>
                  {t("tags:name")}
                  <input className="sorot-input" style={{ marginTop: "6px", fontWeight: 400 }} maxLength={60} value={draft.name} onChange={(e) => edit({ name: e.target.value })} />
                </label>
                {!fromData && <Choice
                  legend={t("tags:whoFills")}
                  values={FILLERS}
                  value={draft.filledBy as (typeof FILLERS)[number]}
                  name={(k) => t(`tags:filler.${k}`)}
                  locked={isSaved}
                  onChange={(filledBy) => edit({ filledBy, required: false })}
                />}
                {!fromData && (
                  <>
                    <Choice legend={t("tags:form")} values={KINDS} value={draft.kind} name={(k) => t(`tags:kind.${k}`)} locked={isSaved} onChange={(kind) => edit({ kind })} />
                    {choices && (
                      <div>
                        <p style={{ fontWeight: 600, marginBottom: "6px" }}>{t("tags:options")}</p>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
                          {draft.options.filter((o) => !o.archived).map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              className="sorot-pill"
                              aria-label={t("tags:removeOption", { name: o.name })}
                              onClick={() => edit({ options: draft.options.map((x) => (x === o ? { ...o, archived: true } : x)) })}
                            >
                              {o.name} ×
                            </button>
                          ))}
                        </div>
                        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                          <input
                            className="sorot-input"
                            style={{ flex: "1 1 160px", width: "auto" }}
                            aria-label={t("tags:newOption")}
                            placeholder={t("tags:newOption")}
                            maxLength={60}
                            value={option}
                            onChange={(e) => setOption(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && addOption()}
                          />
                          <Button onClick={addOption}>{t("tags:addOption")}</Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {isSaved && <p className="sorot-muted">{t("tags:fixed")}</p>}
                {draft.filledBy === "annotator" ? (
                  <label>
                    <input type="checkbox" checked={draft.required} onChange={(e) => edit({ required: e.target.checked })} /> <strong>{t("tags:mustFill")}</strong>
                    <span className="sorot-muted" style={{ display: "block" }}>{t("tags:mustFillHint")}</span>
                  </label>
                ) : (
                  <label>
                    <input type="checkbox" checked={draft.visibleToAnnotator} onChange={(e) => edit({ visibleToAnnotator: e.target.checked })} />{" "}
                    <strong>{t("tags:visible")}</strong>
                  </label>
                )}
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <Button
                    variant="ink"
                    disabled={!draft.name.trim() || clash || (choices && !fromData && !draft.options.some((o) => !o.archived))}
                    onClick={() => void save(draft)}
                  >
                    {t("tags:save")}
                  </Button>
                  {isSaved && <Button onClick={() => void save({ ...draft, archived: !draft.archived })}>{t(draft.archived ? "tags:turnOn" : "tags:turnOff")}</Button>}
                </div>
                {saved && <p role="status">{t("tags:saved")}</p>}
                {clash && <p role="alert">{t("tags:nameTaken")}</p>}
                {failed && <p role="alert">{t("work:saveError")}</p>}
              </div>
            </Card>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <Card>
              <h2 style={{ fontSize: "16px", marginBottom: "10px" }}>{t("tags:preview")}</h2>
              <Preview fields={[...fields.filter((f) => f.id !== draft?.id), ...(draft ? [draft] : [])]} />
            </Card>
            <div>
              <h2 style={{ fontSize: "16px", marginBottom: "6px" }}>{t("tags:uses")}</h2>
              <p>{t("tags:useFilter")}</p>
              <p>{t("tags:useSplit")}</p>
              <p>{t("tags:useExport")}</p>
            </div>
          </div>
        </div>
    </div>
  );
}

function Preview({ fields }: { fields: SampleField[] }) {
  const { t } = useTranslation();
  const [values, setValues] = useState<TagValues>({});
  const shown = fields.filter((f) => !f.archived && f.name && (f.filledBy === "annotator" || f.visibleToAnnotator));
  if (shown.length === 0) return <p>{t("tags:previewEmpty")}</p>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {shown.map((f) =>
        f.filledBy === "annotator" ? (
          <TagInput key={f.id} field={f} value={values[f.id]} onChange={(v) => setValues({ ...values, [f.id]: v })} />
        ) : (
          <p key={f.id}>
            <strong>{f.name}</strong> <span className="sorot-muted">{t("tags:locked")}</span>
          </p>
        )
      )}
    </div>
  );
}
