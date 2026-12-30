import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Label, Role, SampleField } from "@sorot/core";
import { createAuthClient } from "@sorot/store-server";
import { validateTemplate } from "@sorot/template";
import { useAppStore, useIsVerifyProject } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { areColorsTooCloseInDeutan, contrastRatio } from "./color";

import { SignOffSettings } from "../verify/VerifyOverview";
import { PeoplePanel } from "./PeoplePanel";

const INVITE_ROLES: readonly Role[] = ["annotator", "reviewer", "organizer"];

export function SettingsScreen() {
  const { t } = useTranslation();
  const {
    store,
    apiBaseUrl,
    role,
    activeProjectId,
    labelSets,
    guidelines,
    revisions,
    templates,
    saveNewLabelSet,
    saveNewGuideline,
    saveTemplate
  } = useAppStore();

  const [tab, setTab] = useState<"labels" | "signoff" | "guideline" | "tags" | "template" | "team" | "webhooks" | "agents">("labels");
  const isVerify = useIsVerifyProject();
  const [inviteRole, setInviteRole] = useState<Role>(isVerify ? "reviewer" : "annotator");
  const [inviteEmail, setInviteEmail] = useState("");
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentRawToken, setAgentRawToken] = useState<string | null>(null);
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const client = createAuthClient(apiBaseUrl);
  const activeLabelSet = labelSets[labelSets.length - 1];
  const activeGuideline = guidelines[guidelines.length - 1];
  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;

  const [draftLabels, setDraftLabels] = useState<Label[]>(activeLabelSet?.labels ?? []);
  const [draftFields, setDraftFields] = useState<SampleField[]>(activeLabelSet?.sampleFields ?? []);
  const [guidelineText, setGuidelineText] = useState(activeGuideline?.markdown ?? "");
  const [tplJson, setTplJson] = useState(() =>
    activeTemplate ? JSON.stringify(activeTemplate, null, 2) : ""
  );
  const [tplMsg, setTplMsg] = useState<string | null>(null);

  const usedLabels = new Set(
    revisions.flatMap((r) =>
      r.payload.flatMap((p) => ("label" in p && typeof p.label === "string" ? [p.label] : []))
    )
  );

  const handleAddLabel = () => {
    setDraftLabels([
      ...draftLabels,
      {
        id: `label_${draftLabels.length + 1}`,
        name: `Label ${draftLabels.length + 1}`,
        meaning: "",
        color: "#7FD0FF",
        key: draftLabels.length < 9 ? String(draftLabels.length + 1) : null,
        order: draftLabels.length,
        archived: false
      }
    ]);
  };

  const handleSaveTemplate = async () => {
    try {
      const parsed: unknown = JSON.parse(tplJson);
      const res = validateTemplate(parsed);
      if (!res.ok) {
        setTplMsg(res.errors.map((e) => `${e.path}: ${e.message} (${e.fix})`).join(" | "));
        return;
      }
      await saveTemplate(res.value);
      setTplMsg(t("settings:templateValid"));
    } catch (err) {
      setTplMsg(err instanceof Error ? err.message : t("settings:templateInvalid"));
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([tplJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "project.sorot-template.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("settings:title")}</h1>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <Button variant={tab === "labels" ? "primary" : "default"} onClick={() => setTab("labels")}>
          {t("settings:tabLabels")}
        </Button>
        {isVerify && (
          <Button variant={tab === "signoff" ? "primary" : "default"} onClick={() => setTab("signoff")}>
            {t("verify:signOffTab")}
          </Button>
        )}
        <Button variant={tab === "guideline" ? "primary" : "default"} onClick={() => setTab("guideline")}>
          {t("settings:tabGuideline")}
        </Button>
        <Button variant={tab === "tags" ? "primary" : "default"} onClick={() => setTab("tags")}>
          {t("settings:tabTags")}
        </Button>
        <Button variant={tab === "template" ? "primary" : "default"} onClick={() => setTab("template")}>
          {t("settings:tabTemplate")}
        </Button>
        {store.capabilities.auth && (
          <>
            <Button variant={tab === "team" ? "primary" : "default"} onClick={() => setTab("team")}>
              {t("settings:tabTeam")}
            </Button>
            <Button variant={tab === "webhooks" ? "primary" : "default"} onClick={() => setTab("webhooks")}>
              {t("settings:tabWebhooks")}
            </Button>
            {role === "admin" && (
              <Button variant={tab === "agents" ? "primary" : "default"} onClick={() => setTab("agents")}>
                {t("settings:tabAgents")}
              </Button>
            )}
          </>
        )}
      </div>

      {tab === "labels" && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {draftLabels.map((lbl, idx) => {
              const ratio = contrastRatio("#17201D", lbl.color);
              const similar = draftLabels.find(
                (other, oIdx) => oIdx !== idx && !other.archived && areColorsTooCloseInDeutan(lbl.color, other.color)
              );
              return (
                <div
                  key={lbl.id}
                  style={{
                    border: "1px solid var(--sorot-border)",
                    borderRadius: "10px",
                    padding: "10px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px"
                  }}
                >
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      className="sorot-input"
                      style={{ maxWidth: "160px" }}
                      value={lbl.name}
                      onChange={(e) =>
                        setDraftLabels(
                          draftLabels.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                        )
                      }
                      aria-label={t("settings:labelName")}
                    />
                    <input
                      className="sorot-input"
                      style={{ maxWidth: "240px" }}
                      value={lbl.meaning}
                      placeholder={t("settings:labelMeaning")}
                      onChange={(e) =>
                        setDraftLabels(
                          draftLabels.map((x, i) => (i === idx ? { ...x, meaning: e.target.value } : x))
                        )
                      }
                    />
                    <input
                      type="color"
                      value={lbl.color}
                      onChange={(e) =>
                        setDraftLabels(
                          draftLabels.map((x, i) => (i === idx ? { ...x, color: e.target.value } : x))
                        )
                      }
                      aria-label={t("settings:labelColor")}
                    />
                    <Badge bg={lbl.color}>{lbl.name}</Badge>
                    <Button
                      onClick={() =>
                        setDraftLabels(
                          draftLabels.map((x, i) => (i === idx ? { ...x, archived: !x.archived } : x))
                        )
                      }
                    >
                      {lbl.archived ? t("settings:archived") : t("settings:archiveLabel")}
                    </Button>
                  </div>
                  {ratio < 4.5 && (
                    <div style={{ fontSize: "12px", fontWeight: 600 }}>
                      {t("settings:contrastWarn", { ratio })}
                    </div>
                  )}
                  {similar && (
                    <div style={{ fontSize: "12px" }}>
                      {t("settings:deutanWarn", { other: similar.name })}
                    </div>
                  )}
                  {lbl.archived && usedLabels.has(lbl.id) && (
                    <div style={{ fontSize: "12px" }}>{t("settings:archiveInUseWarn")}</div>
                  )}
                </div>
              );
            })}
            <div style={{ display: "flex", gap: "8px" }}>
              <Button onClick={handleAddLabel}>{t("common:add")}</Button>
              <Button variant="primary" onClick={() => void saveNewLabelSet(draftLabels, draftFields)}>
                {t("settings:saveNewVersion")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {tab === "guideline" && (
        <Card>
          <p style={{ fontWeight: 600, marginBottom: "8px" }}>
            {t("settings:guidelineVersion", { version: activeGuideline?.version ?? 1 })}
          </p>
          <textarea
            className="sorot-input"
            rows={10}
            value={guidelineText}
            onChange={(e) => setGuidelineText(e.target.value)}
          />
          <div style={{ marginTop: "10px" }}>
            <Button variant="primary" onClick={() => void saveNewGuideline(guidelineText)}>
              {t("settings:saveNewVersion")}
            </Button>
          </div>
        </Card>
      )}

      {tab === "tags" && (
        <Card>
          {draftFields.map((f, idx) => (
            <div key={f.id} style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
              <input
                className="sorot-input"
                style={{ maxWidth: "180px" }}
                value={f.name}
                onChange={(e) =>
                  setDraftFields(
                    draftFields.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                  )
                }
              />
              <Badge>{f.kind}</Badge>
              <Badge>{f.filledBy}</Badge>
              <label style={{ fontSize: "13px", display: "flex", alignItems: "center", gap: "4px" }}>
                <input
                  type="checkbox"
                  checked={f.visibleToAnnotator}
                  onChange={(e) =>
                    setDraftFields(
                      draftFields.map((x, i) =>
                        i === idx ? { ...x, visibleToAnnotator: e.target.checked } : x
                      )
                    )
                  }
                />
                {t("settings:tagVisible")}
              </label>
            </div>
          ))}
          <Button variant="primary" onClick={() => void saveNewLabelSet(draftLabels, draftFields)}>
            {t("settings:saveNewVersion")}
          </Button>
        </Card>
      )}

      {tab === "template" && (
        <Card>
          <textarea
            className="sorot-input"
            rows={14}
            style={{ fontFamily: "monospace", fontSize: "13px" }}
            value={tplJson}
            onChange={(e) => setTplJson(e.target.value)}
          />
          {tplMsg && <p style={{ fontSize: "13px", marginTop: "8px" }}>{tplMsg}</p>}
          <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
            <Button variant="primary" onClick={() => void handleSaveTemplate()}>
              {t("common:save")}
            </Button>
            <Button onClick={handleDownloadTemplate}>{t("settings:downloadTemplate")}</Button>
          </div>
        </Card>
      )}

      {tab === "signoff" && isVerify && <SignOffSettings key={activeProjectId} />}
      {tab === "team" && store.capabilities.auth && activeProjectId && <PeoplePanel />}
      {tab === "team" && store.capabilities.auth && activeProjectId && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "460px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:inviteRole")}
              <select
                className="sorot-input"
                data-testid="invite-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as Role)}
              >
                {INVITE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`common:roles.${r}`)}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:inviteEmail")}
              <input
                type="email"
                className="sorot-input"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
            </label>
            <Button
              variant="primary"
              onClick={async () => {
                setServerMsg(null);
                const res = await client.createInvitation({
                  projectId: activeProjectId,
                  role: inviteRole,
                  email: inviteEmail.trim() || null
                });
                if (res.ok && res.data.inviteUrl) {
                  setCreatedInviteUrl(res.data.inviteUrl);
                } else {
                  setServerMsg(res.data.error ?? "error");
                }
              }}
            >
              {t("settings:createInvite")}
            </Button>
            {createdInviteUrl && (
              <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "8px", borderRadius: "8px" }}>
                <div>{t("settings:copyOnceNotice")}</div>
                <code data-testid="invite-url" style={{ wordBreak: "break-all" }}>
                  {createdInviteUrl}
                </code>
              </div>
            )}
            {serverMsg && <Badge bg="var(--sorot-unsure)">{serverMsg}</Badge>}
          </div>
        </Card>
      )}

      {tab === "webhooks" && store.capabilities.auth && activeProjectId && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "460px" }}>
            <label style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:webhookUrl")}
              <input
                type="url"
                className="sorot-input"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
              />
            </label>
            <Button
              variant="primary"
              onClick={async () => {
                setServerMsg(null);
                const res = await client.createWebhook(activeProjectId, { url: webhookUrl });
                if (res.ok && res.data.secret) {
                  setWebhookSecret(res.data.secret);
                } else {
                  setServerMsg(res.data.error ?? "error");
                }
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
              <input
                type="text"
                className="sorot-input"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
              />
            </label>
            <Button
              variant="primary"
              onClick={async () => {
                setServerMsg(null);
                const res = await client.createAgentToken({
                  projectId: activeProjectId,
                  name: agentName.trim() || "agent"
                });
                if (res.ok && res.data.rawToken) {
                  setAgentRawToken(res.data.rawToken);
                } else {
                  setServerMsg(res.data.error ?? "error");
                }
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
