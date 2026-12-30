import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Card } from "../../ui/primitives";

export type LoginFlowState =
  | "initial"
  | "check_email"
  | "link_opened"
  | "link_expired"
  | "second_factor"
  | "success";

export function LoginScreen({ onSuccess }: { onSuccess?: () => void }) {
  const { t } = useTranslation();
  const [flow, setFlow] = useState<LoginFlowState>("initial");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [totp, setTotp] = useState("");

  const normalizedOtp = otp.replace(/\s+/g, "");

  return (
    <Card style={{ maxWidth: "460px" }}>
      <h2 style={{ fontSize: "20px", marginBottom: "10px" }}>{t("auth:loginTitle")}</h2>

      {flow === "initial" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:emailLabel")}
            <input
              type="email"
              autoComplete="username"
              className="sorot-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <Button variant="primary" onClick={() => setFlow("check_email")}>
            {t("auth:requestLink")}
          </Button>
          <hr style={{ border: "none", borderTop: "1px solid var(--sorot-border)" }} />
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("auth:usernameLabel")}
            <input
              type="text"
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
          <Button onClick={() => setFlow("second_factor")}>{t("auth:signInPassword")}</Button>
        </div>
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
              disabled={normalizedOtp.length !== 8}
              onClick={() => setFlow("success")}
            >
              {t("auth:confirmLinkBtn")}
            </Button>
            <Button onClick={() => setFlow("link_opened")}>{t("common:preview")}</Button>
            <Button onClick={() => setFlow("link_expired")}>{t("common:retry")}</Button>
          </div>
        </div>
      )}

      {flow === "link_opened" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <strong>{t("auth:confirmLinkTitle")}</strong>
          <p style={{ fontSize: "13px" }}>{email}</p>
          <Button variant="primary" onClick={() => setFlow("second_factor")}>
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
          <Button
            variant="primary"
            onClick={() => {
              setFlow("success");
              onSuccess?.();
            }}
          >
            {t("common:confirm")}
          </Button>
        </div>
      )}

      {flow === "success" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <Badge bg="var(--sorot-label-1)">{t("auth:loginSuccessTitle")}</Badge>
          <Button onClick={() => setFlow("initial")}>{t("auth:signOut")}</Button>
        </div>
      )}
    </Card>
  );
}
