# ADR 0004: Dual-Dialect Server, Auth Security & Hash-Chained Audit Log

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Sorot requires one Hono codebase that runs zero-config on SQLite for solo/lab setups and scales to Postgres 14+ on containers or stateless serverless functions, without vendor-specific extensions, separate queues, or separate caches.

## Decisions

1. **Single `DbPort` with generator transactions:** `apps/server/src/db/sqlite.ts` isolates `node:sqlite` (`DatabaseSync` with WAL, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`, serialized `BEGIN IMMEDIATE` queue); `postgres.ts` uses plain `pg` with `pg_advisory_xact_lock`.
2. **Database-enforced append-only tables:** Numbered forward-only migrations install `BEFORE UPDATE` and `BEFORE DELETE` triggers on `annotation_revisions`, `decisions`, and `activity_events` in both dialects.
3. **Auth & session hardening:** Password policy allows 15–128 chars including spaces/emoji and rejects breached or username-containing phrases; email magic-link (128-bit fragment token) and 8-digit CSPRNG OTP mutually invalidate on atomic single-use claim; admin TOTP secrets are encrypted via AES-256-GCM with replay blocking; sessions are DB-verified on every request. (Per NIST SP 800-63B-4, email is documented as not a phishing-resistant strong factor.)
4. **Tamper-evident activity log:** Every `ActivityEvent` chains `prev_hash -> hash` (SHA-256), strips CR/LF/control chars, truncates IPs (`/24`, `/48`) with keyed HMAC, and rejects embedded credentials.
5. **SSRF-safe webhooks & scoped tokens:** Webhooks require HTTPS, resolve DNS to reject private/localhost/link-local IPs, disable redirects, sign payloads with HMAC-SHA256 (`X-Sorot-Signature`), and queue retries transactionally in the database.
