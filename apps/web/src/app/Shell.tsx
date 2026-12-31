import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Role } from "@sorot/core";
import { useAppStore, useIsVerifyProject, type RouteKey } from "./store";
import { AppearanceSwitch } from "../ui/AppearanceSwitch";

const NAV_BY_ROLE: Record<Role, RouteKey[]> = {
  annotator: ["home", "work"],
  reviewer: ["home", "review", "results"],
  organizer: ["home", "data", "work", "review", "results", "team", "setup", "settings"],
  admin: ["home", "data", "work", "review", "results", "team", "setup", "settings"]
};

const VERIFY_NAV_BY_ROLE: Record<Role, RouteKey[]> = {
  annotator: ["home", "work"],
  reviewer: ["home", "work", "review", "results"],
  organizer: ["home", "data", "work", "review", "results", "team", "setup", "settings"],
  admin: ["home", "data", "work", "review", "results", "team", "setup", "settings"]
};

const ROUTE_LABEL_KEY: Record<RouteKey, string> = {
  home: "nav:home",
  data: "nav:data",
  work: "nav:label",
  review: "nav:review",
  results: "nav:results",
  team: "nav:team",
  setup: "nav:setup",
  settings: "nav:settings",
  learn: "nav:learn",
  tour: "learn:tourTitle",
  practice: "learn:practiceTitle",
  account: "nav:account"
};

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  const { locale, setLocale } = useAppStore();
  const handleLang = (next: "id" | "en") => {
    setLocale(next);
    void i18n.changeLanguage(next);
  };

  return (
    <div role="group" aria-label={t("common:language")} style={{ display: "flex", gap: "6px", marginTop: "6px" }}>
      <button
        type="button"
        onClick={() => handleLang("id")}
        aria-pressed={locale === "id"}
        style={{
          flex: 1,
          padding: "4px 8px",
          borderRadius: "6px",
          border: "1px solid var(--sorot-line)",
          background: locale === "id" ? "var(--sorot-active)" : "var(--sorot-surface)",
          color: locale === "id" ? "var(--sorot-on-active)" : "var(--sorot-ink)",
          fontWeight: 700,
          cursor: "pointer"
        }}
      >
        ID
      </button>
      <button
        type="button"
        onClick={() => handleLang("en")}
        aria-pressed={locale === "en"}
        style={{
          flex: 1,
          padding: "4px 8px",
          borderRadius: "6px",
          border: "1px solid var(--sorot-line)",
          background: locale === "en" ? "var(--sorot-active)" : "var(--sorot-surface)",
          color: locale === "en" ? "var(--sorot-on-active)" : "var(--sorot-ink)",
          fontWeight: 700,
          cursor: "pointer"
        }}
      >
        EN
      </button>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { role, setRole, route, setRoute, store, actorName, setActorName } =
    useAppStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const { people, loadPeople, activeProjectId } = useAppStore();
  const resetRequests = people.filter((p) => p.resetRequest).length;
  useEffect(() => {
    void loadPeople();
    const timer = setInterval(() => void loadPeople(), 60_000);
    return () => clearInterval(timer);
  }, [loadPeople, activeProjectId, role, route === "home"]);

  const isVerify = useIsVerifyProject();
  const visibleRoutes = (isVerify ? VERIFY_NAV_BY_ROLE : NAV_BY_ROLE)[role].filter(
    (r) => r !== "team" || store.capabilities.auth
  );

  const navigate = (r: RouteKey) => {
    setRoute(r);
    setMenuOpen(false);
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", flexDirection: "row" }}>
      <aside
        aria-label={t("nav:menuLabel")}
        style={{
          width: "210px",
          flex: "none",
          background: "var(--sorot-surface)",
          borderRight: "1px solid var(--sorot-border)",
          padding: "14px 12px",
          gap: "4px"
        }}
        className={`sorot-side ${menuOpen ? "flex flex-col" : "hidden md:flex md:flex-col"}`}
      >
        <div style={{ marginBottom: "14px", padding: "0 4px" }}>
          <span className="sorot-brand-mark">{t("common:appName")}</span>
        </div>

        <nav style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          {visibleRoutes.map((r) => {
            const active = route === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => navigate(r)}
                aria-current={active ? "page" : undefined}
                style={{
                  textAlign: "left",
                  padding: "8px 12px",
                  borderRadius: "8px",
                  border: 0,
                  background: active ? "var(--sorot-active)" : "transparent",
                  color: active ? "var(--sorot-on-active)" : "var(--sorot-ink)",
                  fontWeight: 600,
                  cursor: "pointer",
                  fontSize: "15px"
                }}
              >
                {t(ROUTE_LABEL_KEY[r])}
                {r === "home" && resetRequests > 0 && (
                  <span className="sorot-count" aria-label={t("settings:resetRequests")}>
                    {resetRequests}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          style={{
            marginTop: "auto",
            paddingTop: "14px",
            borderTop: "1px solid var(--sorot-border)",
            display: "flex",
            flexDirection: "column",
            gap: "6px"
          }}
        >
          <button
            type="button"
            onClick={() => navigate("learn")}
            style={{
              textAlign: "left",
              padding: "6px 10px",
              borderRadius: "8px",
              background: route === "learn" ? "var(--sorot-active)" : "transparent",
              color: route === "learn" ? "var(--sorot-on-active)" : "var(--sorot-ink)",
              border: "none",
              cursor: "pointer",
              fontWeight: 600
            }}
          >
            {t("nav:learn")}
          </button>

          <button
            type="button"
            onClick={() => navigate("account")}
            style={{
              textAlign: "left",
              padding: "6px 10px",
              borderRadius: "8px",
              background: route === "account" ? "var(--sorot-active)" : "transparent",
              color: route === "account" ? "var(--sorot-on-active)" : "var(--sorot-ink)",
              border: "none",
              cursor: "pointer",
              fontWeight: 600
            }}
          >
            {t("nav:account")}
          </button>

          {!store.capabilities.auth && <label style={{ fontSize: "12px", fontWeight: 600, marginTop: "6px" }}>
            {t("nav:viewAs")}
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="sorot-input"
              style={{ marginTop: "4px", padding: "4px 8px", fontSize: "13px" }}
            >
              <option value="annotator">{t("common:roles.annotator")}</option>
              <option value="reviewer">{t("common:roles.reviewer")}</option>
              <option value="organizer">{t("common:roles.organizer")}</option>
              <option value="admin">{t("common:roles.admin")}</option>
            </select>
          </label>}

          {!store.capabilities.auth && (
            <label style={{ fontSize: "12px", fontWeight: 600 }}>
              {t("home:wizard.yourName")}
              <input
                type="text"
                value={actorName}
                onChange={(e) => setActorName(e.target.value)}
                className="sorot-input"
                style={{ marginTop: "4px", padding: "4px 8px", fontSize: "13px" }}
              />
            </label>
          )}

          <AppearanceSwitch />
          <LanguageSwitch />
        </div>
      </aside>

      {menuOpen && (
        <button
          type="button"
          className="sorot-scrim md:hidden"
          aria-label={t("nav:closeMenu")}
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <header
          className={store.capabilities.serverEnforcedBlindMode ? "flex md:hidden" : "flex"}
          style={{
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 16px",
            borderBottom: "1px solid var(--sorot-border)",
            background: "var(--sorot-surface)"
          }}
        >
          <div className="md:hidden"><button
            type="button"
            className="sorot-btn"
            onClick={() => setMenuOpen((v) => !v)}
          >
            {menuOpen ? t("nav:closeMenu") : t("nav:openMenu")}
          </button></div>
          {!store.capabilities.serverEnforcedBlindMode && (
            <span style={{ fontSize: "12px", fontWeight: 600 }}>
              {t("common:browserOnlyNotice")}
            </span>
          )}
        </header>

        <main className="sorot-main">{children}</main>
      </div>
    </div>
  );
}
