import { NextResponse } from "next/server";
import { ensureDefaultTenant, getDb } from "@/lib/db";
import { safeJsonParse } from "@/lib/serializers";

interface AuditQueryRow {
  id: string;
  action: string;
  actor: string;
  summary: string;
  diff_json: string | null;
  document_id: string | null;
  created_at: string;
  doc_file_name: string | null;
  doc_status: string | null;
}

export async function GET(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { searchParams } = new URL(request.url);
    const action = searchParams.get("action")?.trim() || "";
    const documentId = searchParams.get("documentId")?.trim() || "";

    const conditions = ["a.tenant_id = ?"];
    const params: string[] = [tenantId];

    if (action) {
      conditions.push("a.action = ?");
      params.push(action);
    }
    if (documentId) {
      conditions.push("a.document_id = ?");
      params.push(documentId);
    }

    const logs = await db.all<AuditQueryRow>(
      `SELECT a.id, a.action, a.actor, a.summary, a.diff_json, a.document_id, a.created_at,
              d.file_name AS doc_file_name, d.status AS doc_status
       FROM audit_logs a
       LEFT JOIN documents d ON d.id = a.document_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY a.created_at DESC
       LIMIT 200`,
      params
    );

    return NextResponse.json({
      logs: logs.map((l) => ({
        id: l.id,
        action: l.action,
        actor: l.actor,
        summary: l.summary,
        diff: safeJsonParse<unknown>(l.diff_json, null),
        documentId: l.document_id,
        document:
          l.document_id && l.doc_file_name
            ? {
                id: l.document_id,
                fileName: l.doc_file_name,
                status: l.doc_status ?? "unknown",
              }
            : null,
        createdAt: l.created_at,
      })),
    });
  } catch (err) {
    console.error("GET /api/audit failed:", err);
    return NextResponse.json(
      { error: "Failed to load audit logs" },
      { status: 500 }
    );
  }
}
