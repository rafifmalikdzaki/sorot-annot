import { Suspense, lazy, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Shell } from "./Shell";
import { useAppStore } from "./store";
import { WelcomeScreen } from "../features/auth/WelcomeScreen";
import { ResetInbox } from "../features/settings/PeoplePanel";

// Loaded when first opened: these bring the import and export tools along.
const HomeScreen = lazy(() => import("../features/home/HomeScreen").then((m) => ({ default: m.HomeScreen })));
const DataScreen = lazy(() => import("../features/data/DataScreen").then((m) => ({ default: m.DataScreen })));
const SettingsScreen = lazy(() => import("../features/settings/SettingsScreen").then((m) => ({ default: m.SettingsScreen })));
const TextWorkbench = lazy(() => import("../features/work/TextWorkbench").then((m) => ({ default: m.TextWorkbench })));
const AccountScreen = lazy(() => import("../features/account/AccountScreen").then((m) => ({ default: m.AccountScreen })));
const ReviewScreen = lazy(() => import("../features/review/ReviewScreen").then((m) => ({ default: m.ReviewScreen })));
const ResultsScreen = lazy(() => import("../features/results/ResultsScreen").then((m) => ({ default: m.ResultsScreen })));
const LearnScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.LearnScreen })));
const PracticeScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.PracticeScreen })));
const TourScreen = lazy(() => import("../features/learn/LearnScreens").then((m) => ({ default: m.TourScreen })));

export function App() {
  const { t } = useTranslation();
  const { ready, hydrate, route, store, authState, serverDown } = useAppStore();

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
      <Suspense fallback={<p style={{ fontWeight: 600 }}>{t("common:loading")}</p>}>
      {route === "home" && <ResetInbox />}
      {route === "home" && <HomeScreen />}
      {route === "data" && <DataScreen />}
      {route === "work" && <TextWorkbench />}
      {route === "settings" && <SettingsScreen />}
      {route === "learn" && <LearnScreen />}
      {route === "tour" && <TourScreen />}
      {route === "practice" && <PracticeScreen />}
      {route === "account" && <AccountScreen />}
      {route === "review" && <ReviewScreen />}
      {route === "results" && <ResultsScreen />}
      </Suspense>
    </Shell>
  );
}
