import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import { extractInvoiceWithGemini } from "@/lib/extractor";
import {
  classifyGlAndTax,
  computeVerificationProof,
  scanExtractedSecurity,
} from "@/lib/intelligence";
import { validateAndSaveFlags } from "@/lib/reconcile";
import {
  type DbAuditLogRow,
  type DbDocumentNoteRow,
  type DbDocumentRow,
  type DbExtractionRow,
  type DbValidationFlagRow,
  serializeDocument,
} from "@/lib/serializers";
import { getStorage } from "@/lib/storage";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const tenantId = await ensureDefaultTenant();
  const db = await getDb();
  const { id } = await context.params;

  const doc = await db.first<DbDocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND tenant_id = ?",
    [id, tenantId]
  );

  if (!doc) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  try {
    await db.run(
      `UPDATE documents SET status = 'processing', error_message = NULL, updated_at = ? WHERE id = ?`,
      [nowIso(), id]
    );

    const storage = getStorage();
    const fileBytes = await storage.get(doc.storage_key);

    const { output, rawJson, modelName, latencyMs } =
      await extractInvoiceWithGemini(fileBytes, doc.mime_type);

    const gl = classifyGlAndTax({
      supplier_name: output.supplier_name,
      currency: output.currency,
      subtotal: output.subtotal,
      tax_amount: output.tax_amount,
      line_items: output.line_items,
    });
    const proof = computeVerificationProof({
      subtotal: output.subtotal,
      tax_amount: output.tax_amount,
      total_amount: output.total_amount,
      line_items: output.line_items,
    });
    const sec = scanExtractedSecurity({
      supplier_name: output.supplier_name,
      invoice_number: output.invoice_number,
      line_items: output.line_items,
    });

    const ts = nowIso();
    const existingExt = await db.first<{ id: string }>(
      "SELECT id FROM extractions WHERE document_id = ?",
      [id]
    );

    if (existingExt) {
      await db.run(
        `UPDATE extractions
         SET language = ?, supplier_name = ?, supplier_tax_id = ?, invoice_number = ?,
             invoice_date = ?, due_date = ?, currency = ?, subtotal = ?, tax_amount = ?,
             total_amount = ?, line_items_json = ?, confidence_json = ?, raw_model_json = ?,
             model_name = ?, gl_account = ?, tax_category = ?, extraction_latency_ms = ?,
             verification_score = ?, security_risk = ?, extracted_at = ?, updated_at = ?
         WHERE document_id = ?`,
        [
          output.language,
          output.supplier_name,
          output.supplier_tax_id,
          output.invoice_number,
          output.invoice_date,
          output.due_date,
          output.currency,
          output.subtotal,
          output.tax_amount,
          output.total_amount,
          JSON.stringify(output.line_items),
          JSON.stringify(output.confidence_scores),
          rawJson,
          modelName,
          gl.glAccount,
          gl.taxCategory,
          latencyMs,
          proof.score,
          sec.securityRisk,
          ts,
          ts,
          id,
        ]
      );
    } else {
      await db.run(
        `INSERT INTO extractions
          (id, document_id, tenant_id, language, supplier_name, supplier_tax_id, invoice_number,
           invoice_date, due_date, currency, subtotal, tax_amount, total_amount, line_items_json,
           confidence_json, raw_model_json, model_name, gl_account, tax_category,
           extraction_latency_ms, verification_score, security_risk, extracted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          id,
          tenantId,
          output.language,
          output.supplier_name,
          output.supplier_tax_id,
          output.invoice_number,
          output.invoice_date,
          output.due_date,
          output.currency,
          output.subtotal,
          output.tax_amount,
          output.total_amount,
          JSON.stringify(output.line_items),
          JSON.stringify(output.confidence_scores),
          rawJson,
          modelName,
          gl.glAccount,
          gl.taxCategory,
          latencyMs,
          proof.score,
          sec.securityRisk,
          ts,
          ts,
        ]
      );
    }

    const flags = await validateAndSaveFlags({
      documentId: id,
      tenantId,
      sha256: doc.file_hash_sha256,
      supplier_name: output.supplier_name,
      supplier_tax_id: output.supplier_tax_id,
      invoice_number: output.invoice_number,
      invoice_date: output.invoice_date,
      due_date: output.due_date,
      currency: output.currency,
      subtotal: output.subtotal,
      tax_amount: output.tax_amount,
      total_amount: output.total_amount,
      line_items: output.line_items,
    });

    await db.run(
      `UPDATE documents SET status = 'needs_review', error_message = NULL, updated_at = ? WHERE id = ?`,
      [nowIso(), id]
    );

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "EXTRACT",
      summary: `Extracted via ${modelName} in ${latencyMs}ms: ${output.supplier_name || "Unknown"} (${output.currency} ${output.total_amount.toFixed(2)}), GL=${gl.glAccount}, proof=${Math.round(proof.score * 100)}%, ${flags.length} flag(s)`,
      diff: {
        modelName,
        latencyMs,
        glAccount: gl.glAccount,
        taxCategory: gl.taxCategory,
        verificationProof: proof,
        securityRisk: sec.securityRisk,
        extraction: output,
        validationFlags: flags,
      },
    });

    const [updatedDoc, updatedExt, updatedFlags, auditLogs, notes] =
      await Promise.all([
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
        db.all<DbDocumentNoteRow>(
          "SELECT * FROM document_notes WHERE document_id = ? ORDER BY created_at DESC LIMIT 50",
          [id]
        ),
      ]);

    return NextResponse.json({
      document: serializeDocument(
        updatedDoc!,
        updatedExt,
        updatedFlags,
        auditLogs,
        notes
      ),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "AI extraction failed";
    console.error("POST /api/documents/[id]/extract failed:", err);

    await db.run(
      `UPDATE documents SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`,
      [message, nowIso(), id]
    );

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "EXTRACT",
      summary: `Extraction failed for "${doc.file_name}": ${message}`,
      diff: { error: message },
    });

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
