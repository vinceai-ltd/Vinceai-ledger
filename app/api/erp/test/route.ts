import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { getSecret } from "@/lib/cf-env";
import { getErpConnector } from "@/lib/connectors";
import { decryptCredentialsJson } from "@/lib/crypto";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import { safeJsonParse } from "@/lib/serializers";
import { ErpTestSchema } from "@/lib/types";

export async function POST(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const body: unknown = await request.json();
    const parsed = ErpTestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid provider", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { provider } = parsed.data;
    const connection = await db.first<{
      id: string;
      config_json: string;
      encrypted_credentials: string | null;
    }>(
      "SELECT id, config_json, encrypted_credentials FROM erp_connections WHERE tenant_id = ? AND provider = ?",
      [tenantId, provider]
    );

    let config = safeJsonParse<Record<string, unknown>>(
      connection?.config_json,
      {}
    );
    if (connection?.encrypted_credentials) {
      const encKey = getSecret("ENCRYPTION_KEY");
      if (encKey) {
        try {
          const decrypted = await decryptCredentialsJson(
            connection.encrypted_credentials,
            encKey
          );
          config = { ...config, ...decrypted };
        } catch {
          // ignore if key rotated
        }
      }
    }

    const connector = getErpConnector(provider);
    const result = await connector.testConnection(config);

    if (connection) {
      const ts = nowIso();
      await db.run(
        `UPDATE erp_connections SET last_tested_at = ?, last_status = ?, updated_at = ? WHERE id = ?`,
        [
          ts,
          result.ok ? `OK (${result.mode})` : `Error: ${result.message}`,
          ts,
          connection.id,
        ]
      );
    }

    await recordAuditLog({
      tenantId,
      action: "ERP_CONFIG",
      summary: `Tested ${provider.toUpperCase()} connection: ${result.ok ? "OK" : "FAILED"} (${result.mode})`,
      diff: result,
    });

    return NextResponse.json({ result });
  } catch (err) {
    console.error("POST /api/erp/test failed:", err);
    return NextResponse.json(
      { error: "Failed to test ERP connection" },
      { status: 500 }
    );
  }
}
