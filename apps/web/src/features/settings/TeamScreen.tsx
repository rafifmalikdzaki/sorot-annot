import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Role } from "@sorot/core";
import { createAuthClient, type InvitationRow } from "@sorot/store-server";
import { useAppStore, useIsVerifyProject } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { PeoplePanel } from "./PeoplePanel";

const INVITE_ROLES: readonly Role[] = ["annotator", "reviewer", "organizer"];

function openInvite(invite: InvitationRow) {
  return !invite.acceptedAt && !invite.revokedAt && invite.expiresAt > new Date().toISOString();
}

/** Who can sign in, who has been invited, and how to add or remove them. */
export function TeamScreen() {
  const { t } = useTranslation();
  const { apiBaseUrl, activeProjectId, role } = useAppStore();
  const [users, setUsers] = useState<Array<{ id: string; username: string | null; email: string | null; role: string; active: boolean }>>([]);
  const [catalog, setCatalog] = useState<Array<{ id: string; projectId: string; ref: string; rowCount: number; kind: string }>>([]);
  const isVerify = useIsVerifyProject();
  const client = createAuthClient(apiBaseUrl);
  const [inviteRole, setInviteRole] = useState<Role>(isVerify ? "reviewer" : "annotator");
  const [inviteEmail, setInviteEmail] = useState("");
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [inviteUrls, setInviteUrls] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const [invites, setInvites] = useState<InvitationRow[]>([]);

  const copyText = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
  };

  const loadInvites = async () => {
    if (!activeProjectId) return;
    const res = await client.listInvitations(activeProjectId);
    if (res.ok) setInvites(res.data.invitations.filter(openInvite));
  };

  useEffect(() => {
    void loadInvites();
    if (role === "admin") {
      void fetch(`${apiBaseUrl}/api/admin/users`, { credentials: "include" })
        .then((res) => (res.ok ? res.json() : { users: [] }))
        .then((body: { users?: typeof users }) => setUsers(body.users ?? []));
    }
    void fetch(`${apiBaseUrl}/api/catalog`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { sources: [] }))
      .then((body: { sources?: typeof catalog }) => setCatalog(body.sources ?? []));
  }, [activeProjectId, apiBaseUrl, role]);

  if (!activeProjectId) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        <h1 style={{ fontSize: "26px" }}>{t("settings:teamTitle")}</h1>
        <p>{t("settings:teamNoProject")}</p>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("settings:teamTitle")}</h1>
      <p style={{ fontSize: "15px", maxWidth: "62ch" }}>{t("settings:teamLead")}</p>
      <PeoplePanel />
      {role === "admin" && (
        <Card>
          <h2 style={{ fontSize: "17px" }}>{t("settings:workspaceUsers")}</h2>
          <ul>
            {users.map((user) => (
              <li key={user.id}>{`${user.username ?? user.email ?? user.id} · ${user.role}${user.active ? "" : " · off"}`}</li>
            ))}
          </ul>
        </Card>
      )}
      {catalog.length > 0 && (
        <Card>
          <h2 style={{ fontSize: "17px" }}>{t("settings:datasetCatalog")}</h2>
          <ul>
            {catalog.map((source) => (
              <li key={source.id}>{`${source.ref} · ${source.rowCount} · ${source.kind}`}</li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "4px" }}>{t("settings:addPerson")}</h2>
        <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("settings:addPersonHint")}</p>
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
            <input type="email" className="sorot-input" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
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
                if (res.data.id) setInviteUrls((now) => ({ ...now, [res.data.id!]: res.data.inviteUrl! }));
                await loadInvites();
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
              <div style={{ marginTop: "8px" }}>
                <Button onClick={() => void copyText("created", createdInviteUrl)}>{t(copiedId === "created" ? "settings:copiedInvite" : "settings:copyInvite")}</Button>
              </div>
            </div>
          )}
          {serverMsg && <Badge bg="var(--sorot-unsure)">{serverMsg}</Badge>}
        </div>
      </Card>
      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "8px" }}>{t("settings:openInvites")}</h2>
        {invites.length === 0 && <p>{t("settings:openInvitesEmpty")}</p>}
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {invites.map((invite) => (
            <li
              key={invite.id}
              style={{
                padding: "10px 0",
                borderTop: "1px solid var(--sorot-border)",
                display: "flex",
                justifyContent: "space-between",
                gap: "10px",
                flexWrap: "wrap",
                alignItems: "center"
              }}
            >
              <div>
                <strong>{invite.email || t("settings:inviteAnyone")}</strong>
                <p style={{ fontSize: "13px" }}>
                  {t(`common:roles.${invite.role}`)} · {t("settings:inviteUntil", { time: new Date(invite.expiresAt).toLocaleString() })}
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <Button
                  onClick={async () => {
                    setServerMsg(null);
                    let url = inviteUrls[invite.id];
                    if (!url) {
                      const refreshed = await client.refreshInvitation(activeProjectId, invite.id);
                      if (!refreshed.ok || !refreshed.data.inviteUrl || !refreshed.data.id) {
                        setServerMsg(refreshed.data.error ?? "error");
                        return;
                      }
                      url = refreshed.data.inviteUrl;
                      setInviteUrls((now) => ({ ...now, [refreshed.data.id!]: url! }));
                      setCreatedInviteUrl(url);
                      setServerMsg(t("settings:inviteRefreshed"));
                      await loadInvites();
                      await copyText(refreshed.data.id, url);
                      return;
                    }
                    await copyText(invite.id, url);
                  }}
                >
                  {t(copiedId === invite.id ? "settings:copiedInvite" : "settings:copyInvite")}
                </Button>
                <Button
                  onClick={async () => {
                    setServerMsg(null);
                    const refreshed = await client.refreshInvitation(activeProjectId, invite.id);
                    if (!refreshed.ok || !refreshed.data.inviteUrl || !refreshed.data.id) {
                      setServerMsg(refreshed.data.error ?? "error");
                      return;
                    }
                    setInviteUrls((now) => ({ ...now, [refreshed.data.id!]: refreshed.data.inviteUrl! }));
                    setCreatedInviteUrl(refreshed.data.inviteUrl);
                    setServerMsg(t("settings:inviteRefreshed"));
                    await loadInvites();
                  }}
                >
                  {t("settings:refreshInvite")}
                </Button>
                <Button
                  onClick={async () => {
                    setServerMsg(null);
                    const revoked = await client.revokeInvitation(activeProjectId, invite.id);
                    if (!revoked.ok) {
                      setServerMsg(revoked.data.error ?? "error");
                      return;
                    }
                    await loadInvites();
                  }}
                >
                  {t("settings:revokeInvite")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
