import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { getSecret } from "@/lib/cf-env";
import { getErpConnector, type ErpProvider } from "@/lib/connectors";
import { decryptCredentialsJson } from "@/lib/crypto";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import { validateAndSaveFlags } from "@/lib/reconcile";
import {
  type DbAuditLogRow,
  type DbDocumentRow,
  type DbExtractionRow,
  type DbValidationFlagRow,
  safeJsonParse,
  serializeDocument,
} from "@/lib/serializers";
import { SyncRequestSchema, type LineItem } from "@/lib/types";

interface ErpConnectionRow {
  id: string;
  provider: string;
  is_active: number;
  sandbox_mode: number;
  config_json: string;
  encrypted_credentials: string | null;
}

async function loadDocumentBundle(id: string) {
  const db = await getDb();
  const [doc, ext, flags, logs] = await Promise.all([
    db.first<DbDocumentRow>("SELECT * FROM documents WHERE id = ?", [id]),
    db.first<DbExtractionRow>(
      "SELECT * FROM extractions WHERE document_id = ?",
      [id]
    ),
    db.all<DbValidationFlagRow>(
      "SELECT * FROM validation_flags WHERE document_id = ? ORDER BY created_at ASC",
      [id]
    ),
    db.all<DbAuditLogRow>(
      "SELECT * FROM audit_logs WHERE document_id = ? ORDER BY created_at DESC LIMIT 50",
      [id]
    ),
  ]);
  return serializeDocument(doc!, ext, flags, logs);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const tenantId = await ensureDefaultTenant();
  const db = await getDb();
  const { id } = await context.params;

  try {
    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = SyncRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid sync request payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const doc = await db.first<DbDocumentRow>(
      "SELECT * FROM documents WHERE id = ? AND tenant_id = ?",
      [id, tenantId]
    );
    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const ext = await db.first<DbExtractionRow>(
      "SELECT * FROM extractions WHERE document_id = ?",
      [id]
    );
    if (!ext) {
      return NextResponse.json(
        { error: "Document has no extracted data. Run AI extraction first." },
        { status: 400 }
      );
    }

    const lineItems = safeJsonParse<LineItem[]>(ext.line_items_json, []);

    const flags = await validateAndSaveFlags({
      documentId: id,
      tenantId,
      sha256: doc.file_hash_sha256,
      supplier_name: ext.supplier_name,
      supplier_tax_id: ext.supplier_tax_id,
      invoice_number: ext.invoice_number,
      invoice_date: ext.invoice_date,
      due_date: ext.due_date,
      currency: ext.currency,
      subtotal: ext.subtotal,
      tax_amount: ext.tax_amount,
      total_amount: ext.total_amount,
      line_items: lineItems,
    });

    const overrideWarnings =
      parsed.data.override_warnings ?? Boolean(doc.override_warnings);
    const errorFlags = flags.filter((f) => f.severity === "error");

    if (errorFlags.length > 0 && !overrideWarnings) {
      return NextResponse.json(
        {
          error:
            "Approval blocked by unresolved validation errors. Fix the flagged fields or check 'Override warning' to proceed.",
          errorFlags,
        },
        { status: 422 }
      );
    }

    if (flags.length > 0 && overrideWarnings) {
      await db.run(
        "UPDATE validation_flags SET resolved = 1 WHERE document_id = ?",
        [id]
      );
      await recordAuditLog({
        tenantId,
        documentId: id,
        action: "OVERRIDE",
        summary: `Operator overrode ${flags.length} validation flag(s) for "${doc.file_name}"`,
        diff: { overriddenFlags: flags },
      });
    }

    await db.run(
      `UPDATE documents
       SET status = 'approved', override_warnings = ?, error_message = NULL, updated_at = ?
       WHERE id = ?`,
      [overrideWarnings ? 1 : 0, nowIso(), id]
    );

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "APPROVE",
      summary: `Approved invoice #${ext.invoice_number} (${ext.supplier_name}, ${ext.currency} ${ext.total_amount.toFixed(2)})`,
      diff: {
        invoiceNumber: ext.invoice_number,
        supplierName: ext.supplier_name,
        totalAmount: ext.total_amount,
        overrideWarnings,
      },
    });

    if (parsed.data.approve_only) {
      return NextResponse.json({
        document: await loadDocumentBundle(id),
        syncResult: null,
      });
    }

    const connections = await db.all<ErpConnectionRow>(
      "SELECT * FROM erp_connections WHERE tenant_id = ?",
      [tenantId]
    );
    const requestedProvider = parsed.data.provider;
    const connection = requestedProvider
      ? connections.find((c) => c.provider === requestedProvider)
      : connections.find((c) => c.is_active === 1) ?? connections[0];

    const provider = (connection?.provider ??
      requestedProvider ??
      "zoho") as ErpProvider;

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
        } catch (err) {
          console.warn("Failed to decrypt stored ERP credentials:", err);
        }
      }
    }

    const sandboxMode = connection ? connection.sandbox_mode === 1 : true;
    const connector = getErpConnector(provider);

    const syncResult = await connector.syncBill(
      {
        documentId: doc.id,
        sha256: doc.file_hash_sha256,
        supplierName: ext.supplier_name,
        supplierTaxId: ext.supplier_tax_id,
        invoiceNumber: ext.invoice_number,
        invoiceDate: ext.invoice_date,
        dueDate: ext.due_date,
        currency: ext.currency,
        subtotal: ext.subtotal,
        taxAmount: ext.tax_amount,
        totalAmount: ext.total_amount,
        lineItems,
        language: ext.language,
      },
      { sandboxMode, config }
    );

    const ts = nowIso();
    await db.run(
      `UPDATE documents
       SET status = 'synced', erp_provider = ?, erp_external_id = ?,
           erp_sync_payload = ?, synced_at = ?, error_message = NULL, updated_at = ?
       WHERE id = ?`,
      [
        provider,
        syncResult.externalId,
        JSON.stringify({
          mode: syncResult.mode,
          payload: syncResult.payload,
          response: syncResult.response,
        }),
        ts,
        ts,
        id,
      ]
    );

    if (connection) {
      await db.run(
        `UPDATE erp_connections SET last_sync_at = ?, last_status = ?, updated_at = ? WHERE id = ?`,
        [ts, `Synced (${syncResult.mode})`, ts, connection.id]
      );
    }

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "ERP_SYNC",
      summary: `Synced to ${provider.toUpperCase()} (${syncResult.mode}) -> External ID: ${syncResult.externalId}`,
      diff: syncResult,
    });

    return NextResponse.json({
      document: await loadDocumentBundle(id),
      syncResult,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "ERP synchronization failed";
    console.error("POST /api/documents/[id]/sync failed:", err);

    await db
      .run(
        `UPDATE documents SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`,
        [message, nowIso(), id]
      )
      .catch(() => {});

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "ERP_SYNC_FAILED",
      summary: `ERP sync failed: ${message}`,
      diff: { error: message },
    }).catch(() => {});

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
