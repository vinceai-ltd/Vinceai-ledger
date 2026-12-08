import { NextResponse } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit";
import { evaluateAutopilotEligibility } from "@/lib/autopilot";
import { getSecret } from "@/lib/cf-env";
import { getErpConnector, type ErpProvider } from "@/lib/connectors";
import { decryptCredentialsJson } from "@/lib/crypto";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import { validateAndSaveFlags } from "@/lib/reconcile";
import {
  type DbDocumentRow,
  type DbExtractionRow,
  safeJsonParse,
} from "@/lib/serializers";
import type { ConfidenceScores, LineItem } from "@/lib/types";

const AutopilotRequestSchema = z.object({
  minConfidence: z.number().min(0.5).max(1).optional().default(0.85),
  documentIds: z.array(z.string()).optional(),
});

interface ErpConnectionRow {
  id: string;
  provider: string;
  is_active: number;
  sandbox_mode: number;
  config_json: string;
  encrypted_credentials: string | null;
}

export async function POST(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = AutopilotRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid autopilot parameters", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { minConfidence, documentIds } = parsed.data;

    const docs = await db.all<DbDocumentRow>(
      `SELECT * FROM documents
       WHERE tenant_id = ? AND status = 'needs_review'
       ORDER BY created_at ASC`,
      [tenantId]
    );

    const targetDocs =
      documentIds && documentIds.length > 0
        ? docs.filter((d) => documentIds.includes(d.id))
        : docs;

    const connections = await db.all<ErpConnectionRow>(
      "SELECT * FROM erp_connections WHERE tenant_id = ?",
      [tenantId]
    );
    const activeConn =
      connections.find((c) => c.is_active === 1) ?? connections[0];
    const provider = (activeConn?.provider ?? "zoho") as ErpProvider;

    let config = safeJsonParse<Record<string, unknown>>(
      activeConn?.config_json,
      {}
    );
    if (activeConn?.encrypted_credentials) {
      const encKey = getSecret("ENCRYPTION_KEY");
      if (encKey) {
        try {
          const decrypted = await decryptCredentialsJson(
            activeConn.encrypted_credentials,
            encKey
          );
          config = { ...config, ...decrypted };
        } catch {
          // fallback to env/config
        }
      }
    }

    const sandboxMode = activeConn ? activeConn.sandbox_mode === 1 : true;
    const connector = getErpConnector(provider);

    const synced: Array<{
      id: string;
      fileName: string;
      externalId: string;
      mode: string;
    }> = [];
    const held: Array<{ id: string; fileName: string; reason: string }> = [];

    for (const doc of targetDocs) {
      const ext = await db.first<DbExtractionRow>(
        "SELECT * FROM extractions WHERE document_id = ?",
        [doc.id]
      );
      if (!ext) {
        held.push({
          id: doc.id,
          fileName: doc.file_name,
          reason: "No extraction data available.",
        });
        continue;
      }

      const lineItems = safeJsonParse<LineItem[]>(ext.line_items_json, []);
      const confidence = safeJsonParse<ConfidenceScores | null>(
        ext.confidence_json,
        null
      );

      const flags = await validateAndSaveFlags({
        documentId: doc.id,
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

      const decision = evaluateAutopilotEligibility({
        status: doc.status,
        flags,
        confidence,
        minConfidence,
      });

      if (!decision.eligible) {
        held.push({
          id: doc.id,
          fileName: doc.file_name,
          reason: decision.reason,
        });
        continue;
      }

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
            autopilot: true,
            payload: syncResult.payload,
            response: syncResult.response,
          }),
          ts,
          ts,
          doc.id,
        ]
      );

      if (activeConn) {
        await db.run(
          `UPDATE erp_connections SET last_sync_at = ?, last_status = ?, updated_at = ? WHERE id = ?`,
          [ts, `Autopilot Synced (${syncResult.mode})`, ts, activeConn.id]
        );
      }

      await recordAuditLog({
        tenantId,
        documentId: doc.id,
        action: "APPROVE",
        actor: "autopilot_engine",
        summary: `Autopilot zero-touch approved #${ext.invoice_number} (${ext.supplier_name}, ${ext.currency} ${ext.total_amount.toFixed(2)})`,
        diff: {
          minConfidence,
          confidence: confidence?.overall ?? null,
        },
      });

      await recordAuditLog({
        tenantId,
        documentId: doc.id,
        action: "ERP_SYNC",
        actor: "autopilot_engine",
        summary: `Autopilot posted to ${provider.toUpperCase()} (${syncResult.mode}) -> ${syncResult.externalId}`,
        diff: syncResult,
      });

      synced.push({
        id: doc.id,
        fileName: doc.file_name,
        externalId: syncResult.externalId,
        mode: syncResult.mode,
      });
    }

    return NextResponse.json({
      evaluated: targetDocs.length,
      syncedCount: synced.length,
      heldCount: held.length,
      synced,
      held,
    });
  } catch (err) {
    console.error("POST /api/autopilot failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Autopilot execution failed",
      },
      { status: 500 }
    );
  }
}
