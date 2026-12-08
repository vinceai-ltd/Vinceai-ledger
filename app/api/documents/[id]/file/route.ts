import { NextResponse } from "next/server";
import { ensureDefaultTenant, getDb } from "@/lib/db";
import { getStorage } from "@/lib/storage";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { id } = await context.params;

    const doc = await db.first<{
      file_name: string;
      mime_type: string;
      storage_key: string;
    }>(
      "SELECT file_name, mime_type, storage_key FROM documents WHERE id = ? AND tenant_id = ?",
      [id, tenantId]
    );

    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const storage = getStorage();
    const exists = await storage.exists(doc.storage_key);
    if (!exists) {
      return NextResponse.json(
        { error: "Stored file missing in storage backend" },
        { status: 404 }
      );
    }

    const bytes = await storage.get(doc.storage_key);
    const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    copy.set(bytes);
    const safeName = doc.file_name.replace(/["\r\n]/g, "_");

    return new NextResponse(copy, {
      status: 200,
      headers: {
        "Content-Type": doc.mime_type,
        "Content-Disposition": `inline; filename="${safeName}"`,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (err) {
    console.error("GET /api/documents/[id]/file failed:", err);
    return NextResponse.json(
      { error: "Failed to stream document file" },
      { status: 500 }
    );
  }
}
