import { useTranslation } from "react-i18next";
import { useAppStore } from "../app/store";

export function LabelModeSwitch() {
  const { t } = useTranslation();
  const mode = useAppStore((s) => s.labelMode);
  const setMode = useAppStore((s) => s.setLabelMode);
  return (
    <div role="group" aria-label={t("work:mode.title")} className="sorot-segments">
      {(["simple", "advanced"] as const).map((value) => (
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>
          {t(`work:mode.${value}`)}
        </button>
      ))}
    </div>
  );
}
