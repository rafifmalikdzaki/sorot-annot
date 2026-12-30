# ADR 0002: Browser-First Web App & Bilingual Architecture

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Stages 1–3 must run completely offline as static files with zero server requirement, while supporting casual Indonesian (`id`, default) and equally complete English (`en`) UI copy that switches instantaneously without losing unsaved state or mutating project data.

## Decisions

1. **Capabilities-driven UI (`StorePort.capabilities`):** Screens check capability flags (`auth`, `serverEnforcedBlindMode`, `offlineOnly`, etc.) rather than backend names.
2. **Design tokens from UX artboards:** Ink `#17201D`, paper `#F3F4F2`, active `#FFE94D`, borders `#DDE2DD`, label inks `#B8F28A` / `#FF9DB8` / `#7FD0FF`, unsure `#FFB057`; headings `Bricolage Grotesque`, body `Atkinson Hyperlegible Next`; WCAG 2.2 AA focus rings and `prefers-reduced-motion` support.
3. **Strict i18n parity & raw-JSX guard:** All 11 UI namespaces live in `packages/i18n/locales/{id,en}/*.json`. `scripts/check-boundaries.mjs` rejects raw prose strings in JSX, and `packages/i18n/test/i18n.test.ts` fails on any missing, empty, or mismatched `{placeholder}` key.
4. **Role-filtered navigation (<= 6 items):** Primary sidebar shows only permitted routes (`Beranda`, `Data`, `Label`, `Review`, `Hasil`, `Pengaturan`), with `Belajar` and `Akunku` in the footer alongside the `ID | EN` toggle.
5. **Static landing page isolation:** `apps/site` uses pure Vite static HTML/CSS/TS importing only `segmentSpans` from `packages/core` (no React/Zod), yielding `1.76 KB` gzip JS across `/` and `/en/`.
