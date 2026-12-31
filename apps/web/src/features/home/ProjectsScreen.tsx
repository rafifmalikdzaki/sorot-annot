import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Project } from "@sorot/core";
import { formatNumber } from "@sorot/i18n";
import type { ProjectSummary } from "@sorot/store-server";
import { isManager } from "../../app/routes";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { loadSummaries } from "./summaries";

const REFRESH_MS = 60_000;

/** Kept between visits, so coming back shows the last numbers at once while they refresh. Memory only. */
let last: { actorId: string; numbers: Map<string, ProjectSummary> } | null = null;

function useSummaries() {
  const { projects, actorId, role } = useAppStore();
  const [numbers, setNumbers] = useState(last?.actorId === actorId ? last.numbers : null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const next = await loadSummaries(useAppStore.getState());
        if (!live) return;
        last = { actorId, numbers: next };
        setNumbers(next);
        setFailed(false);
      } catch {
        if (live) setFailed(true);
      }
    };
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [projects, actorId, role]);
  return { numbers, failed };
}

function ProjectCard({ project, numbers }: { project: Project; numbers: ProjectSummary | undefined }) {
  const { t } = useTranslation();
  const { openProject, locale, role } = useAppStore();
  const verifying = project.workflow === "pii_verify";
  const templateName = (project.template as { name?: unknown } | undefined)?.name;
  const kind = verifying ? t("home:projects.kindPii") : typeof templateName === "string" ? templateName : t("home:projects.kindGeneral");
  const total = numbers?.total ?? 0;
  const done = numbers?.done ?? 0;
  const count = (n: number) => formatNumber(n, locale);
  return (
    <li>
      <button type="button" className="sorot-project" data-kind={verifying ? "pii" : "general"} onClick={() => void openProject(project.id)}>
        <span className="sorot-project-top">
          <span className="sorot-project-kind">{kind}</span>
          {project.archivedAt && <Badge>{t("home:projects.archived")}</Badge>}
          {!!numbers?.resetRequests && (
            <Badge bg="var(--sorot-unsure)">{t("home:projects.resets", { count: numbers.resetRequests })}</Badge>
          )}
        </span>
        <span className="sorot-project-name">{project.name}</span>
        {!verifying && project.description && <span className="sorot-project-about sorot-clamp">{project.description}</span>}
        <span className="sorot-project-foot">
          {numbers &&
            (total > 0 ? (
              <>
                <progress className="sorot-progress" max={total} value={done} aria-hidden="true" />
                <span>{t(isManager(role) ? "home:projects.progress" : "home:projects.mine", { done: count(done), total: count(total) })}</span>
              </>
            ) : (
              <span>{t(isManager(role) ? "home:projects.noRows" : "home:projects.nothingYet")}</span>
            ))}
          {numbers?.lastActivity && <span>{t("home:projects.last", { time: formatTime(numbers.lastActivity) })}</span>}
        </span>
      </button>
    </li>
  );
}

/** The front page: every project this person belongs to. */
export function ProjectsScreen() {
  const { t } = useTranslation();
  const { projects, role, setRoute, openFailed } = useAppStore();
  const { numbers, failed } = useSummaries();
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const manager = isManager(role);
  const hasArchived = projects.some((p) => p.archivedAt);

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    const when = (p: Project) => numbers?.get(p.id)?.lastActivity ?? p.createdAt;
    return projects
      .filter((p) => !!p.archivedAt === (archived && hasArchived))
      .filter((p) => !wanted || `${p.name} ${p.description}`.toLowerCase().includes(wanted))
      .sort((a, b) => when(b).localeCompare(when(a)));
  }, [projects, numbers, query, archived, hasArchived]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ fontSize: "32px" }}>{t("home:projects.title")}</h1>
          <p style={{ maxWidth: "60ch" }}>{t(manager ? "home:projects.lead" : "home:projects.leadMine")}</p>
        </div>
        {manager && projects.length > 0 && (
          <Button variant="primary" onClick={() => setRoute("new-project")}>
            {t("home:projects.new")}
          </Button>
        )}
      </div>
      {openFailed && <Card role="alert">{t("home:projects.openFailed")}</Card>}
      {failed && !numbers && <Card role="alert">{t("home:projects.numbersFailed")}</Card>}
      {projects.length === 0 ? (
        <Card>
          <h2 style={{ fontSize: "20px", marginBottom: "6px" }}>{t("home:emptyTitle")}</h2>
          <p style={{ marginBottom: "14px" }}>{t(manager ? "home:emptyBody" : "home:projects.emptyMine")}</p>
          {manager && (
            <Button variant="primary" onClick={() => setRoute("new-project")}>
              {t("home:projects.new")}
            </Button>
          )}
        </Card>
      ) : (
        <>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <input
              type="search"
              className="sorot-input"
              style={{ maxWidth: "340px" }}
              aria-label={t("home:projects.search")}
              placeholder={t("home:projects.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {hasArchived && (
              <Button aria-pressed={archived} variant={archived ? "primary" : "default"} onClick={() => setArchived((v) => !v)}>
                {t("home:projects.showArchived")}
              </Button>
            )}
          </div>
          {shown.length === 0 ? (
            <p>{t(query.trim() ? "home:projects.noMatch" : "home:projects.allArchived")}</p>
          ) : (
            <ul className="sorot-projects">
              {shown.map((p) => (
                <ProjectCard key={p.id} project={p} numbers={numbers?.get(p.id)} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
