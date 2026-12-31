import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  createAuthClient,
  type ActivityEventRow,
  type SessionSummary
} from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";

export type LoginFlowState =
  | "initial"
  | "check_email"
  | "link_opened"
  | "link_expired"
  | "second_factor"
  | "setup_admin"
  | "accept_invite"
  | "forgot"
  | "reset_requested"
  | "reset";

/** Authenticator apps take keys in base32, not hex. */
function toBase32(hex: string): string {
  const bits = [...hex].map((c) => parseInt(c, 16).toString(2).padStart(4, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(b.padEnd(5, "0"), 2)]).join("");
}

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(document.documentElement.lang || "id", { dateStyle: "medium", timeStyle: "short" });

/** "Firefox, Linux" reads better in the device list than a raw browser signature. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  const pick = (names: Array<[RegExp, string]>) => names.find(([re]) => re.test(ua))?.[1];
  const browser = pick([[/Edg\//, "Edge"], [/Firefox\//, "Firefox"], [/Chrome\//, "Chrome"], [/Safari\//, "Safari"]]);
  const system = pick([[/Android/, "Android"], [/iPhone|iPad/, "iOS"], [/Windows/, "Windows"], [/Mac OS/, "macOS"], [/Linux/, "Linux"]]);
  return [browser, system].filter(Boolean).join(", ") || "Browser";
}

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

interface HashToken {
  kind: "magic" | "setup_admin" | "invite" | "reset" | null;
  token: string;
  /** Suggested name an invite link may carry; the person can change it. */
  name: string;
}

const INVITE_TOKEN_KEY = "sorot-invite-token";

function extractHashToken(): HashToken {
  if (typeof window === "undefined") return { kind: null, token: "", name: "" };
  const hash = window.location.hash;
  const m = /#token=([^&]+)/.exec(hash);
  const path = window.location.pathname;
  if (!m || !m[1]) {
    const saved = path.startsWith("/undang") ? sessionStorage.getItem(INVITE_TOKEN_KEY) ?? "" : "";
    return saved ? { kind: "invite", token: saved, name: "" } : { kind: null, token: "", name: "" };
  }
  const token = decodeURIComponent(m[1]);
  const name = new URLSearchParams(hash.slice(1)).get("name") ?? "";
  // Strip sensitive token from address bar immediately
  window.history.replaceState(null, "", path);
  if (path.startsWith("/setup-admin")) return { kind: "setup_admin", token, name };
  if (path.startsWith("/undang")) {
    sessionStorage.setItem(INVITE_TOKEN_KEY, token);
    return { kind: "invite", token, name };
  }
  if (path.startsWith("/reset")) return { kind: "reset", token, name };
  return { kind: "magic", token, name };
}

export function LoginScreen() {
  const { t } = useTranslation();
  const { apiBaseUrl, authState, refreshAuth, emailSignIn, setRoute } = useAppStore();
  const client = createAuthClient(apiBaseUrl);

  const [initialHash] = useState(() => extractHashToken());
  const [flow, setFlow] = useState<LoginFlowState>(() => {
    if (initialHash.kind === "setup_admin") return "setup_admin";
    if (initialHash.kind === "invite") return "accept_invite";
    if (initialHash.kind === "reset") return "reset";
    if (initialHash.kind === "magic") return "link_opened";
    if (authState?.authenticated && authState.session?.requiresTotp) return "second_factor";
    return "initial";
  });

  const [hashToken] = useState(initialHash.token);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(initialHash.name);
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [totp, setTotp] = useState("");
  const [recovery, setRecovery] = useState("");
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [repeat, setRepeat] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const totpOn = authState?.user?.totpEnabled === true;
  const [busy, setBusy] = useState(false);

  const normalizedOtp = otp.replace(/\s+/g, "");

  const handleRequestLink = async () => {
    setBusy(true);
    setErrorCode(null);
    await client.requestLink({ email: username, deviceLabel: deviceLabel() });
    setBusy(false);
    setFlow("check_email");
  };

  const handleRequestReset = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = await client.requestReset({ email: username });
    setBusy(false);
    if (res.ok) setFlow("reset_requested");
    else setErrorCode(res.data.error ?? "unknown");
  };

  const handleRedeemOtp = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = await client.redeem({
      email: username,
      otp: normalizedOtp,
      deviceLabel: deviceLabel()
    });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalid_or_used");
      if (res.data.error === "expired") setFlow("link_expired");
      return;
    }
    if (res.data.requiresTotp) {
      await refreshAuth();
      setFlow("second_factor");
      return;
    }
    await refreshAuth();
    if (forgot) setRoute("account");
  };

  const handleRedeemMagicLink = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = await client.redeem({
      token: hashToken,
      deviceLabel: deviceLabel()
    });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "expired");
      setFlow("link_expired");
      return;
    }
    if (res.data.requiresTotp) {
      await refreshAuth();
      setFlow("second_factor");
      return;
    }
    await refreshAuth();
  };

  const handleReset = async () => {
    if (password !== repeat) {
      setErrorCode("passwordMismatch");
      return;
    }
    setBusy(true);
    setErrorCode(null);
    const res = await client.resetPassword({ token: hashToken, password });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalid_or_used");
      return;
    }
    setPassword("");
    setRepeat("");
    setNotice(t("auth:passwordChanged"));
    setFlow("initial");
  };

  const handlePasswordLogin = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = await client.login({
      username,
      password,
      deviceLabel: deviceLabel()
    });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalidCredentials");
      return;
    }
    if (res.data.requiresTotp) {
      await refreshAuth();
      setFlow("second_factor");
      return;
    }
    await refreshAuth();
  };

  const handleSetupAdmin = async () => {
    if (password !== repeat) {
      setErrorCode("passwordMismatch");
      return;
    }
    setBusy(true);
    setErrorCode(null);
    const res = await client.setupAdmin({
      token: hashToken,
      username,
      password,
      deviceLabel: deviceLabel()
    });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalid_or_used");
      return;
    }
    await refreshAuth();
    if (res.data.requiresTotp) setFlow("second_factor");
  };

  const handleAcceptInvite = async () => {
    if (!authState?.authenticated && password !== repeat) {
      setErrorCode("passwordMismatch");
      return;
    }
    setBusy(true);
    setErrorCode(null);
    const res = await client.acceptInvitation({
      token: hashToken,
      username,
      password,
      displayName: displayName.trim(),
      deviceLabel: deviceLabel()
    });
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalid_or_used");
      return;
    }
    sessionStorage.removeItem("sorot-invite-token");
    window.history.replaceState(null, "", "/");
    await refreshAuth();
  };

  const handleSetupTotp = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = await client.setupTotp();
    setBusy(false);
    if (res.ok) {
      setTotpSecret(res.data.secretHex);
      setRecoveryCodes(res.data.recoveryCodes);
    }
  };

  const handleVerifyTotp = async () => {
    setBusy(true);
    setErrorCode(null);
    const res = recovery.trim()
      ? await client.redeemRecovery(recovery.trim())
      : await client.verifyTotp(totp.trim());
    setBusy(false);
    if (!res.ok) {
      setErrorCode(res.data.error ?? "invalid_totp");
      return;
    }
    await refreshAuth();
  };

  return (
    <Card style={{ maxWidth: "480px", width: "100%" }}>
      {flow === "initial" && <h2 style={{ fontSize: "20px", marginBottom: "10px" }}>{t("auth:loginTitle")}</h2>}

      {notice && flow === "initial" && <p role="status" style={{ marginBottom: "10px", fontWeight: 600 }}>{notice}</p>}
      {errorCode && (
        <div role="alert" style={{ marginBottom: "10px" }}>
          <Badge bg="var(--sorot-unsure)">{t(`auth:errors.${errorCode}`, { defaultValue: t("auth:authError", { code: errorCode }) })}</Badge>
        </div>
      )}

      {flow === "setup_admin" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t("auth:setupAdminTitle")}</strong>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:emailLabel")}
            <input
              type="email"
              autoComplete="username"
              className="sorot-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <NewPasswordFields label={t("auth:passwordLabel")} value={password} onChange={setPassword} repeat={repeat} onRepeat={setRepeat} />
          <Button variant="primary" disabled={busy || !isEmail(username) || !password || !repeat} onClick={() => void handleSetupAdmin()}>
            {t("common:confirm")}
          </Button>
          <button
            type="button"
            className="sorot-link"
            onClick={() => {
              setErrorCode(null);
              setFlow("initial");
            }}
          >
            {t("auth:haveAccount")}
          </button>
        </div>
      )}

      {flow === "accept_invite" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t(authState?.authenticated ? "auth:joinProjectTitle" : "auth:acceptInviteTitle")}</strong>
          {authState?.authenticated ? (
            <p>{t("auth:joinProjectBody")}</p>
          ) : (
            <>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:displayNameLabel")}
            <input
              type="text"
              autoComplete="name"
              className="sorot-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </label>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:emailLabel")}
            <input
              type="email"
              autoComplete="username"
              className="sorot-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <NewPasswordFields label={t("auth:passwordLabel")} value={password} onChange={setPassword} repeat={repeat} onRepeat={setRepeat} />
            </>
          )}
          <Button variant="primary" disabled={busy || (!authState?.authenticated && (!displayName.trim() || !isEmail(username) || !password || !repeat))} onClick={() => void handleAcceptInvite()}>
            {t(authState?.authenticated ? "auth:joinProject" : "common:confirm")}
          </Button>
          <button
            type="button"
            className="sorot-link"
            onClick={() => {
              setErrorCode(null);
              setFlow("initial");
            }}
          >
            {t("auth:haveAccount")}
          </button>
        </div>
      )}

      {flow === "initial" && (
        <form
          style={{ display: "flex", flexDirection: "column", gap: "10px" }}
          onSubmit={(e) => {
            e.preventDefault();
            void handlePasswordLogin();
          }}
        >
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:emailLabel")}
            <input
              type="text"
              inputMode="email"
              autoComplete="username"
              className="sorot-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:passwordLabel")}
            <input
              type="password"
              autoComplete="current-password"
              className="sorot-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <Button type="submit" variant="primary" disabled={busy || !username || !password}>
            {t("auth:signInPassword")}
          </Button>
          {emailSignIn && (
            <Button type="button" disabled={busy || !isEmail(username)} onClick={() => void handleRequestLink()}>
              {t("auth:requestLink")}
            </Button>
          )}
          <button
            type="button"
            className="sorot-link"
            onClick={() => {
              setErrorCode(null);
              setForgot(true);
              setFlow("forgot");
            }}
          >
            {t("auth:forgotPassword")}
          </button>
          <p style={{ fontSize: "13px" }}>{t("auth:needInvite")}</p>
        </form>
      )}

      {flow === "forgot" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <h2 style={{ fontSize: "20px" }}>{t("auth:forgotPassword")}</h2>
          <p>{t(emailSignIn ? "auth:forgotByEmail" : "auth:forgotAsk")}</p>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:emailLabel")}
            <input
              type="email"
              autoComplete="username"
              className="sorot-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          {emailSignIn && (
            <Button variant="primary" disabled={busy || !isEmail(username)} onClick={() => void handleRequestLink()}>
              {t("auth:requestLink")}
            </Button>
          )}
          <Button
            variant={emailSignIn ? "default" : "primary"}
            disabled={busy || !isEmail(username)}
            onClick={() => void handleRequestReset()}
          >
            {t("auth:requestReset")}
          </Button>
          <Button
            onClick={() => {
              setForgot(false);
              setFlow("initial");
            }}
          >
            {t("common:back")}
          </Button>
        </div>
      )}

      {flow === "reset_requested" && (
        <div role="status" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <h2 style={{ fontSize: "20px" }}>{t("auth:resetRequested")}</h2>
          <p>{t("auth:resetRequestedBody")}</p>
          <Button
            onClick={() => {
              setForgot(false);
              setFlow("initial");
            }}
          >
            {t("common:back")}
          </Button>
        </div>
      )}

      {flow === "reset" && (
        <form
          style={{ display: "flex", flexDirection: "column", gap: "10px" }}
          onSubmit={(e) => {
            e.preventDefault();
            void handleReset();
          }}
        >
          <h2 style={{ fontSize: "20px" }}>{t("auth:newPasswordTitle")}</h2>
          <NewPasswordFields label={t("auth:newPassword")} value={password} onChange={setPassword} repeat={repeat} onRepeat={setRepeat} />
          <Button type="submit" variant="primary" disabled={busy || !password || !repeat}>
            {t("auth:savePassword")}
          </Button>
        </form>
      )}

      {flow === "check_email" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t("auth:checkEmailTitle")}</strong>
          <p style={{ fontSize: "13px" }}>{t("auth:checkEmailBody")}</p>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:otpLabel")}
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="sorot-input"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
            />
          </label>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button
              variant="primary"
              disabled={busy || normalizedOtp.length !== 8}
              onClick={() => void handleRedeemOtp()}
            >
              {t("auth:confirmLinkBtn")}
            </Button>
            <Button onClick={() => setFlow("initial")}>{t("common:back")}</Button>
          </div>
        </div>
      )}

      {flow === "link_opened" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t("auth:confirmLinkTitle")}</strong>
          <Button variant="primary" disabled={busy} onClick={() => void handleRedeemMagicLink()}>
            {t("auth:confirmLinkBtn")}
          </Button>
        </div>
      )}

      {flow === "link_expired" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Badge bg="var(--sorot-unsure)">{t("auth:linkExpiredTitle")}</Badge>
          <Button onClick={() => setFlow("initial")}>{t("common:retry")}</Button>
        </div>
      )}

      {flow === "second_factor" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t("auth:secondFactorTitle")}</strong>
          <Button
            onClick={() => {
              void (async () => {
                const optionsRes = await fetch(`${apiBaseUrl}/api/auth/passkey/login-options`, { method: "POST", credentials: "include" });
                if (!optionsRes.ok) return;
                const options = (await optionsRes.json()) as { challengeId: string; publicKey: { challenge: string; rpId?: string; timeout?: number; userVerification?: UserVerificationRequirement; allowCredentials?: Array<{ type: string; id: string }> } };
                const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
                const cred = (await navigator.credentials.get({
                  publicKey: {
                    challenge: decode(options.publicKey.challenge),
                    ...(options.publicKey.rpId ? { rpId: options.publicKey.rpId } : {}),
                    ...(options.publicKey.timeout ? { timeout: options.publicKey.timeout } : {}),
                    ...(options.publicKey.userVerification ? { userVerification: options.publicKey.userVerification } : {}),
                    allowCredentials: (options.publicKey.allowCredentials ?? []).map((item) => ({
                      type: "public-key" as const,
                      id: decode(item.id)
                    }))
                  }
                })) as PublicKeyCredential | null;
                if (!cred) return;
                const assertion = cred.response as AuthenticatorAssertionResponse;
                const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
                const done = await fetch(`${apiBaseUrl}/api/auth/passkey/login`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    challengeId: options.challengeId,
                    credentialId: cred.id,
                    clientDataJSON: b64(assertion.clientDataJSON),
                    authenticatorData: b64(assertion.authenticatorData),
                    signature: b64(assertion.signature)
                  })
                });
                if (done.ok) await refreshAuth();
              })();
            }}
          >
            {t("auth:passkeyUse")}
          </Button>
          {!totpSecret && !totpOn && (
            <>
              <p style={{ fontSize: "14px" }}>{t("auth:totpIntro")}</p>
              <Button variant="primary" disabled={busy} onClick={() => void handleSetupTotp()}>
                {t("auth:setupTotpBtn")}
              </Button>
            </>
          )}
          {totpSecret && (
            <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "10px", borderRadius: "8px" }}>
              <div>{t("auth:totpSecretLabel")}</div>
              <code data-testid="totp-secret" style={{ wordBreak: "break-all", fontWeight: 700 }}>
                {toBase32(totpSecret)}
              </code>
              <br />
              <a href={`otpauth://totp/Sorot?secret=${toBase32(totpSecret)}&issuer=Sorot`}>{t("auth:totpOpenApp")}</a>
              {recoveryCodes.length > 0 && (
                <div style={{ marginTop: "8px" }}>
                  <strong>{t("auth:recoveryCodesTitle")}</strong>
                  <pre style={{ margin: "4px 0 0", fontSize: "11px" }}>{recoveryCodes.join("\n")}</pre>
                </div>
              )}
            </div>
          )}
          {(totpSecret || totpOn) && (
            <>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:totpLabel")}
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="sorot-input"
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
            />
          </label>
          {totpOn && (
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:useRecoveryLabel")}
            <input
              type="text"
              className="sorot-input"
              value={recovery}
              onChange={(e) => setRecovery(e.target.value)}
            />
          </label>
          )}
          <Button variant="primary" disabled={busy || (!totp && !recovery)} onClick={() => void handleVerifyTotp()}>
            {t("common:confirm")}
          </Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

/** Choosing a password: typed twice, so a slip does not lock anyone out. */
function NewPasswordFields(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  repeat: string;
  onRepeat: (value: string) => void;
}) {
  const { t } = useTranslation();
  const hint = useId();
  const differs = !props.value.startsWith(props.repeat);
  return (
    <>
      <div style={{ fontSize: "13px" }}>
        <label style={{ fontWeight: 600 }}>
          {props.label}
          <input
            type="password"
            autoComplete="new-password"
            className="sorot-input"
            aria-describedby={hint}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
          />
        </label>
        <span id={hint}>{t("auth:passwordHint")}</span>
      </div>
      <div style={{ fontSize: "13px" }}>
        <label style={{ fontWeight: 600 }}>
          {t("auth:repeatPassword")}
          <input
            type="password"
            autoComplete="new-password"
            className="sorot-input"
            aria-invalid={differs}
            value={props.repeat}
            onChange={(e) => props.onRepeat(e.target.value)}
          />
        </label>
        {differs && (
          <span role="status" style={{ fontWeight: 600 }}>
            {t("auth:errors.passwordMismatch")}
          </span>
        )}
      </div>
    </>
  );
}

export function ChangePasswordPanel() {
  const { t } = useTranslation();
  const { apiBaseUrl, authState } = useAppStore();
  const skipCurrent = authState?.session?.maySkipCurrentPassword === true;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const save = async () => {
    if (next !== repeat) {
      setMessage(t("auth:errors.passwordMismatch"));
      return;
    }
    const res = await createAuthClient(apiBaseUrl).changePassword({ current, next });
    if (res.ok) {
      setCurrent("");
      setNext("");
      setRepeat("");
    }
    setMessage(
      res.ok ? t("auth:passwordSaved") : t(`auth:errors.${res.data.error}`, { defaultValue: t("auth:authError", { code: res.data.error }) })
    );
  };

  return (
    <Card>
      <form
        style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "440px" }}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2 style={{ fontSize: "17px" }}>{t(skipCurrent ? "auth:newPasswordTitle" : "auth:changePassword")}</h2>
        {!skipCurrent && (
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:currentPassword")}
            <input type="password" autoComplete="current-password" className="sorot-input" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
        )}
        <NewPasswordFields label={t("auth:newPassword")} value={next} onChange={setNext} repeat={repeat} onRepeat={setRepeat} />
        <Button type="submit" variant="primary" disabled={!next || !repeat || (!skipCurrent && !current)}>
          {t("auth:savePassword")}
        </Button>
        {message && <p role="status">{message}</p>}
      </form>
    </Card>
  );
}

export function ActiveDevicesPanel() {
  const { t } = useTranslation();
  const { apiBaseUrl } = useAppStore();
  const client = createAuthClient(apiBaseUrl);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);

  const load = async () => {
    const res = await client.listSessions();
    if (res.ok) {
      setSessions(res.data.sessions);
      setCurrentId(res.data.currentSessionId);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
        <h2 style={{ fontSize: "17px" }}>{t("auth:activeDevices")}</h2>
        <Button
          onClick={async () => {
            await client.revokeOtherSessions();
            await load();
          }}
        >
          {t("auth:revokeOthers")}
        </Button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {sessions.map((s) => (
          <div
            key={s.id}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: "13px",
              padding: "6px 8px",
              borderRadius: "8px",
              background: "var(--sorot-paper)"
            }}
          >
            <div>
              <strong>{s.deviceLabel}</strong>, {formatTime(s.lastSeenAt)}
            </div>
            {s.id !== currentId && (
              <Button
                onClick={async () => {
                  await client.revokeSession(s.id);
                  await load();
                }}
              >
                {t("auth:revokeOne")}
              </Button>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function ActivityLogPanel() {
  const { t } = useTranslation();
  const { apiBaseUrl } = useAppStore();
  const client = createAuthClient(apiBaseUrl);
  const [events, setEvents] = useState<ActivityEventRow[]>([]);
  const [alerts, setAlerts] = useState<Array<{ kind: string; detail: string }>>([]);

  useEffect(() => {
    void client.getActivity().then((res) => {
      if (res.ok) {
        setEvents(res.data.events);
        setAlerts(res.data.alerts);
      }
    });
  }, []);

  const handleExportCsv = () => {
    const header = "id,at,actor_label,actor_role,category,action,result,reason\n";
    const rows = events
      .map((e) =>
        [e.id, e.at, e.actor_label, e.actor_role ?? "", e.category, e.action, e.result, e.reason ?? ""]
          // A leading quote stops spreadsheets from running text as a formula.
          .map((v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`)
          .join(",")
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sorot-activity.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
        <h2 style={{ fontSize: "17px" }}>{t("auth:activityLog")}</h2>
        {events.length > 0 && <Button onClick={handleExportCsv}>{t("auth:exportLogCsv")}</Button>}
      </div>
      <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("auth:whatIsLogged")}</p>
      {alerts.length > 0 && (
        <div style={{ marginBottom: "10px", display: "flex", flexDirection: "column", gap: "4px" }}>
          <strong>{t("auth:alertsTitle")}</strong>
          {alerts.map((al, i) => (
            <Badge key={i} bg="var(--sorot-unsure)">
              {al.kind}: {al.detail}
            </Badge>
          ))}
        </div>
      )}
      {events.length === 0 ? (
        <p style={{ fontSize: "13px" }}>{t("auth:noEvents")}</p>
      ) : (
        <div style={{ maxHeight: "240px", overflowY: "auto", fontSize: "12px" }}>
          {events.slice(0, 30).map((e) => (
            <div key={e.id} style={{ padding: "4px 0", borderBottom: "1px solid var(--sorot-border)" }}>
              <strong>{e.action}</strong> ({e.result}), {e.actor_label}, {formatTime(e.at)}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
