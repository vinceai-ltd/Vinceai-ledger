import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { getSecret } from "@/lib/cf-env";
import { getErpConnector } from "@/lib/connectors";
import { encryptCredentialsJson } from "@/lib/crypto";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import { safeJsonParse } from "@/lib/serializers";
import { ErpSettingsUpdateSchema } from "@/lib/types";

interface ErpConnectionRow {
  id: string;
  provider: string;
  display_name: string;
  is_active: number;
  sandbox_mode: number;
  config_json: string;
  encrypted_credentials: string | null;
  last_tested_at: string | null;
  last_status: string | null;
  last_sync_at: string | null;
}

export async function GET() {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();

    const connections = await db.all<ErpConnectionRow>(
      "SELECT * FROM erp_connections WHERE tenant_id = ? ORDER BY provider ASC",
      [tenantId]
    );

    const formatted = connections.map((c) => {
      const connector = getErpConnector(c.provider as "zoho" | "odoo");
      return {
        id: c.id,
        provider: c.provider as "zoho" | "odoo",
        displayName: c.display_name,
        isActive: c.is_active === 1,
        sandboxMode: c.sandbox_mode === 1,
        hasEnvCredentials: connector.hasLiveCredentials(),
        hasStoredCredentials: Boolean(c.encrypted_credentials),
        config: safeJsonParse<Record<string, unknown>>(c.config_json, {}),
        lastTestedAt: c.last_tested_at,
        lastStatus: c.last_status,
        lastSyncAt: c.last_sync_at,
      };
    });

    return NextResponse.json({
      connections: formatted,
      envStatus: {
        geminiConfigured: Boolean(getSecret("GEMINI_API_KEY")),
        encryptionConfigured: Boolean(getSecret("ENCRYPTION_KEY")),
        zohoConfigured: Boolean(
          getSecret("ZOHO_ACCESS_TOKEN") && getSecret("ZOHO_ORG_ID")
        ),
        odooConfigured: Boolean(
          getSecret("ODOO_URL") &&
            getSecret("ODOO_DB") &&
            getSecret("ODOO_USER") &&
            getSecret("ODOO_API_KEY")
        ),
      },
    });
  } catch (err) {
    console.error("GET /api/erp/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to load ERP settings" },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const body: unknown = await request.json();
    const parsed = ErpSettingsUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid ERP settings payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { activeProvider, zoho, odoo } = parsed.data;
    const encKey = getSecret("ENCRYPTION_KEY");
    const ts = nowIso();

    let zohoEncrypted: string | undefined;
    if (zoho.accessToken && zoho.accessToken.trim()) {
      if (!encKey) {
        return NextResponse.json(
          {
            error:
              "ENCRYPTION_KEY is not configured; cannot encrypt Zoho access token.",
          },
          { status: 400 }
        );
      }
      zohoEncrypted = await encryptCredentialsJson(
        { accessToken: zoho.accessToken.trim() },
        encKey
      );
    }

    let odooEncrypted: string | undefined;
    if (
      (odoo.username && odoo.username.trim()) ||
      (odoo.apiKey && odoo.apiKey.trim())
    ) {
      if (!encKey) {
        return NextResponse.json(
          {
            error:
              "ENCRYPTION_KEY is not configured; cannot encrypt Odoo credentials.",
          },
          { status: 400 }
        );
      }
      odooEncrypted = await encryptCredentialsJson(
        {
          username: odoo.username?.trim() || "",
          apiKey: odoo.apiKey?.trim() || "",
        },
        encKey
      );
    }

    await db.run(
      `UPDATE erp_connections
       SET is_active = ?, sandbox_mode = ?, config_json = ?,
           encrypted_credentials = COALESCE(?, encrypted_credentials),
           updated_at = ?
       WHERE tenant_id = ? AND provider = 'zoho'`,
      [
        activeProvider === "zoho" ? 1 : 0,
        zoho.sandboxMode ? 1 : 0,
        JSON.stringify({
          regionDomain: zoho.regionDomain || "https://www.zohoapis.com",
          organizationId: zoho.organizationId || "",
          defaultExpenseAccount:
            zoho.defaultExpenseAccount || "General Purchases",
        }),
        zohoEncrypted ?? null,
        ts,
        tenantId,
      ]
    );

    await db.run(
      `UPDATE erp_connections
       SET is_active = ?, sandbox_mode = ?, config_json = ?,
           encrypted_credentials = COALESCE(?, encrypted_credentials),
           updated_at = ?
       WHERE tenant_id = ? AND provider = 'odoo'`,
      [
        activeProvider === "odoo" ? 1 : 0,
        odoo.sandboxMode ? 1 : 0,
        JSON.stringify({
          url: odoo.url || "",
          database: odoo.database || "",
          journalCode: odoo.journalCode || "BILL",
        }),
        odooEncrypted ?? null,
        ts,
        tenantId,
      ]
    );

    await recordAuditLog({
      tenantId,
      action: "ERP_CONFIG",
      summary: `Updated ERP connector settings (active provider: ${activeProvider.toUpperCase()})`,
      diff: {
        activeProvider,
        zoho: {
          sandboxMode: zoho.sandboxMode,
          regionDomain: zoho.regionDomain,
          organizationId: zoho.organizationId,
          updatedEncryptedToken: Boolean(zohoEncrypted),
        },
        odoo: {
          sandboxMode: odoo.sandboxMode,
          url: odoo.url,
          database: odoo.database,
          updatedEncryptedCredentials: Boolean(odooEncrypted),
        },
      },
    });

    return GET();
  } catch (err) {
    console.error("PUT /api/erp/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to update ERP settings" },
      { status: 500 }
    );
  }
}
