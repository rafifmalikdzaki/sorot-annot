<div align="center">
  <img src="docs/assets/sorot-banner.svg" alt="Sorot — Open-source research annotation and verification" width="820" />
  <br /><br />
  <p>
    <strong>Open-source text &amp; multimodal annotation, blind verification, and unbiased agreement for research teams.</strong><br />
    <em>Aplikasi open source untuk anotasi dan verifikasi data riset — langsung di browser atau server lab sendiri.</em>
  </p>
  <p>
    <img src="https://img.shields.io/badge/license-MIT-17201D?style=flat-square" alt="MIT License" />
    <img src="https://img.shields.io/badge/node-%3E%3D22.13-B8F28A?style=flat-square&logo=node.js&logoColor=17201D" alt="Node >= 22.13" />
    <img src="https://img.shields.io/badge/TypeScript-7_strict-7FD0FF?style=flat-square&logo=typescript&logoColor=17201D" alt="TypeScript 7 strict" />
    <img src="https://img.shields.io/badge/UI-ID_%7C_EN-FFE94D?style=flat-square" alt="Bilingual ID & EN" />
    <img src="https://img.shields.io/badge/DB-SQLite_%7C_Postgres-FF9DB8?style=flat-square" alt="SQLite & Postgres" />
  </p>
  <p>
    <a href="https://rafifmalikdzaki.github.io/sorot-annot/"><strong>Live Demo (github.io)</strong></a> ·
    <a href="#features">Features</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#verify-a-pii-dataset">PII Verification</a> ·
    <a href="#docker--deployment">Docker &amp; Deploy</a> ·
    <a href="#roles--login">Roles &amp; Login</a> ·
    <a href="#cli-reference">CLI</a> ·
    <a href="#formats--tasks">63 Formats</a> ·
    <a href="#architecture">Architecture</a>
  </p>
</div>

---

## Preview

<p align="center">
  <img src="docs/assets/verify-preview.png" alt="Checking a sentence whose personal data is highlighted, with label names above the text" width="820" /><br />
  <sub>Checking personal-data masks in a sentence (invented example)</sub>
</p>

<table>
  <tr>
    <td><img src="docs/assets/landing-preview.png" alt="Sorot interactive landing demo with ink-stacking comparison" /></td>
    <td><img src="docs/assets/workbench-preview.png" alt="Sorot text and multimodal annotation workbench" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Interactive product page &amp; ink-stacking demo (<code>apps/site</code>)</sub></td>
    <td align="center"><sub>Bilingual annotation workbench with shortcuts &amp; autosave (<code>apps/web</code>)</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/review-preview.png" alt="Sorot blind review and disagreement adjudication screen" width="760" /><br />
  <sub>Blind review screen with ink stacking, anchored comments, and self-review protection</sub>
</p>

---

## Features

- **Personal-data mask verification** — Reviewers read a sentence, fix its marks by selecting text to the exact character, see the masked result live, and answer two questions: were the marks right, and is the sentence right? A random share of rows goes to two people who cannot see each other's answers. Changed or disputed rows go to someone else for a decision. People can discuss a row or part of it (others' messages stay hidden until you have answered), organizers can turn a proposal into the next guideline, add sample tags, and write their own agreement formulas. See [Verify a PII dataset](#verify-a-pii-dataset).
- **26 Annotation Payload Types & 23 Bilingual Templates** — Overlapping/nested text spans, classification, relations, pairwise preferences, QA, OCR transcription, document fields, hierarchical trees, bounding boxes, rotated boxes (OBB), polygons with holes, pose keypoints, COCO RLE masks, PDF regions, overlapping audio segments, video tracks, medical slices (research only), and 3D cuboids.
- **Blind Mode & Unbiased Quality Control** — Annotators never see teammates' labels before (or after, in blind mode) submission; reviewers cannot adjudicate items they annotated themselves; hidden test questions (`forBrowser` strips `test` flags server-side); pre-randomized agreement sets so Kappa is never biased by active-learning order.
- **Team Dashboard & Live Results** — Organizers see progress, answers per day, common labels, and a table per person on Home; Review shows answers and decisions as they come in (names stay hidden from reviewers in blind projects); Data has numbered pages, typo-tolerant search, status and label filters, and a details panel for each row.
- **Discussions, Sample Tags & Own Formulas** — People discuss a row or one highlight, and organizers turn proposals into the next guideline version; extra tags per row can be required, filtered, and exported as `tag_` columns; organizers write, save, and split their own agreement formulas
- **Publication-Ready Metrics & Zero-`eval` Formulas** — Percent agreement, Cohen/Weighted/Fleiss Kappa, Krippendorff Alpha, Gwet AC1, PABAK, ICC, Bland-Altman, Span/Box/Relation/Event F1, Dice/IoU, CER/WER, chrF/ROUGE-L, bootstrap 95% CIs, Dawid-Skene, plus a built-in LoD / LaTeX AST evaluator and isolated Pyodide iframe sandbox. **Results** includes an agreement calculator and a guide to choosing a metric.
- **Automatic Deterministic Schema Inference** — Infers column types, PII defaults (`do_not_import`), leading-zero text, UTF-16 vs Unicode code-point offsets, and ambiguous box formats with zero AI or network calls, plus quarantine & drift detection.
- **63 Two-Way Formats & Direct Delivery** — Native in-browser exports (`.sorot.json`, CSV, Excel-safe CSV with `=+-@` neutralization, TSV, JSON, JSONL, CoNLL BIO, spaCy, Parquet, COCO, YOLO, Pascal VOC, TRL Chat, DPO, FUNSD, PaddleOCR, PAGE XML, SQuAD 2, WebVTT, Praat TextGrid, RTTM, MOTChallenge, OpenPCDet, PDF report), 63-format `sorot-convert`, and private-by-default direct delivery to Hugging Face Hub & Zenodo drafts.
- **Zero-Config Self-Hosting (PocketBase-Style)** — Single command (`sorot start`) or single Docker container serves both the Web UI and Hono API over built-in SQLite (`node:sqlite`) with zero required environment variables, or scales to Postgres 14+ and S3/R2 storage.
- **Safe AI Agents (MCP)** — FastAPI + MCP service (`services/agent`) with scoped tokens that can only suggest and flag — human labels return `403` and are logged.

---

## Quick Start

### 1. Browser-Only (No Server, No Account)
Deploy `dist-pages/` to GitHub Pages (automated on push to `main` via [`.github/workflows/pages.yml`](.github/workflows/pages.yml) — enable **Settings → Pages → Source: GitHub Actions**) or build locally:
```bash
pnpm install
pnpm build:pages
```
Your `github.io` site publishes the Indonesian landing page at `/`, English at `/en/`, and the live offline browser-only Sorot app at `/app/` (no server or account required; data stays in IndexedDB and exports/merges via lossless `.sorot.json`).

### 2. Local / Lab Server (One Command, Zero Config)
Requires **Node.js >= 22.13**.
```bash
git clone https://github.com/rafifmalikdzaki/sorot-annot.git
cd sorot-annot
./scripts/install.sh
sorot start
```
On first start, Sorot creates `.sorot-data/` (`0700`), initializes SQLite in WAL mode, prints a **1-hour single-use Admin Setup URL** (`/setup-admin#token=...`), and serves both the UI and API at `http://127.0.0.1:3000`.

### 3. Docker (PocketBase-Style Single Container)
```bash
# Default: zero-config SQLite in persistent volume
docker compose up -d

# Optional: with Postgres 16
docker compose --profile postgres up -d

# Optional: with FastAPI + MCP Agent sidecar
docker compose --profile agent up -d
```
Run any CLI command inside the container (`ENTRYPOINT` is `sorot`):
```bash
docker compose exec sorot doctor
docker compose exec sorot admin
docker compose exec sorot backup /data/backup.db
```

### 4. Vercel + Postgres
Any Postgres 14+ works; these steps use Supabase.
1. Import the repository in Vercel. The root `vercel.json` already holds the build settings.
2. Set `DATABASE_URL` (Supabase's **transaction pooler** string, port `6543`), `SOROT_URL` (your public address) and `SOROT_SECRET` (32 or more random characters). Set `DATABASE_CA_CERT` to Supabase's downloadable certificate so the connection is verified. Set `SOROT_VERCEL_REGION` to the Vercel region nearest the database, such as `lhr1`.
3. Set `S3_ENDPOINT` and `S3_BUCKET` (plus the bucket keys). Vercel has no disk fallback, so media and Parquet files need object storage.
4. Deploy. The first request creates the tables.
5. With the same variables set on your laptop (including `DATABASE_CA_CERT`), run `pnpm sorot admin` for the first admin link.

Sorot does not use Supabase's Data API, so turn it off. Sorot also enables row-level security on all its tables, which blocks that API even when it is on. Give preview deployments their own database.

### 5. Python SDK
```bash
pip install -e clients/python
export SOROT_TOKEN="sorot_..."
```
```python
import sorot

client = sorot.Client("http://127.0.0.1:3000")
# Token is read from SOROT_TOKEN and never printed in repr() or tracebacks
```

---

## Verify a PII Dataset

The importer expects Parquet files with `record_id`, `text`, `masked_text` and `entities` (`start`, `end`, `label`, `text`, `action`), where offsets count Unicode characters and `action` is `mask` or `retain`.

To import into a hosted database, set `DATABASE_URL` and `DATABASE_CA_CERT` first.

```bash
pnpm sorot import-pii train.parquet test.parquet \
  --dataset owner/name --revision <commit> --overlap 0.1
```

- It checks every row first and imports nothing if any offset or masked text does not match. Running it again adds only missing rows.
- The test split is handed out first. `--overlap` sets the share of rows checked by two people.
- If a sentence is wrong, the reviewer can propose a corrected one. The original text never changes; an approved proposal is exported as `verification.suggested_text`.
- Reviewers work in batches of 20 rows and ask for the next batch when they are ready.
- Signed-out visitors see only the welcome and sign-in screen. Organizers start on the dashboard, reviewers on their batch.
- Forgotten password: the person sends a request from the sign-in page, and it appears on the dashboard of everyone allowed to reset them (organizers for reviewers, admins for organizers). They create a one-time link there or on Team, and the person chooses the new password. With `SMTP_URL` and `MAIL_FROM` set, people can also sign in with an 8-digit code by email.
- Reviewers can add a label the dataset lacks; everyone in the project can then use it.
- Rows accepted unchanged are done. Any change, complaint or disagreement needs a decision from someone who did not check that row.
- **Results** shows agreement once 20 rows have two answers, and exports JSONL with corrected marks, masked text and comments. Reviewer names become `R1`, `R2`.

---

## Docker & Deployment

| Deployment | Command / Entry | Database | Media Storage | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Browser-only / GitHub Pages** | `pnpm build:pages` → `dist-pages/` | IndexedDB (Dexie) | Local / OPFS | Landing page at `/` & `/en/`, live app at `/app/`. |
| **Laptop / Lab Server** | `sorot start` | Built-in SQLite (`node:sqlite`) | Local disk | Zero required env vars; data in `./.sorot-data`. |
| **Docker / Railway / Fly.io / VPS** | `deploy/Dockerfile` (multi-stage, non-root) | SQLite (persistent disk) or Postgres 14+ | Disk or S3/R2 | Built-in `/api/health` `HEALTHCHECK`; see `deploy/`. |
| **Serverless (Vercel)** | `vercel.json` → `scripts/build-vercel.mjs` | Postgres 14+ **required** | S3/R2 | SQLite rejected (`503`); requires `SOROT_URL`, `SOROT_SECRET`, `DATABASE_URL`. |

### Zero-Friction CORS & Configuration
Copy [`.env.example`](.env.example) only if you want to customize public URLs, CORS, Postgres, SMTP, or S3:
- **`SOROT_URL`**: Public origin for cookies, magic links, and invite links (defaults to `http://127.0.0.1:3000`).
- **`SOROT_CORS_ORIGINS`**: Comma-separated extra browser origins allowed for CORS preflight (`OPTIONS`) & credentials (e.g., `https://yourname.github.io,http://localhost:5173`).
- **`DATABASE_URL`**: Switch from SQLite to any Postgres 14+ instance with one variable — no vendor-specific SDKs or RLS required.

---

## Roles & Login

In **Browser-Only** mode, roles are local UI labels (explicitly noted on the Account screen). In **Server Mode**, authentication is **invite-only** (no open signup, no social login) with `HttpOnly; SameSite=Lax` DB-backed sessions:

| Role | Onboarding | Login Methods | 2FA (TOTP) | Session (Idle / Max) | Access |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`admin`** | CLI / 1-hour setup link | Password (15–128 chars) or Magic Link + 8-digit OTP | **Mandatory (`aal = 2`)** + 10 recovery codes, unless `SOROT_ADMIN_2FA=off` | `30m` / `12h` | Full workspace, users, agent tokens, audit log |
| **`organizer`** | 7-day project invite | Password or Magic Link + 8-digit OTP | Recommended | `12h` / `7d` | Own projects, data, labels, invites, webhooks, exports |
| **`reviewer`** | 7-day project invite | Password or Magic Link + 8-digit OTP | Optional | `24h` / `30d` | Anonymized review (`A1`/`A2`), no self-review, no raw export |
| **`annotator`** | 7-day project invite | Password or Magic Link + 8-digit OTP | Optional | `24h` / `30d` | Own items only, server-enforced blind mode, hidden test Qs |
| **`agent`** *(API)* | Admin Bearer token (`sorot_...`) | `Authorization: Bearer ...` | — | Scoped TTL | Suggest & flag only; human labels return `403` |

*(External collaborators join via a 7-day project invite under `annotator`, `reviewer`, or `organizer` — or collaborate offline via `.sorot.json`.)*

---

## CLI Reference

```bash
pnpm sorot start                    # Start UI + API server (prints first-admin link if none exists)
pnpm sorot admin                    # Generate a fresh 1-hour one-time admin setup/recovery link
pnpm sorot doctor                   # Verify Node version, writable data dir, hash chain, SMTP, HTTPS
pnpm sorot backup [out.db]          # SQLite plus the files directory; secret stays out. For Postgres, use pg_dump.
pnpm sorot restore <backup.db>      # Verify integrity, refuse if server running, back up old DB & restore
pnpm sorot move <src> <dst>         # Atomic SQLite <-> Postgres migration + activity hash-chain check
pnpm sorot template <file.json>     # Validate a pure-data project template JSON
pnpm sorot import-pii <train> <test> # Import a PII dataset for verification (see above)
```

---

## Formats & Tasks

- **Browser-native (`packages/format`):** `.sorot.json` (verified lossless across 1,000 `fast-check` random cases), CSV, CSV (Excel-safe), TSV, JSON, JSONL, CoNLL BIO, spaCy JSONL, Parquet, ZIP, PDF Report, COCO, YOLO (no `path:` key), Pascal VOC, TRL Chat, DPO Preferences, FUNSD, PaddleOCR (`###` for unreadable), PAGE XML 2019-07-15, SQuAD 2, WebVTT, Praat TextGrid, RTTM, MOTChallenge, OpenPCDet.
- **63-format converter (`tools/sorot-convert`):** Bidirectional Python CLI (`formats`, `check`, `export`, `import`) with `plan()` loss reporting across image, text, audio, signal, and medical datasets.

---

## Architecture

Layer boundaries are enforced by `scripts/check-boundaries.mjs` (`packages/core` imports zero React, DOM, DB, or network code; zero `eval()`, `new Function()`, `dangerouslySetInnerHTML`, or raw prose JSX strings):

| Path | Responsibility |
| :--- | :--- |
| `packages/core` | Domain entities, 26 Zod 4 payloads, history-derived state machine, `apply`/`invert` commands, `can()` policy, Unicode code-point segmentation, `StorePort` |
| `packages/template` | Pure-data template validator + 23 bilingual built-in templates (`id` / `en`) |
| `packages/format` | Lossless `.sorot.json` + tabular, NLP, vision, OCR, audio, video, 3D, Parquet, ZIP & PDF exporters |
| `packages/schema` | Deterministic 2,000-row seeded schema inference, PII guard, quarantine, drift detection |
| `packages/quality` | Practice grading, hidden test-question planting (`plant`/`forBrowser`), Wilson CI, Naive Bayes ordering, `agreementSet` |
| `packages/metrics` | Agreement metrics (verified within `1e-6` against golden fixtures) + zero-`eval` LoD/LaTeX AST interpreter |
| `packages/i18n` | 12 bilingual namespaces (`id` / `en`) + key/placeholder parity test + `Intl` formatters |
| `packages/sources` / `destinations` | Local + Hugging Face streaming (`/rows` w/ automatic `/splits` config discovery + optional in-memory token → Parquet Range → proxy → `sorot-pack`) & HF PKCE / Drive / Zenodo |
| `packages/store-*` | Shared `@sorot/store-contract` passing on both `@sorot/store-browser` (Dexie) and `@sorot/store-server` (HTTP) |
| `apps/web` | React 19 + Vite 8 + Tailwind 4 app (auto-switches between Server Mode and Offline IndexedDB Mode) |
| `apps/server` | Hono 5 server (`node:sqlite` + `pg`), append-only triggers, auth/TOTP/invites, hash-chained audit log, SSRF-safe webhooks, disk/S3 files, CLI |
| `apps/site` | Static bilingual GitHub Pages product page (`/` ID, `/en/` EN, `./app/` live demo, `< 3 KB` gzip JS) |
| `clients/python` / `services/agent` / `skills` | Python SDK, FastAPI + MCP agent service (5 tools), and 4 `agentskills.io` skills |

---

## Development & Verification

```bash
pnpm install
pnpm typecheck                                         # TypeScript 7 strict across all 13 workspaces
pnpm lint                                              # oxlint + architecture/i18n/security boundary guard
pnpm test                                              # All Vitest unit, contract, and HTTP RBAC suites
node --test packages/quality/quality.test.mjs          # 18 quality engine tests
pnpm build:pages                                       # Build GitHub Pages bundle (dist-pages/)
node --experimental-strip-types e2e/stage2.spec.ts     # 2 annotators x 50 items + 390px bilingual tour
node --experimental-strip-types e2e/stage5.spec.ts     # Landing page 390px & 1280px (ID + EN + /app/)
node --experimental-strip-types e2e/server-auth.spec.ts # Live sorot start + Admin TOTP + Invite + RBAC
node --experimental-strip-types e2e/verify.spec.ts     # 2 reviewers + admin verify a PII dataset
node --experimental-strip-types e2e/overview.spec.ts   # Dashboard, live results and Data page on a real server
node --experimental-strip-types e2e/extras.spec.ts     # Comments, sample tags and own formulas, without and with a server
node --experimental-strip-types e2e/account.spec.ts # Password reset and email codes
node --experimental-strip-types e2e/verify-features.spec.ts # Every verification control, 320-1920px
node --experimental-strip-types e2e/dark.spec.ts # Text contrast of every screen in dark mode
node --experimental-strip-types e2e/responsive.spec.ts # Site and browser-only app, 320-1920px
node --experimental-strip-types e2e/workbench.spec.ts  # Drafts, undo and submissions
SOROT_TEST_DATABASE_URL=postgres://… pnpm test         # Also run the server suites on Postgres
uv run --with pytest pytest clients/python skills -v
uv run --with fastapi --with httpx --with pytest pytest services/agent -v
```

### Architecture Decision Records (ADRs)
- [ADR 0001: Stage 1 Foundation](docs/adr/0001-stage-1-foundation.md)
- [ADR 0002: Web i18n & Browser-First](docs/adr/0002-web-i18n-and-browser-first.md)
- [ADR 0003: Metrics & Formula Interpreter](docs/adr/0003-metrics-formula-interpreter.md)
- [ADR 0004: Dual-DB Server, Auth & Audit Log](docs/adr/0004-server-dual-db-auth-audit.md)
- [ADR 0005: Multimodal, Big Data, Sandbox & Agent](docs/adr/0005-multimodal-sandbox-and-agent.md)
- [ADR 0006: Large Datasets Stay in Parquet (accepted)](docs/adr/0006-large-datasets-stay-in-parquet.md)

---

## Security Notes & Known Limitations

- **Human security review:** Review the server auth, TOTP, session, and webhook flows before deploying with sensitive production data. Email magic-link/OTP is not a phishing-resistant factor under **NIST SP 800-63B-4**; the `AuthProvider` interface reserves slots for Passkeys and campus SSO.
- **Live Postgres CI:** The server suites pass on Postgres 16 when `SOROT_TEST_DATABASE_URL` points to a throwaway server, but CI does not run them yet.
- **Optional Python converters:** `tools/sorot-convert/` requires external Python libraries (`datumaro`, `spacy`, `nibabel`, `highdicom`, etc.) installed in a separate Python 3.12+ environment.
- **Stage 8 interactive canvases:** Export builders and domain helpers for PDF/audio/video/medical/3D are complete and tested; dedicated interactive WebGL/PDF.js/WebCodecs/DICOM canvas screens are scoped for when a real project requests each modality.

---

## License

Released under the [MIT License](LICENSE).
