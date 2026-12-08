import { NextResponse } from "next/server";
import { getSecret } from "@/lib/cf-env";
import { getDb } from "@/lib/db";
import { getStorage } from "@/lib/storage";

export async function GET() {
  try {
    const db = await getDb();
    await db.first<{ ok: number }>("SELECT 1 AS ok");
    const storage = getStorage();

    return NextResponse.json({
      ok: true,
      service: "vince-ledger",
      db: db.backendName,
      storage: storage.backendName,
      geminiConfigured: Boolean(getSecret("GEMINI_API_KEY")),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        service: "vince-ledger",
        error: err instanceof Error ? err.message : "Health check failed",
        timestamp: new Date().toISOString(),
      },
      { status: 500 }
    );
  }
}
