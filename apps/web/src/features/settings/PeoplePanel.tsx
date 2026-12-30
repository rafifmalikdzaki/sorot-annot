import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { createAuthClient, type Person } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";

/** Who is on the project, with a one-time reset link for anyone who forgot their password. */
export function PeoplePanel({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const apiBaseUrl = useAppStore((s) => s.apiBaseUrl);
  const [people, setPeople] = useState<Person[]>([]);
  const [link, setLink] = useState<{ userId: string; url: string | null } | null>(null);

  useEffect(() => {
    void createAuthClient(apiBaseUrl)
      .listPeople(projectId)
      .then((res) => {
        if (res.ok) setPeople(res.data.people);
      });
  }, [apiBaseUrl, projectId]);

  const reset = async (userId: string) => {
    const res = await createAuthClient(apiBaseUrl).createResetLink(projectId, userId);
    setLink({ userId, url: res.data.url ?? null });
  };

  return (
    <Card>
      <h2 style={{ fontSize: "17px", marginBottom: "4px" }}>{t("settings:people")}</h2>
      <p style={{ fontSize: "13px", marginBottom: "8px" }}>{t("settings:resetHint")}</p>
      {people.length === 0 && <p>{t("settings:peopleEmpty")}</p>}
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {people.map((p) => (
          <li key={p.id} style={{ padding: "10px 0", borderTop: "1px solid var(--sorot-border)", overflowWrap: "anywhere" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
              <div>
                <strong>{p.name}</strong>
                <p style={{ fontSize: "13px" }}>
                  {t(`common:roles.${p.role}`)}
                  {p.email && p.email !== p.name && `, ${p.email}`}
                </p>
              </div>
              {p.mayReset && <Button onClick={() => void reset(p.id)}>{t("settings:resetPassword")}</Button>}
            </div>
            {link?.userId === p.id && (
              <div role="status" style={{ marginTop: "8px", fontSize: "13px" }}>
                {link.url ? (
                  <>
                    <p>{t("settings:resetReady", { name: p.name })}</p>
                    <code data-testid="reset-url">{link.url}</code>
                  </>
                ) : (
                  t("settings:resetFailed")
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
