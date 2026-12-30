import { useTranslation } from "react-i18next";
import { useAppStore } from "../../app/store";
import { Card } from "../../ui/primitives";
import { LoginScreen } from "../auth/LoginAndActivity";

export function AccountScreen() {
  const { t } = useTranslation();
  const { actorName, role, store } = useAppStore();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "700px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("auth:accountTitle")}</h1>
      <Card>
        <p>
          <strong>{t("home:wizard.yourName")}</strong>: {actorName}
        </p>
        <p>
          <strong>{t("common:role")}</strong>: {t(`common:roles.${role}`)}
        </p>
        {!store.capabilities.auth && (
          <p style={{ marginTop: "10px", fontSize: "13px" }}>{t("common:browserOnlyNotice")}</p>
        )}
      </Card>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("auth:activityLog")}</h2>
        <p style={{ fontSize: "13px" }}>{t("auth:whatIsLogged")}</p>
      </Card>
      {store.capabilities.auth && <LoginScreen />}
    </div>
  );
}
