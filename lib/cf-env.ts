import { env as workerEnv } from "cloudflare:workers";

export interface OptionalCloudflareBindings {
  DB?: D1Database;
  DOCS_KV?: KVNamespace;
  DOCS_BUCKET?: R2Bucket;
  GEMINI_API_KEY?: string;
  ENCRYPTION_KEY?: string;
  ZOHO_ACCESS_TOKEN?: string;
  ZOHO_ORG_ID?: string;
  ZOHO_REGION_DOMAIN?: string;
  ODOO_URL?: string;
  ODOO_DB?: string;
  ODOO_USER?: string;
  ODOO_API_KEY?: string;
}

export function getCfEnv(): OptionalCloudflareBindings {
  return (workerEnv ?? {}) as OptionalCloudflareBindings;
}

export function getSecret(name: keyof OptionalCloudflareBindings): string {
  const cf = getCfEnv();
  const fromWorker = cf[name];
  if (typeof fromWorker === "string" && fromWorker.trim()) {
    return fromWorker.trim();
  }
  const fromProcess = process.env[name as string];
  return typeof fromProcess === "string" ? fromProcess.trim() : "";
}
