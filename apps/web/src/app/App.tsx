import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Shell } from "./Shell";
import { useAppStore } from "./store";
import { HomeScreen } from "../features/home/HomeScreen";
import { DataScreen } from "../features/data/DataScreen";
import { SettingsScreen } from "../features/settings/SettingsScreen";
import { TextWorkbench } from "../features/work/TextWorkbench";
import { LearnScreen, PracticeScreen, TourScreen } from "../features/learn/LearnScreens";
import { AccountScreen } from "../features/account/AccountScreen";
import { Card } from "../ui/primitives";

export function App() {
  const { t } = useTranslation();
  const { ready, hydrate, route } = useAppStore();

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

  return (
    <Shell>
      {route === "home" && <HomeScreen />}
      {route === "data" && <DataScreen />}
      {route === "work" && <TextWorkbench />}
      {route === "settings" && <SettingsScreen />}
      {route === "learn" && <LearnScreen />}
      {route === "tour" && <TourScreen />}
      {route === "practice" && <PracticeScreen />}
      {route === "account" && <AccountScreen />}
      {route === "review" && <Card>{t("review:queueEmpty")}</Card>}
      {route === "results" && <Card>{t("results:title")}</Card>}
    </Shell>
  );
}
