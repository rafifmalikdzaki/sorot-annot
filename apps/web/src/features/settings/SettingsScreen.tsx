import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createAuthClient } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { AppearanceSwitch } from "../../ui/AppearanceSwitch";
import { Tabs } from "../../ui/Tabs";

/** Appearance and connections. Project labels and the team live on their own screens. */
export function SettingsScreen() {
  const { t } = useTranslation();
  const { store, apiBaseUrl, role, activeProjectId } = useAppStore();
  const [tab, setTab] = useState<"appearance" | "webhooks" | "agents">("appearance");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentRawToken, setAgentRawToken] = useState<string | null>(null);
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const client = createAuthClient(apiBaseUrl);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("settings:title")}</h1>

      <Tabs
        label={t("settings:title")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "appearance" as const, name: t("settings:tabAppearance") },
          ...(store.capabilities.auth ? [{ key: "webhooks" as const, name: t("settings:tabWebhooks") }] : []),
          ...(store.capabilities.auth && role === "admin" ? [{ key: "agents" as const, name: t("settings:tabAgents") }] : [])
        ]}
      />

      {tab === "appearance" && (
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("settings:appearance")}</h2>
          <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("settings:appearanceHint")}</p>
          <div style={{ maxWidth: "280px" }}>
            <AppearanceSwitch />
          </div>
        </Card>
      )}

      {tab === "webhooks" && store.capabilities.auth && activeProjectId && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "460px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:webhookUrl")}
              <input type="url" className="sorot-input" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
            </label>
            <Button
              variant="primary"
              onClick={async () => {
                setServerMsg(null);
                const res = await client.createWebhook(activeProjectId, { url: webhookUrl });
                if (res.ok && res.data.secret) setWebhookSecret(res.data.secret);
                else setServerMsg(res.data.error ?? "error");
              }}
            >
              {t("settings:addWebhook")}
            </Button>
            {webhookSecret && (
              <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "8px", borderRadius: "8px" }}>
                <div>{t("settings:copyOnceNotice")}</div>
                <code style={{ wordBreak: "break-all" }}>{webhookSecret}</code>
              </div>
            )}
            {serverMsg && <Badge bg="var(--sorot-unsure)">{serverMsg}</Badge>}
          </div>
        </Card>
      )}

      {tab === "agents" && store.capabilities.auth && role === "admin" && activeProjectId && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "460px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:agentTokenName")}
              <input type="text" className="sorot-input" value={agentName} onChange={(e) => setAgentName(e.target.value)} />
            </label>
            <Button
              variant="primary"
              onClick={async () => {
                setServerMsg(null);
                const res = await client.createAgentToken({
                  projectId: activeProjectId,
                  name: agentName.trim() || "agent"
                });
                if (res.ok && res.data.rawToken) setAgentRawToken(res.data.rawToken);
                else setServerMsg(res.data.error ?? "error");
              }}
            >
              {t("settings:createAgentToken")}
            </Button>
            {agentRawToken && (
              <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "8px", borderRadius: "8px" }}>
                <div>{t("settings:copyOnceNotice")}</div>
                <code style={{ wordBreak: "break-all" }}>{agentRawToken}</code>
              </div>
            )}
            {serverMsg && <Badge bg="var(--sorot-unsure)">{serverMsg}</Badge>}
          </div>
        </Card>
      )}
    </div>
  );
}
