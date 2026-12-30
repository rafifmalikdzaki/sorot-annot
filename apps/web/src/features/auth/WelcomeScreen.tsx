import { useState } from "react";
import { useTranslation } from "react-i18next";
import { LanguageSwitch } from "../../app/Shell";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { LoginScreen } from "./LoginAndActivity";

/** An invented Indonesian row, shown as is in both languages because the data is Indonesian. */
const EXAMPLE: Array<[text: string, label?: string]> = [
  ["Pesanan "],
  ["ZX-1042", "ORDER_ID"],
  [" belum tiba, kata "],
  ["Sari", "PERSON"]
];

/** The only thing a visitor sees before signing in: what Sorot is, and the way in. */
export function WelcomeScreen() {
  const { t } = useTranslation();
  const { authState, serverDown } = useAppStore();
  // Someone finishing an invite or their second step needs the form, not the introduction.
  const [fromLink] = useState(() => window.location.hash.startsWith("#token="));
  const intro = !fromLink && !authState?.authenticated;

  return (
    <div className="sorot-welcome">
      <header>
        <span className="sorot-brand-mark">{t("common:appName")}</span>
        <div style={{ width: "110px" }}>
          <LanguageSwitch />
        </div>
      </header>
      <main className={intro ? "sorot-welcome-grid" : "sorot-welcome-form"}>
        {intro && (
          <section key="intro">
            <h1>{t("auth:welcomeTitle")}</h1>
            <p className="sorot-welcome-lead">{t("auth:welcomeLead")}</p>
            <div className="sorot-welcome-example" role="img" aria-label={t("auth:welcomeExample")}>
              <p>
                {EXAMPLE.map(([text, label]) => (label ? <mark key={text} data-label={label}>{text}</mark> : text))}
              </p>
              <p>{EXAMPLE.map(([text, label]) => (label ? `[${label}]` : text)).join("")}</p>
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
