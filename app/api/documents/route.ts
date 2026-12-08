import { NextResponse } from "next/server";
import { recordAuditLog } from "@/lib/audit";
import { ensureDefaultTenant, getDb, nowIso } from "@/lib/db";
import {
  type DbDocumentRow,
  type DbExtractionRow,
  type DbValidationFlagRow,
  serializeDocument,
} from "@/lib/serializers";
import { getStorage } from "@/lib/storage";
import { SUPPORTED_MIME_TYPES } from "@/lib/types";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  const hashBuffer = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeMimeType(file: File): string {
  if (
    SUPPORTED_MIME_TYPES.includes(
      file.type as (typeof SUPPORTED_MIME_TYPES)[number]
    )
  ) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return file.type || "application/octet-stream";
}

export async function GET() {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();

    const tenant = await db.first<{
      id: string;
      name: string;
      country: string;
      default_currency: string;
    }>("SELECT id, name, country, default_currency FROM tenants WHERE id = ?", [
      tenantId,
    ]);

    const docs = await db.all<DbDocumentRow>(
      `SELECT * FROM documents WHERE tenant_id = ? ORDER BY created_at DESC`,
      [tenantId]
    );

    const extractions = await db.all<DbExtractionRow>(
      `SELECT * FROM extractions WHERE tenant_id = ?`,
      [tenantId]
    );
    const extractionByDoc = new Map(
      extractions.map((e) => [e.document_id, e])
    );

    const flags = await db.all<DbValidationFlagRow>(
      `SELECT vf.* FROM validation_flags vf
       INNER JOIN documents d ON d.id = vf.document_id
       WHERE d.tenant_id = ?
       ORDER BY vf.created_at ASC`,
      [tenantId]
    );
    const flagsByDoc = new Map<string, DbValidationFlagRow[]>();
    for (const f of flags) {
      const list = flagsByDoc.get(f.document_id) ?? [];
      list.push(f);
      flagsByDoc.set(f.document_id, list);
    }

    const serialized = docs.map((d) =>
      serializeDocument(
        d,
        extractionByDoc.get(d.id) ?? null,
        flagsByDoc.get(d.id) ?? []
      )
    );

    const kpis = {
      totalDocs: serialized.length,
      pendingReview: serialized.filter(
        (d) => d.status === "needs_review" || d.status === "processing"
      ).length,
      approved: serialized.filter((d) => d.status === "approved").length,
      synced: serialized.filter((d) => d.status === "synced").length,
      flaggedErrors: serialized.filter((d) =>
        d.validationFlags.some((f) => f.severity === "error" && !f.resolved)
      ).length,
    };

    const evaluatedDocs = serialized.filter((d) => d.extraction !== null);
    const cleanDocs = evaluatedDocs.filter(
      (d) => d.validationFlags.length === 0
    );
    const straightThroughRate =
      evaluatedDocs.length > 0
        ? Math.round((cleanDocs.length / evaluatedDocs.length) * 100)
        : 0;

    const cycleDurationsSec = serialized
      .filter((d) => d.status === "synced" && d.syncedAt)
      .map((d) => {
        const start = Date.parse(d.createdAt);
        const end = Date.parse(d.syncedAt!);
        return Number.isFinite(start) && Number.isFinite(end) && end >= start
          ? (end - start) / 1000
          : null;
      })
      .filter((v): v is number => v !== null);

    const avgCycleTimeSec =
      cycleDurationsSec.length > 0
        ? Math.round(
            (cycleDurationsSec.reduce((a, b) => a + b, 0) /
              cycleDurationsSec.length) *
              10
          ) / 10
        : null;

    const leakageGuardedDocs = serialized.filter((d) =>
      d.validationFlags.some(
        (f) =>
          !f.resolved &&
          (f.code === "DUPLICATE_FILE" ||
            f.code === "DUPLICATE_INVOICE" ||
            f.code === "MATH_MISMATCH")
      )
    );

    const latencies = serialized
      .map((d) => d.extraction?.extraction_latency_ms)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;

    const taxByCurrency = new Map<
      string,
      {
        currency: string;
        docCount: number;
        netTotal: number;
        taxTotal: number;
        grossTotal: number;
        syncedGross: number;
      }
    >();
    for (const d of serialized) {
      if (!d.extraction) continue;
      const cur = d.extraction.currency;
      const prev = taxByCurrency.get(cur) ?? {
        currency: cur,
        docCount: 0,
        netTotal: 0,
        taxTotal: 0,
        grossTotal: 0,
        syncedGross: 0,
      };
      prev.docCount += 1;
      prev.netTotal += d.extraction.subtotal;
      prev.taxTotal += d.extraction.tax_amount;
      prev.grossTotal += d.extraction.total_amount;
      if (d.status === "synced" || d.status === "approved") {
        prev.syncedGross += d.extraction.total_amount;
      }
      taxByCurrency.set(cur, prev);
    }

    const telemetry = {
      straightThroughRate,
      avgCycleTimeSec,
      avgLatencyMs,
      hoursSaved: Math.round(((kpis.synced + kpis.approved) * 8) / 6) / 10,
      leakageGuardedCount: leakageGuardedDocs.length,
      autopilotReadyCount: serialized.filter(
        (d) =>
          d.status === "needs_review" &&
          d.validationFlags.length === 0 &&
          (d.extraction?.confidence_scores?.overall ?? 0) >= 0.85
      ).length,
    };

    return NextResponse.json({
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            country: tenant.country,
            defaultCurrency: tenant.default_currency,
          }
        : null,
      kpis,
      telemetry,
      taxSummary: Array.from(taxByCurrency.values()),
      documents: serialized,
    });
  } catch (err) {
    console.error("GET /api/documents failed:", err);
    return NextResponse.json(
      { error: "Failed to load documents" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const formData = await request.formData();

    const files = formData
      .getAll("files")
      .concat(formData.getAll("file"))
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "No file uploaded. Provide a PDF, PNG, or JPG file." },
        { status: 400 }
      );
    }

    const storage = getStorage();
    const createdDocuments = [];

    for (const file of files) {
      const mimeType = normalizeMimeType(file);
      if (
        !SUPPORTED_MIME_TYPES.includes(
          mimeType as (typeof SUPPORTED_MIME_TYPES)[number]
        )
      ) {
        return NextResponse.json(
          {
            error: `Unsupported file type "${mimeType}" for "${file.name}". Allowed: PDF, PNG, JPG.`,
          },
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json(
          { error: `File "${file.name}" exceeds 20 MB limit.` },
          { status: 400 }
        );
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await sha256Hex(bytes);

      const duplicate = await db.first<{ id: string; file_name: string }>(
        `SELECT id, file_name FROM documents
         WHERE tenant_id = ? AND file_hash_sha256 = ?
         LIMIT 1`,
        [tenantId, sha256]
      );

      const docId = crypto.randomUUID();
      const baseName = file.name.split(/[/\\]/).pop() || "invoice";
      const safeFileName = baseName.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storageKey = `${tenantId}/${docId}-${safeFileName}`;

      await storage.put(storageKey, bytes, mimeType);

      const ts = nowIso();
      await db.run(
        `INSERT INTO documents
          (id, tenant_id, file_name, mime_type, file_size, file_hash_sha256, storage_key, status, override_warnings, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'processing', 0, ?, ?)`,
        [
          docId,
          tenantId,
          file.name,
          mimeType,
          file.size,
          sha256,
          storageKey,
          ts,
          ts,
        ]
      );

      const flags: DbValidationFlagRow[] = [];
      if (duplicate) {
        const flagId = crypto.randomUUID();
        const message = `Exact file duplicate detected via SHA-256 hash match (existing doc: ${duplicate.id}, "${duplicate.file_name}").`;
        await db.run(
          `INSERT INTO validation_flags (id, document_id, code, severity, field, message, resolved, created_at)
           VALUES (?, ?, 'DUPLICATE_FILE', 'error', NULL, ?, 0, ?)`,
          [flagId, docId, message, ts]
        );
        flags.push({
          id: flagId,
          document_id: docId,
          code: "DUPLICATE_FILE",
          severity: "error",
          field: null,
          message,
          resolved: 0,
          created_at: ts,
        });
      }

      await recordAuditLog({
        tenantId,
        documentId: docId,
        action: "UPLOAD",
        summary: `Uploaded "${file.name}" (${mimeType}, ${file.size} bytes)`,
        diff: {
          sha256,
          storageKey,
          storageBackend: storage.backendName,
          duplicateOf: duplicate?.id ?? null,
        },
      });

      const docRow = await db.first<DbDocumentRow>(
        "SELECT * FROM documents WHERE id = ?",
        [docId]
      );
      if (docRow) {
        createdDocuments.push(serializeDocument(docRow, null, flags));
      }
    }

    return NextResponse.json(
      { documents: createdDocuments },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/documents failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to upload document",
      },
      { status: 500 }
    );
  }
}
