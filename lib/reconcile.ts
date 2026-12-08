import { getDb, nowIso } from "./db";
import { scanExtractedSecurity } from "./intelligence";
import type { LineItem, ValidationIssue } from "./types";
import { normalizeTaxId, runDeterministicValidators } from "./validators";

export interface ValidateDocumentParams {
  documentId: string;
  tenantId: string;
  sha256: string;
  supplier_name: string;
  supplier_tax_id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_items: LineItem[];
}

/**
 * Queries D1/SQLite for SHA-256 and (supplier_tax_id, invoice_number) duplicates,
 * executes deterministic validators, and persists fresh validation_flags rows.
 */
export async function validateAndSaveFlags(
  params: ValidateDocumentParams
): Promise<ValidationIssue[]> {
  const db = await getDb();

  const shaMatch = await db.first<{ id: string }>(
    `SELECT id FROM documents
     WHERE tenant_id = ? AND file_hash_sha256 = ? AND id != ?
     LIMIT 1`,
    [params.tenantId, params.sha256, params.documentId]
  );

  const cleanTaxId = normalizeTaxId(params.supplier_tax_id);
  const cleanInvNo = params.invoice_number.trim().toLowerCase();

  let invoiceMatchId: string | null = null;
  if (cleanTaxId && cleanInvNo) {
    const candidates = await db.all<{
      id: string;
      supplier_tax_id: string;
      invoice_number: string;
    }>(
      `SELECT d.id, e.supplier_tax_id, e.invoice_number
       FROM documents d
       INNER JOIN extractions e ON e.document_id = d.id
       WHERE d.tenant_id = ? AND d.id != ? AND d.status IN ('approved', 'synced')`,
      [params.tenantId, params.documentId]
    );

    const match = candidates.find(
      (c) =>
        normalizeTaxId(c.supplier_tax_id) === cleanTaxId &&
        c.invoice_number.trim().toLowerCase() === cleanInvNo
    );
    invoiceMatchId = match?.id ?? null;
  }

  const issues = runDeterministicValidators({
    supplier_name: params.supplier_name,
    supplier_tax_id: params.supplier_tax_id,
    invoice_number: params.invoice_number,
    invoice_date: params.invoice_date,
    due_date: params.due_date,
    currency: params.currency,
    subtotal: params.subtotal,
    tax_amount: params.tax_amount,
    total_amount: params.total_amount,
    line_items: params.line_items,
    duplicateContext: {
      hasDuplicateFileHash: Boolean(shaMatch),
      duplicateFileDocumentId: shaMatch?.id ?? null,
      hasDuplicateInvoice: Boolean(invoiceMatchId),
      duplicateInvoiceDocumentId: invoiceMatchId,
    },
  });

  const sec = scanExtractedSecurity({
    supplier_name: params.supplier_name,
    invoice_number: params.invoice_number,
    line_items: params.line_items,
  });
  for (const alert of sec.alerts) {
    issues.push({
      code: "SECURITY_ALERT",
      severity: sec.securityRisk === "high" ? "error" : "warning",
      field: "line_items",
      message: alert,
    });
  }

  await db.run("DELETE FROM validation_flags WHERE document_id = ?", [
    params.documentId,
  ]);

  const ts = nowIso();
  for (const issue of issues) {
    await db.run(
      `INSERT INTO validation_flags (id, document_id, code, severity, field, message, resolved, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      [
        crypto.randomUUID(),
        params.documentId,
        issue.code,
        issue.severity,
        issue.field,
        issue.message,
        ts,
      ]
    );
  }

  return issues;
}
