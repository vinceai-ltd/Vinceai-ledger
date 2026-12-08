import type { ConfidenceScores, LineItem } from "./types";

export interface DbDocumentRow {
  id: string;
  tenant_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  file_hash_sha256: string;
  storage_key: string;
  status: string;
  override_warnings: number;
  error_message: string | null;
  erp_provider: string | null;
  erp_external_id: string | null;
  erp_sync_payload: string | null;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbExtractionRow {
  id: string;
  document_id: string;
  tenant_id: string;
  language: string;
  supplier_name: string;
  supplier_tax_id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_items_json: string;
  confidence_json: string;
  raw_model_json: string | null;
  model_name: string;
  gl_account?: string;
  tax_category?: string;
  extraction_latency_ms?: number | null;
  verification_score?: number;
  security_risk?: string;
  extracted_at: string;
  updated_at: string;
}

export interface DbValidationFlagRow {
  id: string;
  document_id: string;
  code: string;
  severity: string;
  field: string | null;
  message: string;
  resolved: number;
  created_at: string;
}

export interface DbAuditLogRow {
  id: string;
  tenant_id: string;
  document_id: string | null;
  action: string;
  actor: string;
  summary: string;
  diff_json: string | null;
  created_at: string;
}

export interface DbDocumentNoteRow {
  id: string;
  document_id: string;
  tenant_id: string;
  author: string;
  note: string;
  created_at: string;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function serializeDocument(
  doc: DbDocumentRow,
  extraction: DbExtractionRow | null,
  validationFlags: DbValidationFlagRow[],
  auditLogs?: DbAuditLogRow[],
  notes?: DbDocumentNoteRow[]
) {
  const lineItems = extraction
    ? safeJsonParse<LineItem[]>(extraction.line_items_json, [])
    : [];
  const confidenceScores = extraction
    ? safeJsonParse<ConfidenceScores>(extraction.confidence_json, {
        overall: 0,
        supplier: 0,
        tax_id: 0,
        totals: 0,
      })
    : null;

  return {
    id: doc.id,
    tenantId: doc.tenant_id,
    fileName: doc.file_name,
    mimeType: doc.mime_type,
    fileSize: doc.file_size,
    sha256: doc.file_hash_sha256,
    status: doc.status,
    overrideWarnings: Boolean(doc.override_warnings),
    errorMessage: doc.error_message,
    erpProvider: doc.erp_provider,
    erpExternalId: doc.erp_external_id,
    erpSyncPayload: safeJsonParse<Record<string, unknown> | null>(
      doc.erp_sync_payload,
      null
    ),
    syncedAt: doc.synced_at,
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    extraction: extraction
      ? {
          id: extraction.id,
          language: extraction.language as "en" | "ar" | "bilingual",
          supplier_name: extraction.supplier_name,
          supplier_tax_id: extraction.supplier_tax_id,
          invoice_number: extraction.invoice_number,
          invoice_date: extraction.invoice_date,
          due_date: extraction.due_date,
          currency: extraction.currency,
          subtotal: extraction.subtotal,
          tax_amount: extraction.tax_amount,
          total_amount: extraction.total_amount,
          line_items: lineItems,
          confidence_scores: confidenceScores,
          modelName: extraction.model_name,
          gl_account: extraction.gl_account ?? "General Purchases",
          tax_category: extraction.tax_category ?? "STANDARD",
          extraction_latency_ms: extraction.extraction_latency_ms ?? null,
          verification_score: extraction.verification_score ?? 1,
          security_risk: (extraction.security_risk ?? "low") as
            | "low"
            | "medium"
            | "high",
          extractedAt: extraction.extracted_at,
          updatedAt: extraction.updated_at,
        }
      : null,
    validationFlags: validationFlags.map((f) => ({
      id: f.id,
      code: f.code,
      severity: f.severity as "error" | "warning",
      field: f.field,
      message: f.message,
      resolved: Boolean(f.resolved),
      createdAt: f.created_at,
    })),
    ...(auditLogs
      ? {
          auditLogs: auditLogs.map((a) => ({
            id: a.id,
            action: a.action,
            actor: a.actor,
            summary: a.summary,
            diff: safeJsonParse<unknown>(a.diff_json, null),
            createdAt: a.created_at,
          })),
        }
      : {}),
    ...(notes
      ? {
          notes: notes.map((n) => ({
            id: n.id,
            author: n.author,
            note: n.note,
            createdAt: n.created_at,
          })),
        }
      : {}),
  };
}
