# ADR 0003: Metrics Engine & Zero-Eval Formula Interpreter

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Agreement metrics for research theses must match reference formulas accurately, avoid silent `NaN`/`0` values on zero denominators, exclude active-learning/test items from Kappa, and allow custom LoD and LaTeX formulas without `eval()` or `new Function()`.

## Decisions

1. **Explicit `{ defined: false, reason, n }` return type:** Every metric returns a discriminated union so single-class or empty denominators never render misleading `0` or `NaN`.
2. **Independent golden verification:** `packages/metrics/fixtures/golden-metrics.json` is computed independently in Python and verified to within `1e-6`.
3. **Pre-randomized `agreementSet`:** `packages/quality` draws a fixed seed-based sample set before annotation begins; active-learning uncertainty ordering never contaminates Kappa.
4. **Custom AST interpreter:** LoD expressions (`{FIXED|INCLUDE|EXCLUDE [dim]: AGG(x)}`), control flow (`IF THEN ELSE END`), and a strict LaTeX allowlist (`\frac`, `\sqrt`, `\bar`, `\log`, `\cdot`, `\kappa`, `\alpha`, `\text`) compile to the same typed AST with zero `eval`.
5. **Cross-language export verification:** `packages/format` verifies CSV, TSV, JSON, and JSONL exports by reading them back with Python's `csv` and `json` modules and asserting `text[start:end] == quote` on Unicode code points including emoji, tabs, quotes, semicolons, and newlines.
