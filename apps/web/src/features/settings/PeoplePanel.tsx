import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createAuthClient, type Person } from "@sorot/store-server";
import { formatTime } from "../auth/LoginAndActivity";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";

function PersonRow({ person }: { person: Person }) {
  const { t } = useTranslation();
  const { apiBaseUrl, activeProjectId, loadPeople } = useAppStore();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const url = link?.url;
  const [message, setMessage] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const request = person.resetRequest;

  const createLink = async () => {
    setMessage(null);
    const res = await createAuthClient(apiBaseUrl).createResetLink(activeProjectId!, person.id);
    if (res.data.url && res.data.expiresAt) setLink({ url: res.data.url, expiresAt: res.data.expiresAt });
    else setMessage(t("settings:resetFailed"));
  };
  const dismiss = async () => {
    await createAuthClient(apiBaseUrl).dismissResetRequest(activeProjectId!, person.id);
    await loadPeople();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url!);
      setMessage(t("settings:copied"));
    } catch {
      setMessage(t("settings:copyFailed"));
    }
  };

  return (
    <li style={{ padding: "10px 0", borderTop: "1px solid var(--sorot-border)", overflowWrap: "anywhere" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <strong>{person.name}</strong>
          <p style={{ fontSize: "13px" }}>
            {t(`common:roles.${person.role}`)}
            {person.email && person.email !== person.name && `, ${person.email}`}
          </p>
          {request && (
            <p style={{ fontSize: "13px", fontWeight: 600 }}>
              {t("settings:askedAt", { time: formatTime(request.at) })}
              {request.linkCreated && !url && ` ${t("settings:linkExists")}`}
            </p>
          )}
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {person.mayReset && (
            <>
              <Button variant={request ? "primary" : "default"} onClick={() => void createLink()}>
                {t("settings:resetPassword")}
              </Button>
              {request && <Button onClick={() => void dismiss()}>{t("settings:dismiss")}</Button>}
            </>
          )}
          {person.mayRemove && !confirmRemove && (
            <Button onClick={() => setConfirmRemove(true)}>{t("settings:removePerson")}</Button>
          )}
        </div>
      </div>
      {url && (
        <div style={{ marginTop: "8px", fontSize: "13px" }}>
          <p>{t("settings:resetReady", { name: person.name, time: formatTime(link!.expiresAt) })}</p>
          <code data-testid="reset-url" style={{ display: "block", margin: "6px 0" }}>
            {url}
          </code>
          <Button onClick={() => void copy()}>{t("settings:copyLink")}</Button>
        </div>
      )}
      {confirmRemove && (
        <div style={{ marginTop: "8px", display: "flex", flexDirection: "column", gap: "8px" }}>
          <p style={{ fontSize: "13px", fontWeight: 600 }}>{t("settings:removeConfirm", { name: person.name })}</p>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <Button
              variant="ink"
              onClick={async () => {
                const res = await createAuthClient(apiBaseUrl).removePerson(activeProjectId!, person.id);
                if (!res.ok) {
                  setMessage(t("settings:removeFailed"));
                  return;
                }
                await loadPeople();
              }}
            >
              {t("settings:removePerson")}
            </Button>
            <Button onClick={() => setConfirmRemove(false)}>{t("common:cancel")}</Button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" style={{ marginTop: "6px", fontSize: "13px", fontWeight: 600 }}>
          {message}
        </p>
      )}
    </li>
  );
}

function PeopleList({ people }: { people: Person[] }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {people.map((p) => (
        <PersonRow key={p.id} person={p} />
      ))}
    </ul>
  );
}

/** Who is on the project, with a reset link and a way to remove someone who should leave. */
export function PeoplePanel() {
  const { t } = useTranslation();
  const people = useAppStore((s) => s.people);
  return (
    <Card>
      <h2 style={{ fontSize: "17px", marginBottom: "4px" }}>{t("settings:people")}</h2>
      <p style={{ fontSize: "13px", marginBottom: "8px" }}>{t("settings:peopleHint")}</p>
      {people.length === 0 && <p>{t("settings:peopleEmpty")}</p>}
      <PeopleList people={people} />
    </Card>
  );
}

/** Password reset requests waiting for this organizer or admin. Shown only when there are some. */
export function ResetInbox() {
  const { t } = useTranslation();
  const waiting = useAppStore((s) => s.people).filter((p) => p.resetRequest);
  if (waiting.length === 0) return null;
  return (
    <div style={{ marginBottom: "16px" }}>
      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("settings:resetRequests")}</h2>
        <PeopleList people={waiting} />
      </Card>
    </div>
  );
}
