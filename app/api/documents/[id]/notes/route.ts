import { NextResponse } from "next/server";
import { z } from "zod";
import { recordAuditLog } from "@/lib/audit";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";

const NoteCreateSchema = z.object({
  note: z.string().trim().min(1, "Note cannot be empty").max(1000),
  author: z.string().trim().min(1).max(80).optional().default("finance_operator"),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { id } = await context.params;

    const doc = await db.first<{ id: string; file_name: string }>(
      "SELECT id, file_name FROM documents WHERE id = ? AND tenant_id = ?",
      [id, tenantId]
    );
    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const body: unknown = await request.json();
    const parsed = NoteCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid note payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const noteId = crypto.randomUUID();
    const ts = nowIso();
    await db.run(
      `INSERT INTO document_notes (id, document_id, tenant_id, author, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [noteId, id, tenantId, parsed.data.author, parsed.data.note, ts]
    );

    await recordAuditLog({
      tenantId,
      documentId: id,
      action: "EDIT_DRAFT",
      actor: parsed.data.author,
      summary: `Added review note on "${doc.file_name}": ${parsed.data.note.slice(0, 100)}`,
      diff: { noteId, note: parsed.data.note },
    });

    return NextResponse.json(
      {
        note: {
          id: noteId,
          author: parsed.data.author,
          note: parsed.data.note,
          createdAt: ts,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/documents/[id]/notes failed:", err);
    return NextResponse.json(
      { error: "Failed to save note" },
      { status: 500 }
    );
  }
}
