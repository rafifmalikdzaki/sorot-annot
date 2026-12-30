import { useTranslation } from "react-i18next";
import { createAuthClient } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { ActiveDevicesPanel, ActivityLogPanel, ChangePasswordPanel } from "../auth/LoginAndActivity";

export function AccountScreen() {
  const { t } = useTranslation();
  const { actorName, role, store, authState, apiBaseUrl, refreshAuth } = useAppStore();
  const online = store.capabilities.auth;
  const email = authState?.user?.username;

  const signOut = async () => {
    await createAuthClient(apiBaseUrl).logout();
    await refreshAuth();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "720px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <h1 style={{ fontSize: "26px" }}>{t("auth:accountTitle")}</h1>
        {!online && <Badge bg="var(--sorot-active)">{t("auth:browserModeBadge")}</Badge>}
      </div>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <div style={{ overflowWrap: "anywhere", minWidth: 0 }}>
            <h2 style={{ fontSize: "20px" }}>{actorName}</h2>
            {email && email !== actorName && <p>{email}</p>}
            <p>{t(`common:roles.${role}`)}</p>
          </div>
          {online && <Button onClick={() => void signOut()}>{t("auth:signOut")}</Button>}
        </div>
        {!online && <p style={{ marginTop: "10px", fontSize: "13px" }}>{t("common:browserOnlyNotice")}</p>}
      </Card>
      {online && <ChangePasswordPanel />}
      {online && <ActiveDevicesPanel />}
      {online && (role === "admin" || role === "organizer") && <ActivityLogPanel />}
    </div>
  );
}
