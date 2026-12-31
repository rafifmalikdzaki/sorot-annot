import i18next, { type i18n as I18nInstance } from "i18next";
import { initReactI18next } from "react-i18next";

import idAuth from "../locales/id/auth.json" with { type: "json" };
import idCommon from "../locales/id/common.json" with { type: "json" };
import idData from "../locales/id/data.json" with { type: "json" };
import idErrors from "../locales/id/errors.json" with { type: "json" };
import idHome from "../locales/id/home.json" with { type: "json" };
import idLearn from "../locales/id/learn.json" with { type: "json" };
import idNav from "../locales/id/nav.json" with { type: "json" };
import idResults from "../locales/id/results.json" with { type: "json" };
import idReview from "../locales/id/review.json" with { type: "json" };
import idSettings from "../locales/id/settings.json" with { type: "json" };
import idVerify from "../locales/id/verify.json" with { type: "json" };
import idDiscuss from "../locales/id/discuss.json" with { type: "json" };
import idTags from "../locales/id/tags.json" with { type: "json" };
import idStudio from "../locales/id/studio.json" with { type: "json" };
import idOverview from "../locales/id/overview.json" with { type: "json" };
import idMetrics from "../locales/id/metrics.json" with { type: "json" };
import idWork from "../locales/id/work.json" with { type: "json" };

import enAuth from "../locales/en/auth.json" with { type: "json" };
import enCommon from "../locales/en/common.json" with { type: "json" };
import enData from "../locales/en/data.json" with { type: "json" };
import enErrors from "../locales/en/errors.json" with { type: "json" };
import enHome from "../locales/en/home.json" with { type: "json" };
import enLearn from "../locales/en/learn.json" with { type: "json" };
import enNav from "../locales/en/nav.json" with { type: "json" };
import enResults from "../locales/en/results.json" with { type: "json" };
import enReview from "../locales/en/review.json" with { type: "json" };
import enSettings from "../locales/en/settings.json" with { type: "json" };
import enVerify from "../locales/en/verify.json" with { type: "json" };
import enDiscuss from "../locales/en/discuss.json" with { type: "json" };
import enTags from "../locales/en/tags.json" with { type: "json" };
import enStudio from "../locales/en/studio.json" with { type: "json" };
import enOverview from "../locales/en/overview.json" with { type: "json" };
import enMetrics from "../locales/en/metrics.json" with { type: "json" };
import enWork from "../locales/en/work.json" with { type: "json" };

export type SupportedLocale = "id" | "en";

export const RESOURCES = {
  id: {
    common: idCommon,
    nav: idNav,
    home: idHome,
    data: idData,
    work: idWork,
    review: idReview,
    results: idResults,
    settings: idSettings,
    learn: idLearn,
    auth: idAuth,
    errors: idErrors,
    verify: idVerify,
    metrics: idMetrics,
    overview: idOverview,
    discuss: idDiscuss,
    tags: idTags,
    studio: idStudio
  },
  en: {
    common: enCommon,
    nav: enNav,
    home: enHome,
    data: enData,
    work: enWork,
    review: enReview,
    results: enResults,
    settings: enSettings,
    learn: enLearn,
    auth: enAuth,
    errors: enErrors,
    verify: enVerify,
    metrics: enMetrics,
    overview: enOverview,
    discuss: enDiscuss,
    tags: enTags,
    studio: enStudio
  }
} as const;

export type Namespace = keyof (typeof RESOURCES)["id"];

const NAMESPACES: Namespace[] = [
  "common",
  "nav",
  "home",
  "data",
  "work",
  "review",
  "results",
  "settings",
  "learn",
  "auth",
  "errors",
  "verify",
  "metrics",
  "overview",
  "discuss",
  "tags",
  "studio"
];

export function detectInitialLocale(
  saved?: string | null,
  browserLang?: string | null
): SupportedLocale {
  if (saved === "id" || saved === "en") return saved;
  if (browserLang && browserLang.toLowerCase().startsWith("en")) return "en";
  return "id";
}

export function createSorotI18n(initialLocale: SupportedLocale = "id"): I18nInstance {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    resources: RESOURCES,
    lng: initialLocale,
    fallbackLng: "id",
    defaultNS: "common",
    ns: NAMESPACES,
    interpolation: {
      prefix: "{",
      suffix: "}",
      escapeValue: false
    },
    react: {
      useSuspense: false
    }
  });
  return instance;
}

export function formatNumber(
  value: number,
  locale: SupportedLocale,
  options?: Intl.NumberFormatOptions
): string {
  const tag = locale === "id" ? "id-ID" : "en-US";
  return new Intl.NumberFormat(tag, options).format(value);
}

export function formatDate(
  iso: string | Date,
  locale: SupportedLocale,
  timeZone?: string
): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  const tag = locale === "id" ? "id-ID" : "en-US";
  return new Intl.DateTimeFormat(tag, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
    ...(timeZone ? { timeZone } : {})
  }).format(date);
}

function flattenEntries(
  obj: Record<string, unknown>,
  prefix = ""
): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out.push([key, v]);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out.push(...flattenEntries(v as Record<string, unknown>, key));
    }
  }
  return out;
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

export interface LocaleParityReport {
  ok: boolean;
  missingInEn: string[];
  missingInId: string[];
  emptyKeys: string[];
  placeholderMismatches: Array<{ key: string; id: string[]; en: string[] }>;
}

export function checkLocaleParity(): LocaleParityReport {
  const missingInEn: string[] = [];
  const missingInId: string[] = [];
  const emptyKeys: string[] = [];
  const placeholderMismatches: Array<{ key: string; id: string[]; en: string[] }> = [];

  for (const ns of NAMESPACES) {
    const idMap = new Map(flattenEntries(RESOURCES.id[ns] as Record<string, unknown>));
    const enMap = new Map(flattenEntries(RESOURCES.en[ns] as Record<string, unknown>));

    for (const [k, val] of idMap) {
      const fq = `${ns}:${k}`;
      if (!val.trim()) emptyKeys.push(`id:${fq}`);
      if (!enMap.has(k)) {
        missingInEn.push(fq);
      } else {
        const idPh = extractPlaceholders(val);
        const enPh = extractPlaceholders(enMap.get(k)!);
        if (idPh.join(",") !== enPh.join(",")) {
          placeholderMismatches.push({ key: fq, id: idPh, en: enPh });
        }
      }
    }
    for (const [k, val] of enMap) {
      const fq = `${ns}:${k}`;
      if (!val.trim()) emptyKeys.push(`en:${fq}`);
      if (!idMap.has(k)) {
        missingInId.push(fq);
      }
    }
  }

  return {
    ok:
      missingInEn.length === 0 &&
      missingInId.length === 0 &&
      emptyKeys.length === 0 &&
      placeholderMismatches.length === 0,
    missingInEn,
    missingInId,
    emptyKeys,
    placeholderMismatches
  };
}
