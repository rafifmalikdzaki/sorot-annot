import { useTranslation } from "react-i18next";
import { useAppStore } from "../../app/store";
import { Badge, Card } from "../../ui/primitives";
import { ActiveDevicesPanel, ActivityLogPanel, LoginScreen } from "../auth/LoginAndActivity";

export function AccountScreen() {
  const { t } = useTranslation();
  const { actorName, role, store, authState } = useAppStore();
  const isServerAuthed = store.capabilities.auth && authState?.authenticated && !authState.session?.requiresTotp;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "720px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <h1 style={{ fontSize: "26px" }}>{t("auth:accountTitle")}</h1>
        <Badge bg={store.capabilities.auth ? "var(--sorot-label-1)" : "var(--sorot-active)"}>
          {store.capabilities.auth ? t("auth:serverModeBadge") : t("auth:browserModeBadge")}
        </Badge>
      </div>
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
      {store.capabilities.auth && <LoginScreen />}
      {isServerAuthed && <ActiveDevicesPanel />}
      {isServerAuthed ? (
        <ActivityLogPanel />
      ) : (
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("auth:activityLog")}</h2>
          <p style={{ fontSize: "13px" }}>{t("auth:whatIsLogged")}</p>
        </Card>
      )}
    </div>
  );
}
