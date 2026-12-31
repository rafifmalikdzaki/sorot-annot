import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createAuthClient } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";

/** The project's name and description, and putting it away without losing anything. */
export function ProjectDetails() {
  const { t } = useTranslation();
  const { projects, activeProjectId, updateProject } = useAppStore();
  const project = projects.find((p) => p.id === activeProjectId);
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [perItem, setPerItem] = useState(project?.annotatorsPerItem ?? 2);
  const [blindMode, setBlindMode] = useState(project?.blindMode !== false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!project) return null;

  const save = async (patch: Parameters<typeof updateProject>[0], done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await updateProject(patch);
      setMessage(t(done));
    } catch {
      setMessage(t("settings:projectFailed"));
    }
    setBusy(false);
  };
  const same = name.trim() === project.name && description.trim() === project.description;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "620px" }}>
      <Card>
        <div className="sorot-form">
          <label>
            {t("home:wizard.projectName")}
            <input className="sorot-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.projectDesc")}
            <input className="sorot-input" value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.perItem")}
            <input type="number" min={1} max={10} className="sorot-input" value={perItem} onChange={(e) => setPerItem(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} />
          </label>
          <label className="sorot-check">
            <input type="checkbox" checked={blindMode} onChange={(e) => setBlindMode(e.target.checked)} />
            {t("home:wizard.blindMode")}
          </label>
          <p style={{ fontSize: "13px" }}>{t("settings:overlapWarning")}</p>
        </div>
        <div style={{ marginTop: "14px" }}>
          <Button
            variant="primary"
            disabled={busy || !name.trim()}
            onClick={() => void save({ name: name.trim(), description: description.trim(), annotatorsPerItem: perItem, blindMode }, "settings:projectSaved")}
          >
            {t("common:save")}
          </Button>
        </div>
      </Card>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t(project.archivedAt ? "settings:restoreTitle" : "settings:archiveTitle")}</h2>
        <p style={{ marginBottom: "12px" }}>{t(project.archivedAt ? "settings:restoreBody" : "settings:archiveBody")}</p>
        <Button
          disabled={busy}
          onClick={() =>
            void save(
              { archivedAt: project.archivedAt ? null : new Date().toISOString() },
              project.archivedAt ? "settings:restored" : "settings:archivedNow"
            )
          }
        >
          {t(project.archivedAt ? "settings:restoreProject" : "settings:archiveProject")}
        </Button>
      </Card>
      {message && (
        <p role="status" style={{ fontWeight: 600 }}>
          {message}
        </p>
      )}
    </div>
  );
}

function OnceOnly({ value }: { value: string }) {
  const { t } = useTranslation();
  return (
    <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "8px", borderRadius: "8px" }}>
      <div>{t("settings:copyOnceNotice")}</div>
      <code style={{ wordBreak: "break-all" }}>{value}</code>
    </div>
  );
}

/** Webhooks and agent tokens. Each one works for this project only. */
export function Connections() {
  const { t } = useTranslation();
  const { apiBaseUrl, role, activeProjectId } = useAppStore();
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentToken, setAgentToken] = useState<string | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);
  const client = createAuthClient(apiBaseUrl);
  if (!activeProjectId) return null;

  const addWebhook = async () => {
    setWebhookError(null);
    const res = await client.createWebhook(activeProjectId, { url: webhookUrl });
    if (res.ok && res.data.secret) setWebhookSecret(res.data.secret);
    else setWebhookError(res.data.error ?? "error");
  };
  const addToken = async () => {
    setAgentError(null);
    const res = await client.createAgentToken({ projectId: activeProjectId, name: agentName.trim() || "agent" });
    if (res.ok && res.data.rawToken) setAgentToken(res.data.rawToken);
    else setAgentError(res.data.error ?? "error");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", maxWidth: "620px" }}>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "10px" }}>{t("settings:tabWebhooks")}</h2>
        <div className="sorot-form">
          <label>
            {t("settings:webhookUrl")}
            <input type="url" className="sorot-input" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
          </label>
          <Button variant="primary" onClick={() => void addWebhook()}>
            {t("settings:addWebhook")}
          </Button>
          {webhookSecret && <OnceOnly value={webhookSecret} />}
          {webhookError && <Badge bg="var(--sorot-unsure)">{webhookError}</Badge>}
        </div>
      </Card>
      {role === "admin" && (
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "10px" }}>{t("settings:tabAgents")}</h2>
          <div className="sorot-form">
            <label>
              {t("settings:agentTokenName")}
              <input type="text" className="sorot-input" value={agentName} onChange={(e) => setAgentName(e.target.value)} />
            </label>
            <Button variant="primary" onClick={() => void addToken()}>
              {t("settings:createAgentToken")}
            </Button>
            {agentToken && <OnceOnly value={agentToken} />}
            {agentError && <Badge bg="var(--sorot-unsure)">{agentError}</Badge>}
          </div>
        </Card>
      )}
    </div>
  );
}
