---
name: sorot-schema-prep
description: Prepare and validate Sorot automatic schema inference, PII exclusions, and quarantine recovery workflows.
---

# Sorot Schema Prep

Use this skill when preparing CSV, TSV, JSONL, or Parquet files for import into Sorot.

## Rules
- Default PII columns (`email`, `nim`, `no_hp`, `nama`, `alamat`) to `do_not_import`.
- Preserve leading-zero numeric identifiers as text strings.
- Flag ambiguous date order (`03/04`), decimal commas, case-only label variants, and ambiguous bounding-box formats before importing.
