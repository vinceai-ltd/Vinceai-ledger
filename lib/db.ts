import { getCfEnv, getSecret } from "./cf-env";

export type SqlParam = string | number | null;

export interface SqlDatabase {
  readonly backendName: "d1" | "sqlite";
  all<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParam[]
  ): Promise<T[]>;
  first<T = Record<string, unknown>>(
    sql: string,
    params?: SqlParam[]
  ): Promise<T | null>;
  run(sql: string, params?: SqlParam[]): Promise<void>;
}

class D1SqlDatabase implements SqlDatabase {
  readonly backendName = "d1" as const;
  constructor(private readonly d1: D1Database) {}

  async all<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    const res = await this.d1
      .prepare(sql)
      .bind(...params)
      .all<T>();
    return res.results ?? [];
  }

  async first<T = Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T | null> {
    const row = await this.d1
      .prepare(sql)
      .bind(...params)
      .first<T>();
    return row ?? null;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    await this.d1
      .prepare(sql)
      .bind(...params)
      .run();
  }
}

interface NodeSqliteStatement {
  all(...params: SqlParam[]): unknown[];
  get(...params: SqlParam[]): unknown;
  run(...params: SqlParam[]): unknown;
}

interface NodeSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
}

let nodeSqlitePromise: Promise<SqlDatabase> | null = null;

async function getNodeSqliteDatabase(): Promise<SqlDatabase> {
  if (!nodeSqlitePromise) {
    nodeSqlitePromise = (async () => {
      const sqliteMod = await import(/* @vite-ignore */ "node:sqlite");
      const fsMod = await import(/* @vite-ignore */ "node:fs");
      const pathMod = await import(/* @vite-ignore */ "node:path");
      const dbPath = pathMod.join(process.cwd(), "vince-ledger-local.db");
      const db = new sqliteMod.DatabaseSync(dbPath) as NodeSqliteDatabase;
      const migDir = pathMod.join(process.cwd(), "migrations");
      const migFiles = fsMod
        .readdirSync(migDir)
        .filter((f: string) => f.endsWith(".sql"))
        .sort();
      for (const f of migFiles) {
        try {
          db.exec(fsMod.readFileSync(pathMod.join(migDir, f), "utf8"));
        } catch (err) {
          if (!String(err).includes("duplicate column name")) throw err;
        }
      }

      return {
        backendName: "sqlite" as const,
        async all<T = Record<string, unknown>>(
          sql: string,
          params: SqlParam[] = []
        ): Promise<T[]> {
          return db.prepare(sql).all(...params) as T[];
        },
        async first<T = Record<string, unknown>>(
          sql: string,
          params: SqlParam[] = []
        ): Promise<T | null> {
          const row = db.prepare(sql).get(...params);
          return (row as T | undefined) ?? null;
        },
        async run(sql: string, params: SqlParam[] = []): Promise<void> {
          db.prepare(sql).run(...params);
        },
      };
    })();
  }
  return nodeSqlitePromise;
}

export async function getDb(): Promise<SqlDatabase> {
  const cfEnv = getCfEnv();
  if (cfEnv.DB) {
    return new D1SqlDatabase(cfEnv.DB);
  }
  return getNodeSqliteDatabase();
}

export const DEFAULT_TENANT_ID = "tenant_vince_demo_sme";

/**
 * Ensures the default tenant ("Vince AI Demo SME") and Zoho/Odoo connector records
 * exist on first run.
 */
export async function ensureDefaultTenant(): Promise<string> {
  const db = await getDb();

  const existing = await db.first<{ id: string }>(
    "SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1"
  );
  const tenantId = existing?.id ?? DEFAULT_TENANT_ID;

  if (!existing) {
    await db.run(
      `INSERT OR IGNORE INTO tenants (id, name, country, default_currency)
       VALUES (?, ?, ?, ?)`,
      [tenantId, "Vince AI Demo SME", "AE", "AED"]
    );
  }

  const hasZohoEnv = Boolean(
    getSecret("ZOHO_ACCESS_TOKEN") && getSecret("ZOHO_ORG_ID")
  );
  const hasOdooEnv = Boolean(
    getSecret("ODOO_URL") &&
      getSecret("ODOO_DB") &&
      getSecret("ODOO_USER") &&
      getSecret("ODOO_API_KEY")
  );

  await db.run(
    `INSERT OR IGNORE INTO erp_connections
      (id, tenant_id, provider, display_name, is_active, sandbox_mode, config_json)
     VALUES (?, ?, 'zoho', 'Zoho Books', 1, ?, ?)`,
    [
      `erp_${tenantId}_zoho`,
      tenantId,
      hasZohoEnv ? 0 : 1,
      JSON.stringify({
        regionDomain:
          getSecret("ZOHO_REGION_DOMAIN") || "https://www.zohoapis.com",
        organizationId: getSecret("ZOHO_ORG_ID") || "",
        defaultExpenseAccount: "General Purchases",
      }),
    ]
  );

  await db.run(
    `INSERT OR IGNORE INTO erp_connections
      (id, tenant_id, provider, display_name, is_active, sandbox_mode, config_json)
     VALUES (?, ?, 'odoo', 'Odoo Accounting (account.move)', 0, ?, ?)`,
    [
      `erp_${tenantId}_odoo`,
      tenantId,
      hasOdooEnv ? 0 : 1,
      JSON.stringify({
        url: getSecret("ODOO_URL") || "",
        database: getSecret("ODOO_DB") || "",
        journalCode: "BILL",
      }),
    ]
  );

  return tenantId;
}

export function nowIso(): string {
  return new Date().toISOString();
}
