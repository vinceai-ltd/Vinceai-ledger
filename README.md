# Vince Ledger (by Vince AI Ltd)

Production **AI Document-to-ERP & VAT/TRN Reconciliation** platform built with Next.js App Router (`vinext` on Vite + Cloudflare Workers), TypeScript, Tailwind CSS, Cloudflare D1, Cloudflare KV/R2 storage, and the official `@google/genai` SDK (`gemini-2.5-flash`).

## Architecture

- **Compute**: Cloudflare Workers via `vinext` + `@cloudflare/vite-plugin` (`wrangler.jsonc`)
- **Database**: Cloudflare D1 (`vince-ledger-db`, migration `migrations/0001_init.sql`) with local Node SQLite fallback in tests
- **Document Storage**: `StorageAdapter` (`lib/storage.ts`) supporting Cloudflare R2 (`DOCS_BUCKET`), Cloudflare KV (`DOCS_KV`, up to 25 MiB/file), and local `./uploads/`
- **AI Extraction**: `@google/genai` (`gemini-2.5-flash` with `responseMimeType: "application/json"` and strict `responseSchema`) at `/api/documents/[id]/extract` and `/api/v1/documents/[id]/extract`
- **Deterministic Validation Engine (`lib/validators.ts`)**: Arithmetic (`MATH_MISMATCH`), SHA-256 & invoice duplicates (`DUPLICATE_FILE`, `DUPLICATE_INVOICE`), UAE 15-digit TRN & UK VAT (`INVALID_TAX_ID`), and date sanity (`INVALID_DATE`)
- **ERP Connectors**: Zoho Books REST v3 (`lib/connectors/zoho.ts`) & Odoo JSON-RPC `account.move` (`lib/connectors/odoo.ts`) with AES-256-GCM credential encryption (`lib/crypto.ts`) and Sandbox Dry-Run mode
- **Health Check**: `GET /api/health`

## Local Setup

```bash
pnpm install
cp .env.example .env
# Add GEMINI_API_KEY and ENCRYPTION_KEY in .env
pnpm db:migrate:local
pnpm dev
```

## Verification & Deployment

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm deploy
```
