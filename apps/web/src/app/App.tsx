import { Suspense, lazy, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Shell } from "./Shell";
import { useAppStore, useIsVerifyProject } from "./store";
import { WelcomeScreen } from "../features/auth/WelcomeScreen";
import { ProjectsScreen } from "../features/home/ProjectsScreen";
import { ResetInbox } from "../features/settings/PeoplePanel";
import { VerifyHome } from "../features/verify/VerifyOverview";
import { VerifyWorkbench } from "../features/verify/VerifyWorkbench";

// Loaded when first opened: most people only ever check rows, and these bring the import and export tools along.
const VerifyResults = lazy(() => import("../features/verify/VerifyResults").then((m) => ({ default: m.VerifyResults })));
const VerifyReview = lazy(() => import("../features/verify/VerifyReview").then((m) => ({ default: m.VerifyReview })));
const VerifyData = lazy(() => import("../features/verify/VerifyData").then((m) => ({ default: m.VerifyData })));
const NewProjectScreen = lazy(() => import("../features/home/NewProjectScreen").then((m) => ({ default: m.NewProjectScreen })));
const HomeScreen = lazy(() => import("../features/home/HomeScreen").then((m) => ({ default: m.HomeScreen })));
const DataScreen = lazy(() => import("../features/data/DataScreen").then((m) => ({ default: m.DataScreen })));
const SettingsScreen = lazy(() => import("../features/settings/SettingsScreen").then((m) => ({ default: m.SettingsScreen })));
const SetupScreen = lazy(() => import("../features/settings/SetupScreen").then((m) => ({ default: m.SetupScreen })));
const TeamScreen = lazy(() => import("../features/settings/TeamScreen").then((m) => ({ default: m.TeamScreen })));
const TextWorkbench = lazy(() => import("../features/work/TextWorkbench").then((m) => ({ default: m.TextWorkbench })));
const AccountScreen = lazy(() => import("../features/account/AccountScreen").then((m) => ({ default: m.AccountScreen })));
const ReviewScreen = lazy(() => import("../features/review/ReviewScreen").then((m) => ({ default: m.ReviewScreen })));
const ResultsScreen = lazy(() => import("../features/results/ResultsScreen").then((m) => ({ default: m.ResultsScreen })));
const LearnScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.LearnScreen })));
const PracticeScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.PracticeScreen })));
const TourScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.TourScreen })));

export function App() {
  const { t } = useTranslation();
  const { ready, hydrate, route, activeProjectId, store, authState, serverDown, opening } = useAppStore();
  const isVerify = useIsVerifyProject();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!ready || !authState?.authenticated) return;
    void import("../features/verify/VerifyData");
    void import("../features/verify/VerifyReview");
    void import("../features/verify/VerifyResults");
    void import("../features/settings/SettingsScreen");
    void import("../features/settings/SetupScreen");
    void import("../features/settings/TeamScreen");
    void import("../features/account/AccountScreen");
    void import("../features/learn/LearnScreens");
  }, [ready, authState?.authenticated]);

  if (!ready) {
    return (
      <div className="sorot-boot" role="status">
        <span className="sorot-brand-mark">{t("common:appName")}</span>
        <p>{t("common:loading")}</p>
      </div>
    );
  }

  const inviteOpen = typeof window !== "undefined" && window.location.pathname.startsWith("/undang");
  if (serverDown || inviteOpen || (store.capabilities.auth && (!authState?.authenticated || authState.session?.requiresTotp))) {
    return <WelcomeScreen />;
  }

  const waiting = (
    <div className="sorot-wait" role="status">
      <p>{t("common:loading")}</p>
    </div>
  );
  if (opening) return <Shell>{waiting}</Shell>;

  return (
    <Shell>
      <Suspense fallback={waiting}>
      {route === "projects" && <ProjectsScreen />}
      {route === "new-project" && <NewProjectScreen />}
      {route === "home" && <ResetInbox />}
      {route === "home" && (isVerify ? <VerifyHome key={activeProjectId} /> : <HomeScreen />)}
      {route === "data" && (isVerify ? <VerifyData key={activeProjectId} /> : <DataScreen />)}
      {route === "work" && (isVerify ? <VerifyWorkbench key={activeProjectId} /> : <TextWorkbench />)}
      {route === "team" && <TeamScreen />}
      {route === "setup" && <SetupScreen />}
      {route === "settings" && <SettingsScreen />}
      {route === "learn" && <LearnScreen />}
      {route === "tour" && <TourScreen />}
      {route === "practice" && <PracticeScreen />}
      {route === "account" && <AccountScreen />}
      {route === "review" && (isVerify ? <VerifyReview key={activeProjectId} /> : <ReviewScreen />)}
      {route === "results" && (isVerify ? <VerifyResults key={activeProjectId} /> : <ResultsScreen />)}
      </Suspense>
    </Shell>
  );
}
