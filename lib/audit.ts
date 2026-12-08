import { getDb, nowIso } from "./db";

export type AuditAction =
  | "UPLOAD"
  | "EXTRACT"
  | "EDIT_DRAFT"
  | "OVERRIDE"
  | "APPROVE"
  | "ERP_SYNC"
  | "ERP_SYNC_FAILED"
  | "ERP_CONFIG"
  | "DELETE";

export async function recordAuditLog(params: {
  tenantId: string;
  documentId?: string | null;
  action: AuditAction;
  actor?: string;
  summary: string;
  diff?: unknown;
}): Promise<void> {
  const db = await getDb();
  await db.run(
    `INSERT INTO audit_logs (id, tenant_id, document_id, action, actor, summary, diff_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      params.tenantId,
      params.documentId ?? null,
      params.action,
      params.actor ?? "finance_operator",
      params.summary,
      params.diff !== undefined ? JSON.stringify(params.diff) : null,
      nowIso(),
    ]
  );
}
