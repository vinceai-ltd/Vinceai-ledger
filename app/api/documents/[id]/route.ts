import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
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
  safeJsonParse,
  serializeDocument,
} from "@/lib/serializers";
import { getStorage } from "@/lib/storage";
import { DraftUpdateSchema, type LineItem } from "@/lib/types";

async function loadSerializedDocument(id: string, tenantId: string) {
  const db = await getDb();
  const doc = await db.first<DbDocumentRow>(
    "SELECT * FROM documents WHERE id = ? AND tenant_id = ?",
    [id, tenantId]
  );
  if (!doc) return null;

  const [extraction, flags, auditLogs, notes] = await Promise.all([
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

  return serializeDocument(doc, extraction, flags, auditLogs, notes);
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const tenantId = await ensureDefaultTenant();
    const { id } = await context.params;
    const document = await loadSerializedDocument(id, tenantId);

    if (!document) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    return NextResponse.json({ document });
  } catch (err) {
    console.error("GET /api/documents/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to load document" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { id } = await context.params;

    const existing = await db.first<DbDocumentRow>(
      "SELECT * FROM documents WHERE id = ? AND tenant_id = ?",
      [id, tenantId]
    );
    if (!existing) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const existingExt = await db.first<DbExtractionRow>(
      "SELECT * FROM extractions WHERE document_id = ?",
      [id]
    );

    const body: unknown = await request.json();
    const parsed = DraftUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Validation failed for draft payload",
          issues: parsed.error.issues,
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const beforeSnapshot = existingExt
      ? {
          language: existingExt.language,
          supplier_name: existingExt.supplier_name,
          supplier_tax_id: existingExt.supplier_tax_id,
          invoice_number: existingExt.invoice_number,
          invoice_date: existingExt.invoice_date,
          due_date: existingExt.due_date,
          currency: existingExt.currency,
          subtotal: existingExt.subtotal,
          tax_amount: existingExt.tax_amount,
          total_amount: existingExt.total_amount,
          line_items: safeJsonParse<LineItem[]>(
            existingExt.line_items_json,
            []
          ),
        }
      : null;

    const glFallback = classifyGlAndTax({
      supplier_name: data.supplier_name,
      currency: data.currency,
      subtotal: data.subtotal,
      tax_amount: data.tax_amount,
      line_items: data.line_items,
    });
    const glAccount = data.gl_account?.trim() || glFallback.glAccount;
    const taxCategory = data.tax_category?.trim() || glFallback.taxCategory;
    const proof = computeVerificationProof({
      subtotal: data.subtotal,
      tax_amount: data.tax_amount,
      total_amount: data.total_amount,
      line_items: data.line_items,
    });
    const sec = scanExtractedSecurity({
      supplier_name: data.supplier_name,
      invoice_number: data.invoice_number,
      line_items: data.line_items,
    });

    const ts = nowIso();
    if (existingExt) {
      await db.run(
        `UPDATE extractions
         SET language = ?, supplier_name = ?, supplier_tax_id = ?, invoice_number = ?,
             invoice_date = ?, due_date = ?, currency = ?, subtotal = ?, tax_amount = ?,
             total_amount = ?, line_items_json = ?, gl_account = ?, tax_category = ?,
             verification_score = ?, security_risk = ?, updated_at = ?
         WHERE document_id = ?`,
        [
          data.language,
          data.supplier_name,
          data.supplier_tax_id,
          data.invoice_number,
          data.invoice_date,
          data.due_date,
          data.currency,
          data.subtotal,
          data.tax_amount,
          data.total_amount,
          JSON.stringify(data.line_items),
          glAccount,
          taxCategory,
          proof.score,
          sec.securityRisk,
          ts,
          id,
        ]
      );
    } else {
      await db.run(
        `INSERT INTO extractions
          (id, document_id, tenant_id, language, supplier_name, supplier_tax_id, invoice_number,
           invoice_date, due_date, currency, subtotal, tax_amount, total_amount, line_items_json,
           confidence_json, model_name, gl_account, tax_category, verification_score,
           security_risk, extracted_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          id,
          tenantId,
          data.language,
          data.supplier_name,
          data.supplier_tax_id,
          data.invoice_number,
          data.invoice_date,
          data.due_date,
          data.currency,
          data.subtotal,
          data.tax_amount,
          data.total_amount,
          JSON.stringify(data.line_items),
          JSON.stringify({ overall: 1, supplier: 1, tax_id: 1, totals: 1 }),
          glAccount,
          taxCategory,
          proof.score,
          sec.securityRisk,
          ts,
          ts,
        ]
      );
    }

    await validateAndSaveFlags({
      documentId: id,
      tenantId,
      sha256: existing.file_hash_sha256,
      supplier_name: data.supplier_name,
      supplier_tax_id: data.supplier_tax_id,
      invoice_number: data.invoice_number,
      invoice_date: data.invoice_date,
      due_date: data.due_date,
      currency: data.currency,
      subtotal: data.subtotal,
      tax_amount: data.tax_amount,
      total_amount: data.total_amount,
      line_items: data.line_items,
    });

    const nextStatus = existing.status === "synced" ? "synced" : "needs_review";
    const nextOverride =
      typeof data.override_warnings === "boolean"
        ? data.override_warnings
          ? 1
          : 0
        : existing.override_warnings;

    await db.run(
      `UPDATE documents
       SET status = ?, error_message = NULL, override_warnings = ?, updated_at = ?
       WHERE id = ?`,
      [nextStatus, nextOverride, ts, id]
    );

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "EDIT_DRAFT",
      summary: `Updated draft fields for "${existing.file_name}" and re-ran deterministic validation`,
      diff: {
        before: beforeSnapshot,
        after: {
          language: data.language,
          supplier_name: data.supplier_name,
          supplier_tax_id: data.supplier_tax_id,
          invoice_number: data.invoice_number,
          invoice_date: data.invoice_date,
          due_date: data.due_date,
          currency: data.currency,
          subtotal: data.subtotal,
          tax_amount: data.tax_amount,
          total_amount: data.total_amount,
          line_items: data.line_items,
        },
      },
    });

    const document = await loadSerializedDocument(id, tenantId);
    return NextResponse.json({ document });
  } catch (err) {
    console.error("PATCH /api/documents/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to save draft" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { id } = await context.params;

    const existing = await db.first<DbDocumentRow>(
      "SELECT * FROM documents WHERE id = ? AND tenant_id = ?",
      [id, tenantId]
    );

    if (!existing) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    await recordAuditLog({
      tenantId,
      documentId: null,
      action: "DELETE",
      summary: `Deleted document "${existing.file_name}" (${id})`,
      diff: {
        deletedDocumentId: id,
        fileName: existing.file_name,
        sha256: existing.file_hash_sha256,
      },
    });

    await db.run("DELETE FROM documents WHERE id = ? AND tenant_id = ?", [
      id,
      tenantId,
    ]);
    await getStorage().delete(existing.storage_key);

    return NextResponse.json({ deleted: true, id });
  } catch (err) {
    console.error("DELETE /api/documents/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to delete document" },
      { status: 500 }
    );
  }
}
