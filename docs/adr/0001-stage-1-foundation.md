# ADR 0001: Stage 1 Foundation Architecture

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Sorot must run fully offline in the browser (Stages 1–3) and later share the exact same domain rules, permissions, templates, and validation logic with a Node/Hono server supporting SQLite and Postgres (Stage 4+). All core invariants—append-only revisions, blind-mode visibility, self-review bans, Unicode code-point span offsets, and lossless `.sorot.json` round-trips—must be guaranteed from Day 1.

## Decisions

1. **Strict Monorepo Boundaries (`packages/core` purity):**
   - `packages/core` contains only pure TypeScript, Zod 4, and ULID. It has zero imports from React, DOM globals, database drivers, or network APIs.
   - Enforced automatically via `scripts/check-boundaries.mjs` during `pnpm lint`.

2. **TypeScript 7.1.2 Strict + `oxlint`:**
   - All packages compile with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, and `verbatimModuleSyntax`.
   - Because `typescript-eslint@8.79.0` does not yet support TypeScript 7.0+, we use `oxlint@1.100.0` (native TS 7 support, ~12ms full workspace lint) combined with `scripts/check-boundaries.mjs`.

3. **All 26 Answer Payload Types in Zod 4:**
   - Modeled as a single discriminated union (`AnswerPayloadSchema`) in `packages/core/src/payloads.ts` with domain invariants enforced at parse time (e.g., `span.end > span.start`, `unreadable => text === ""`, `unanswerable => answer === ""`, `mask` RLE sum `=== width * height`, equal contour point counts per key slice).

4. **Append-Only Revisions & History-Derived Item Status:**
   - Every submit, undo, and restore-old-version creates a new `AnnotationRevision` referencing `parentId`, `labelSetVersion`, and `guidelineVersion`.
   - Item status (`assigned`, `in_progress`, `submitted`, `needs_review`, `tie_break`, `approved`) is derived deterministically from revision and decision history via `deriveItemStatus()` rather than stored as a separate mutable column.

5. **Unicode Code-Point Indexing & Non-Shifting Quote Verification:**
   - Span `start`/`end` offsets are always counted in Unicode code points (exclusive end) with `quote` persisted.
   - On `.sorot.json` import, mismatched quotes are reported as `brokenQuotes` and never silently shifted.

6. **Ports and Adapters (`StorePort` + `packages/store-contract`):**
   - `packages/store-contract` defines a reusable Vitest suite that `packages/store-browser` (Dexie/IndexedDB) passes today via `fake-indexeddb` and that Stage 4 SQLite/Postgres stores will run unchanged.

## Consequences

- Browser and server share a single source of truth for policies, templates, payloads, and state transitions.
- Adding a new backend store requires only implementing `StorePort` and passing `runStoreContractTests`.
- Switching from ESLint to `oxlint` avoids TypeScript 7 parser breakage; when Stage 2 introduces React JSX, we will add an i18n raw-JSX-string check alongside `check-boundaries.mjs`.
