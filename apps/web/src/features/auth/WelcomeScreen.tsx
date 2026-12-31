import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitch } from "../../app/Shell";
import { AppearanceSwitch } from "../../ui/AppearanceSwitch";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { LoginScreen } from "./LoginAndActivity";

type Example = Array<[text: string, label?: string]>;

/** Invented Indonesian sentences, shown as is in both languages. */
const LABELS: Example = [["Makanannya enak", "Positif"], [", tapi "], ["antrenya lama", "Negatif"], ["."]];
const MASKS: Example = [["Pesanan "], ["ZX-1042", "ORDER_ID"], [" belum tiba, kata "], ["Sari", "PERSON"]];

/** The only thing a visitor sees before signing in: what Sorot is, and the way in. */
export function WelcomeScreen() {
  const { t } = useTranslation();
  const { authState, serverDown, welcome, locale } = useAppStore();
  const masks = welcome?.example === "masks";
  const example = masks ? MASKS : LABELS;
  // Someone finishing an invite or their second step needs the form, not the introduction.
  const [fromLink] = useState(() => window.location.hash.startsWith("#token="));
  const intro = !fromLink && !authState?.authenticated;

  return (
    <div className="sorot-welcome">
      <header>
        <span className="sorot-brand-mark">{t("common:appName")}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", width: "150px" }}>
          <AppearanceSwitch />
          <LanguageSwitch />
        </div>
      </header>
      <main className={intro ? "sorot-welcome-grid" : "sorot-welcome-form"}>
        {intro && (
          <section key="intro">
            <h1>{welcome?.title[locale] ?? t("auth:welcomeTitle")}</h1>
            <p className="sorot-welcome-lead">{welcome?.lead[locale] ?? t("auth:welcomeLead")}</p>
            <div className="sorot-welcome-example" role="img" aria-label={t(masks ? "auth:welcomeExampleMasks" : "auth:welcomeExample")}>
              <p>
                {example.map(([text, label]) => (label ? <mark key={text} data-label={label}>{text}</mark> : text))}
              </p>
              {masks && <p>{example.map(([text, label]) => (label ? `[${label}]` : text)).join("")}</p>}
            </div>
          </section>
        )}
        <div key="form" className="sorot-welcome-card">
          {serverDown ? (
            <Card>
              <p role="alert" style={{ marginBottom: "12px" }}>{t("auth:serverDown")}</p>
              <Button variant="primary" onClick={() => window.location.reload()}>{t("common:retry")}</Button>
            </Card>
          ) : (
            <LoginScreen />
          )}
        </div>
      </main>
    </div>
  );
}
