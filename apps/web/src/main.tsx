import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { createSorotI18n, detectInitialLocale } from "@sorot/i18n";
import { App } from "./app/App";
import "./ui/tokens.css";

const initialLocale = detectInitialLocale(
  typeof localStorage !== "undefined" ? localStorage.getItem("sorot-lang") : null,
  typeof navigator !== "undefined" ? navigator.language : "id"
);
document.documentElement.lang = initialLocale;
const i18n = createSorotI18n(initialLocale);

// After an update, a page left open may ask for a screen file that no longer exists: load the new version.
window.addEventListener("vite:preloadError", () => window.location.reload());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <App />
    </I18nextProvider>
  </StrictMode>
);
