# Sorot

Aplikasi open source untuk anotasi dan verifikasi teks serta gambar — dirancang untuk mahasiswa yang mengerjakan skripsi, organizer project, reviewer, dan admin lab.

## Tiga cara memakai Sorot

1. **Sendiri (di browser saja, tanpa server):** Cocok untuk skripsi atau tim kecil yang menukar file `.sorot.json`. *(UI browser dimulai di Tahap 2; penyimpanan IndexedDB sudah siap di Tahap 1.)*
2. **Satu lab (server lokal + SQLite):** Satu perintah `sorot start` di laptop atau server lab tanpa pengaturan wajib. *(Tahap 4.)*
3. **Lewat internet (container atau mode fungsi + Postgres):** Untuk kelas besar atau kolaborasi lintas kampus. *(Tahap 4.)*

---

## Mulai dalam 5 menit (Tahap 1: Fondasi)

Prasyarat: **Node.js >= 22.13** dan **pnpm 12**.

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
```

## Struktur paket Tahap 1

| Paket | Isi |
| --- | --- |
| `packages/core` | Entitas domain, 26 tipe payload jawaban (Zod 4), state machine status item, command `apply`/`invert`, policy `can()`, segmentasi span Unicode, registry, dan `StorePort`. Tidak mengimpor React, DOM, database, atau jaringan. |
| `packages/template` | Skema rancangan project data murni, validator ketat (menolak kunci tak dikenal dan HTML/skrip), validator jawaban terhadap rancangan, dan 23 rancangan bawaan dua bahasa (`id` / `en`). |
| `packages/format` | Export dan impor `.sorot.json` tanpa hilang data (diuji 1.000 kasus acak `fast-check`), verifikasi `quote` per code point Unicode, serta dasar export CSV, CSV siap Excel (BOM + penetralan rumus `= + - @`), TSV, JSON, dan JSONL. |
| `packages/schema` | Tebak skema deterministik tanpa AI/jaringan (`inferSchema`), penerapan ke item + karantina (`applySchema`), default PII ke `do_not_import`, dan deteksi perubahan kolom (`detectSchemaDrift`). |
| `packages/store-contract` | Satu paket tes kontrak untuk semua implementasi `StorePort` (browser maupun server). |
| `packages/store-browser` | Adapter IndexedDB berbasis Dexie yang lulus seluruh tes kontrak. |

## Batasan yang diketahui (Tahap 1)

- Belum ada antarmuka web (`apps/web`), server (`apps/server`), metrik kesepakatan (`packages/metrics`), atau landing page (`apps/site`); semua dijadwalkan di Tahap 2–8.
- Di mode browser saja (`packages/store-browser`), role hanya label (`capabilities.serverEnforcedBlindMode === false`); penegakan mode buta dan login di sisi server menyusul di Tahap 4.
- `packages/format`, `packages/schema`, dan `packages/template` dibangun bersih dari spesifikasi karena arsip prototipe `sorot-formats`, `sorot-schema`, dan `sorot-server` belum ada di direktori kerja; arsip `sorot-convert.zip`, `sorot-quality.zip`, dan UX canvas dibiarkan utuh untuk tahap masing-masing.
- Format export lanjutan (CoNLL BIO, spaCy, Parquet, COCO, YOLO, dll.) menyusul di Tahap 3 dan Tahap 6.

## Catatan keputusan arsitektur

Lihat [docs/adr/0001-stage-1-foundation.md](docs/adr/0001-stage-1-foundation.md).
