import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Shell } from "./Shell";
import { useAppStore, useIsVerifyProject } from "./store";
import { HomeScreen } from "../features/home/HomeScreen";
import { DataScreen } from "../features/data/DataScreen";
import { SettingsScreen } from "../features/settings/SettingsScreen";
import { TextWorkbench } from "../features/work/TextWorkbench";
import { LearnScreen, PracticeScreen, TourScreen } from "../features/learn/LearnScreens";
import { WelcomeScreen } from "../features/auth/WelcomeScreen";
import { AccountScreen } from "../features/account/AccountScreen";
import { ReviewScreen } from "../features/review/ReviewScreen";
import { VerifyDecisions } from "../features/verify/VerifyDecisions";
import { VerifyHome, VerifyItems, VerifyResults } from "../features/verify/VerifyOverview";
import { VerifyWorkbench } from "../features/verify/VerifyWorkbench";
import { ResultsScreen } from "../features/results/ResultsScreen";

export function App() {
  const { t } = useTranslation();
  const { ready, hydrate, route, activeProjectId, store, authState, serverDown } = useAppStore();
  const isVerify = useIsVerifyProject();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  if (!ready) {
    return (
      <div style={{ padding: "40px", textAlign: "center", fontWeight: 600 }}>
        {t("common:loading")}
      </div>
    );
  }

  if (serverDown || (store.capabilities.auth && (!authState?.authenticated || authState.session?.requiresTotp))) {
    return <WelcomeScreen />;
  }

  return (
    <Shell>
      {route === "home" && (isVerify ? <VerifyHome key={activeProjectId} /> : <HomeScreen />)}
      {route === "data" && (isVerify ? <VerifyItems key={activeProjectId} /> : <DataScreen />)}
      {route === "work" && (isVerify ? <VerifyWorkbench key={activeProjectId} /> : <TextWorkbench />)}
      {route === "settings" && <SettingsScreen />}
      {route === "learn" && <LearnScreen />}
      {route === "tour" && <TourScreen />}
      {route === "practice" && <PracticeScreen />}
      {route === "account" && <AccountScreen />}
      {route === "review" && (isVerify ? <VerifyDecisions key={activeProjectId} /> : <ReviewScreen />)}
      {route === "results" && (isVerify ? <VerifyResults key={activeProjectId} /> : <ResultsScreen />)}
    </Shell>
  );
}
