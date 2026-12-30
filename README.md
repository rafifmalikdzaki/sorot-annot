# Sorot

Aplikasi open source untuk anotasi dan verifikasi teks, gambar, dokumen, suara, video, irisan medis (penelitian), dan titik 3D — dirancang untuk mahasiswa yang mengerjakan skripsi, organizer project, reviewer, dan admin lab.

## Pilih cara memakai Sorot (5 menit)

| Pilihan | Cara jalan | Database | Catatan |
| --- | --- | --- | --- |
| **Sendiri (browser saja)** | Buka build statis `apps/web/dist` | IndexedDB (Dexie) | Tanpa akun, tanpa server; tukar/gabung file `.sorot.json`. |
| **Satu lab / laptop** | `node --experimental-strip-types apps/server/src/cli.ts start` | SQLite (`node:sqlite`, bawaan) | Nol pengaturan wajib; data disimpan di `./.sorot-data`. |
| **Container (Railway / Fly.io / VPS)** | `deploy/Dockerfile` (non-root) | SQLite (disk tetap) atau Postgres 14+ | `deploy/railway.toml`, `deploy/fly.toml`, `deploy/Caddyfile`. |
| **Serverless (Vercel / Netlify)** | `apps/server/src/function.ts` | Postgres 14+ wajib | SQLite ditolak (503) di hosting tanpa disk; wajib `SOROT_URL`, `SOROT_SECRET`, `DATABASE_URL`. |

*(Catatan: lebih dari satu salinan server hanya boleh memakai Postgres.)*

---

## Mulai cepat (pengembangan & verifikasi)

Prasyarat: **Node.js >= 22.13**, **pnpm 12**, dan **uv** (untuk tes Python).

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
node --test packages/quality/quality.test.mjs
pnpm --filter @sorot/web build
pnpm --filter @sorot/site build
```

### Perintah CLI server

```bash
node --experimental-strip-types apps/server/src/cli.ts start
node --experimental-strip-types apps/server/src/cli.ts doctor
node --experimental-strip-types apps/server/src/cli.ts backup [file.db]
node --experimental-strip-types apps/server/src/cli.ts move <asal> <tujuan>
node --experimental-strip-types apps/server/src/cli.ts template <file.json>
```

---

## Peta arsitektur (Tahap 1–8)

| Path | Isi |
| --- | --- |
| `packages/core` | Entitas domain, 26 payload jawaban (Zod 4), state machine riwayat, command `apply`/`invert`, policy `can()`, segmentasi Unicode, registry, dan `StorePort`. Nol impor React/DOM/DB/jaringan. |
| `packages/template` | Validator rancangan project data murni + 23 rancangan bawaan dua bahasa (`id`/`en`). |
| `packages/format` | `.sorot.json` lossless (1.000 kasus `fast-check`), CSV/Excel/TSV/JSON/JSONL, CoNLL BIO, spaCy JSONL, Parquet, ZIP, PDF report, COCO, YOLO (tanpa `path:`), Pascal VOC, TRL chat, DPO, FUNSD, PaddleOCR (`###`), PAGE XML 2019, SQuAD 2, WebVTT, Praat TextGrid, RTTM, MOTChallenge, dan OpenPCDet. |
| `packages/schema` | Tebak skema deterministik (`inferSchema`), PII default `do_not_import`, karantina, dan deteksi drift kolom. |
| `packages/quality` | Prototipe asli `sorot-quality` beserta tipe TS dan 18 tes (`grade`, `trainResult`, `plant`, `forBrowser`, `wilson`, `watch`, `bayes`, `agreementSet`, `order`, `readLesson`). |
| `packages/i18n` | 11 namespace dua bahasa (`id` dan `en`) + pemeriksa paritas kunci/placeholder + format angka/tanggal `Intl`. |
| `packages/sources` | File lokal (CSV/TSV/JSON/JSONL/Parquet w/ cek UTF-8) + Hugging Face fallback berurutan (`/rows` → Parquet Range → proxy → `sorot-pack`) + `429 RateLimit`. |
| `packages/metrics` | Percent agreement, Cohen/Weighted/Fleiss Kappa, Krippendorff Alpha, Gwet AC1, PABAK, hierarchical Kappa, ICC, Bland-Altman, Span/Box/Event/Relation F1, Dice/IoU, CER/WER, chrF/ROUGE-L, bootstrap CI, Dawid-Skene, dan interpreter rumus LoD/LaTeX tanpa `eval`. |
| `packages/destinations` | Hugging Face PKCE OAuth (`/.well-known/oauth-cimd`, privat bawaan, resume upload), Google Drive resumable, dan draf Zenodo. |
| `packages/store-contract` / `store-browser` / `store-server` | Satu paket tes kontrak yang lulus di Dexie/IndexedDB maupun Hono + SQLite. |
| `apps/web` | Aplikasi web React 19 + Vite 8 + Tailwind 4: Beranda, Buat project 3 langkah, Data/Skema/Karantina/Gabung, Meja kerja teks, Settings (WCAG/deutan), Kenali Sorot/Belajar/Latihan, Review tumpukan tinta, Hasil/Peta beda/Export/Semua format, Login 6 keadaan, `ImageCanvas`, LRU cache big data, sandbox Pyodide, dan helper media Tahap 8. |
| `apps/site` | Landing page statis Vite murni (`/` ID dan `/en` EN, `hreflang`, `1,76 KB` gzip JS) dengan demo stabilo interaktif berbasis `@sorot/core`. |
| `apps/server` | Server Hono 5 (SQLite `node:sqlite` + Postgres `pg`), trigger append-only, file store disk/S3 w/ HTTP Range, auth/magic-link/OTP/TOTP, audit log rantai hash, webhook anti-SSRF, CLI, dan handler serverless. |
| `clients/python` | Pustaka `sorot-client` (token tidak pernah tercetak di error/`repr`). |
| `services/agent` | Layanan FastAPI + adapter MCP 5 tool yang tidak dapat membaca label manusia. |
| `skills/` | 4 Agent Skills mengikuti `agentskills.io` beserta tes pemicu. |
| `tools/sorot-convert` & `tools/sorot-pack` | Pengubah 63 format dua arah & pembuat paket sampel Parquet. |
| `deploy/` | Dockerfile tanpa root, Vercel, Netlify, Railway, Fly.io, dan Caddyfile. |

## Catatan keputusan arsitektur (ADR)

- [ADR 0001: Stage 1 Foundation](docs/adr/0001-stage-1-foundation.md)
- [ADR 0002: Web i18n & Browser-First](docs/adr/0002-web-i18n-and-browser-first.md)
- [ADR 0003: Metrics & Formula Interpreter](docs/adr/0003-metrics-formula-interpreter.md)
- [ADR 0004: Dual-DB Server, Auth & Audit Log](docs/adr/0004-server-dual-db-auth-audit.md)
- [ADR 0005: Multimodal, Big Data, Sandbox & Agent](docs/adr/0005-multimodal-sandbox-and-agent.md)

## Batasan yang diketahui

- **Postgres langsung:** Instance Postgres lokal di `:5432` tidak berjalan saat verifikasi ini; driver `pg`, pengonversi placeholder `$1/$2`, trigger Postgres, dan `pg_advisory_xact_lock` sudah diimplementasikan, tetapi CI dengan Postgres 14+ sungguhan masih perlu dijalankan sebelum produksi.
- **Tinjauan keamanan manusia:** Sesuai spesifikasi Tahap 4, alur login, TOTP, sesi, dan webhook wajib ditinjau manusia sebelum dipakai dengan data sensitif/asli. Email magic-link/OTP bukan faktor kuat menurut **NIST SP 800-63B-4**; slot `AuthProvider` disediakan untuk passkey dan SSO kampus.
- **Paket Python opsional:** `tools/sorot-convert/` membutuhkan dependensi eksternal (`datumaro`, `spacy`, `nibabel`, `highdicom`, dll.) yang tidak dipasang di lingkungan Node ini, sehingga tes 39/39 gambar dan 24/24 format lain perlu dijalankan di lingkungan Python khusus.
- **Integrasi UI penuh Tahap 8:** Format export Tahap 8 (WebVTT, Praat TextGrid, RTTM, MOTChallenge, OpenPCDet) dan fungsi domain helper (PDF scan detection, peak snap, WebCodecs guard, PHI stripping, 3D downsampling & cuboid count) sudah selesai dan teruji; komponen canvas interaktif WebGL/PDF.js/WebCodecs/DICOM penuh dijadwalkan saat ada project sungguhan per jenis media sesuai spesifikasi Tahap 8.
- **Prototipe awal:** `packages/format`, `packages/schema`, dan `packages/template` dibangun bersih dari spesifikasi karena arsip `sorot-formats`, `sorot-schema`, dan `sorot-server` tidak berada di direktori kerja awal.
