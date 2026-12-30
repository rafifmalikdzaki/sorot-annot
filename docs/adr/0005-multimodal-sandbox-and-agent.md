# ADR 0005: Multimodal Tools, Big Data Range Reads, Sandbox & Agent Isolation

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Stages 6–8 extend Sorot to images, documents, 100k-row datasets, direct publishing, custom Python execution, MCP agents, and specialized media without compromising core security or offline capabilities.

## Decisions

1. **Unified image geometry & original-pixel storage:** All boxes, rotated OBBs, polygons with holes, pose keypoints, and COCO column-major RLE masks operate in rounded original image pixels; zoom (100%–800%) and corner loupe only transform display coordinates.
2. **Metadata-assisted partial Parquet reads:** Supplying `parquetMetadataAsync()` output into `parquetReadObjects()` is required in `hyparquet` to avoid full-file fallback; verified by opening row `90,000` of a `100,000`-row Parquet buffer while reading `< 10%` of file bytes.
3. **In-memory tokens & resumable private deliveries:** Direct publishing (`packages/destinations`) defaults to private repositories, requires license + second confirmation for public repos, stores OAuth tokens strictly in memory, and resumes mid-upload failures without duplicate files.
4. **Isolated Pyodide sandbox:** Custom Python execution uses `<iframe sandbox="allow-scripts">` (never `allow-same-origin`), origin-scoped CSP, explicit approval for imported code, and hard timeout worker termination.
5. **Strict Agent & Skill isolation:** `services/agent` derives project/identity strictly from hashed tokens, computes quote offsets server-side, refuses stale `item_hash`/`guideline_version`, gates agreement summaries behind closed rounds with `n >= 20`, and is denied human-label access (`403`) by `apps/server`.
