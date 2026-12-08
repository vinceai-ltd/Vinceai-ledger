import { NextResponse } from "next/server";
import { ensureDefaultTenant, getDb } from "@/lib/db";
import { safeJsonParse } from "@/lib/serializers";
import type { LineItem } from "@/lib/types";

function csvEscape(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

interface ExportRow {
  document_id: string;
  file_name: string;
  status: string;
  file_hash_sha256: string;
  erp_provider: string | null;
  erp_external_id: string | null;
  synced_at: string | null;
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
}

export async function GET(request: Request) {
  try {
    const tenantId = await ensureDefaultTenant();
    const db = await getDb();
    const { searchParams } = new URL(request.url);
    const format = searchParams.get("format") === "json" ? "json" : "csv";

    const rows = await db.all<ExportRow>(
      `SELECT d.id AS document_id, d.file_name, d.status, d.file_hash_sha256,
              d.erp_provider, d.erp_external_id, d.synced_at,
              e.language, e.supplier_name, e.supplier_tax_id, e.invoice_number,
              e.invoice_date, e.due_date, e.currency, e.subtotal, e.tax_amount,
              e.total_amount, e.line_items_json
       FROM documents d
       INNER JOIN extractions e ON e.document_id = d.id
       WHERE d.tenant_id = ? AND d.status IN ('approved', 'synced')
       ORDER BY d.created_at DESC`,
      [tenantId]
    );

    const records = rows.map((r) => ({
      document_id: r.document_id,
      file_name: r.file_name,
      status: r.status,
      sha256: r.file_hash_sha256,
      language: r.language,
      supplier_name: r.supplier_name,
      supplier_tax_id: r.supplier_tax_id,
      invoice_number: r.invoice_number,
      invoice_date: r.invoice_date,
      due_date: r.due_date,
      currency: r.currency,
      subtotal: r.subtotal,
      tax_amount: r.tax_amount,
      total_amount: r.total_amount,
      erp_provider: r.erp_provider,
      erp_external_id: r.erp_external_id,
      synced_at: r.synced_at,
      line_items: safeJsonParse<LineItem[]>(r.line_items_json, []),
    }));

    const timestamp = new Date().toISOString().slice(0, 10);

    if (format === "json") {
      return new NextResponse(
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            count: records.length,
            records,
          },
          null,
          2
        ),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="vince-ledger-approved-${timestamp}.json"`,
          },
        }
      );
    }

    const headers = [
      "document_id",
      "status",
      "supplier_name",
      "supplier_tax_id",
      "invoice_number",
      "invoice_date",
      "due_date",
      "currency",
      "subtotal",
      "tax_amount",
      "total_amount",
      "language",
      "erp_provider",
      "erp_external_id",
      "synced_at",
      "file_name",
      "sha256",
    ];

    const csvRows = records.map((r) =>
      [
        r.document_id,
        r.status,
        r.supplier_name,
        r.supplier_tax_id,
        r.invoice_number,
        r.invoice_date,
        r.due_date ?? "",
        r.currency,
        r.subtotal.toFixed(2),
        r.tax_amount.toFixed(2),
        r.total_amount.toFixed(2),
        r.language,
        r.erp_provider ?? "",
        r.erp_external_id ?? "",
        r.synced_at ?? "",
        r.file_name,
        r.sha256,
      ]
        .map(csvEscape)
        .join(",")
    );

    const csvContent = [headers.join(","), ...csvRows].join("\n");

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vince-ledger-approved-${timestamp}.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/export failed:", err);
    return NextResponse.json(
      { error: "Failed to export approved batch" },
      { status: 500 }
    );
  }
}
