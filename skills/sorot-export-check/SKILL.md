---
name: sorot-export-check
description: Verify Sorot dataset exports, conversion losses, Excel formula neutralization, and sorot-convert format compatibility.
---

# Sorot Export Check

Use this skill when checking export plans for `.sorot.json`, CSV/Excel, CoNLL BIO, Parquet, COCO, YOLO, or `sorot-convert`.

## Rules
- Always run and report `losses` before downloading or publishing an export.
- Keep annotator names anonymized (`A1`, `R1`) unless the user explicitly opts out.
- Never emit a `path:` key inside YOLO `data.yaml`.
- Use `###` for unreadable PaddleOCR regions instead of guessing text.
