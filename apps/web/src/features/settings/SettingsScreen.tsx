import { useTranslation } from "react-i18next";
import { LanguageSwitch } from "../../app/Shell";
import { AppearanceSwitch } from "../../ui/AppearanceSwitch";
import { LabelModeSwitch } from "../../ui/LabelModeSwitch";
import { Card } from "../../ui/primitives";

/** Personal preferences. Everything that belongs to a project is in that project's Setup. */
export function SettingsScreen() {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "560px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("settings:title")}</h1>
      <p>{t("settings:lead")}</p>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "10px" }}>{t("settings:appearance")}</h2>
        <AppearanceSwitch />
      </Card>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "10px" }}>{t("common:language")}</h2>
        <LanguageSwitch />
      </Card>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("work:mode.title")}</h2>
        <p style={{ fontSize: "14px", marginBottom: "10px" }}>{t("work:mode.hint")}</p>
        <LabelModeSwitch />
      </Card>
    </div>
  );
}
