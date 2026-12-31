import { useTranslation } from "react-i18next";
import { useAppStore } from "../app/store";
import type { Theme } from "./theme";

export function AppearanceSwitch() {
  const { t } = useTranslation();
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const pick = (next: Theme) => setTheme(next);

  return (
    <div role="group" aria-label={t("settings:appearance")} style={{ display: "flex", gap: "6px" }}>
      {(["light", "dark"] as const).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => pick(value)}
          aria-pressed={theme === value}
          style={{
            flex: 1,
            padding: "4px 8px",
            borderRadius: "6px",
            border: "1px solid var(--sorot-line)",
            background: theme === value ? "var(--sorot-active)" : "var(--sorot-surface)",
            color: theme === value ? "var(--sorot-on-active)" : "var(--sorot-ink)",
            fontWeight: 700,
            cursor: "pointer"
          }}
        >
          {t(value === "light" ? "settings:themeLight" : "settings:themeDark")}
        </button>
      ))}
    </div>
  );
}
