import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createAuthClient } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { ActiveDevicesPanel, ActivityLogPanel, ChangePasswordPanel } from "../auth/LoginAndActivity";

function PasskeyPanel() {
  const { t } = useTranslation();
  const { apiBaseUrl } = useAppStore();
  const [note, setNote] = useState<string | null>(null);
  const add = async () => {
    const optionsRes = await fetch(`${apiBaseUrl}/api/auth/passkey/register-options`, { method: "POST", credentials: "include" });
    if (!optionsRes.ok) return;
    const options = (await optionsRes.json()) as { challengeId: string; publicKey: PublicKeyCredentialCreationOptions & { challenge: string; user: { id: string } } };
    const cred = (await navigator.credentials.create({
      publicKey: {
        ...options.publicKey,
        challenge: Uint8Array.from(atob(options.publicKey.challenge.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)),
        user: { ...options.publicKey.user, id: Uint8Array.from(atob(options.publicKey.user.id.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) }
      }
    })) as PublicKeyCredential | null;
    if (!cred) return;
    const attestation = cred.response as AuthenticatorAttestationResponse;
    const publicKey = attestation.getPublicKey?.();
    if (!publicKey) return;
    const saved = await fetch(`${apiBaseUrl}/api/auth/passkey/register`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: options.challengeId,
        credentialId: cred.id,
        publicKey: btoa(String.fromCharCode(...new Uint8Array(publicKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""),
        clientDataJSON: btoa(String.fromCharCode(...new Uint8Array(attestation.clientDataJSON))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
      })
    });
    setNote(saved.ok ? t("auth:passkeySaved") : t("auth:authError", { code: "passkey" }));
  };
  return (
    <Card>
      <h2 style={{ fontSize: "17px" }}>{t("auth:passkeyTitle")}</h2>
      <p>{t("auth:passkeyHint")}</p>
      <Button onClick={() => void add()}>{t("auth:passkeyAdd")}</Button>
      {note && <p>{note}</p>}
    </Card>
  );
}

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
      {online && <PasskeyPanel />}
      {online && <ChangePasswordPanel />}
      {online && <ActiveDevicesPanel />}
      {online && (role === "admin" || role === "organizer") && <ActivityLogPanel />}
    </div>
  );
}
