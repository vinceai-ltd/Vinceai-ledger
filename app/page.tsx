"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { LanguageBadge, StatusBadge } from "@/components/StatusBadge";

interface ValidationFlagDto {
  id: string;
  code: string;
  severity: "error" | "warning";
  field: string | null;
  message: string;
  resolved: boolean;
}

interface DocumentRow {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  status: string;
  errorMessage: string | null;
  erpProvider: string | null;
  erpExternalId: string | null;
  createdAt: string;
  extraction: {
    language: string;
    supplier_name: string;
    supplier_tax_id: string;
    invoice_number: string;
    invoice_date: string;
    currency: string;
    total_amount: number;
  } | null;
  validationFlags: ValidationFlagDto[];
}

interface Kpis {
  totalDocs: number;
  pendingReview: number;
  approved: number;
  synced: number;
  flaggedErrors: number;
}

export default function DashboardPage() {
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [kpis, setKpis] = useState<Kpis>({
    totalDocs: 0,
    pendingReview: 0,
    approved: 0,
    synced: 0,
    flaggedErrors: 0,
  });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDocuments = useCallback(async () => {
    try {
      const res = await fetch("/api/documents", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to fetch documents");
      const data = (await res.json()) as {
        kpis: Kpis;
        documents: DocumentRow[];
      };
      setKpis(data.kpis);
      setDocuments(data.documents);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to load document worklist"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setUploading(true);
    setErrorBanner(null);
    setUploadStatus(`Uploading ${files.length} document(s)...`);

    try {
      const formData = new FormData();
      for (const f of files) {
        formData.append("files", f);
      }

      const uploadRes = await fetch("/api/documents", {
        method: "POST",
        body: formData,
      });

      const uploadData = (await uploadRes.json()) as {
        documents?: DocumentRow[];
        error?: string;
      };

      if (!uploadRes.ok || !uploadData.documents) {
        throw new Error(uploadData.error || "Upload failed");
      }

      await loadDocuments();

      for (let i = 0; i < uploadData.documents.length; i++) {
        const doc = uploadData.documents[i];
        setUploadStatus(
          `Extracting via Gemini 2.5 Flash & running VAT/TRN checks (${i + 1}/${uploadData.documents.length}): ${doc.fileName}...`
        );
        const extractRes = await fetch(`/api/documents/${doc.id}/extract`, {
          method: "POST",
        });
        if (!extractRes.ok) {
          const errJson = (await extractRes.json().catch(() => ({}))) as {
            error?: string;
          };
          setErrorBanner(
            `Uploaded "${doc.fileName}", but AI extraction failed: ${errJson.error || extractRes.statusText}`
          );
        }
        await loadDocuments();
      }

      setUploadStatus(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Upload failed");
      setUploadStatus(null);
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleDelete = async (id: string, fileName: string) => {
    setDeletingId(id);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/documents/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error || `Failed to delete ${fileName}`);
      }
      await loadDocuments();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  };

  const handleQuickExtract = async (id: string) => {
    setExtractingId(id);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/documents/${id}/extract`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Extraction failed");
      }
      await loadDocuments();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Re-extraction failed"
      );
      await loadDocuments();
    } finally {
      setExtractingId(null);
    }
  };

  const filteredDocs = documents.filter((d) => {
    if (statusFilter === "flagged") {
      if (
        !d.validationFlags.some((f) => f.severity === "error" && !f.resolved)
      ) {
        return false;
      }
    } else if (statusFilter !== "all" && d.status !== statusFilter) {
      return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = [
        d.fileName,
        d.sha256,
        d.extraction?.supplier_name ?? "",
        d.extraction?.supplier_tax_id ?? "",
        d.extraction?.invoice_number ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const exportableCount = kpis.approved + kpis.synced;

  return (
    <div className="space-y-4">
      {/* SAP Fiori Object Header Bar */}
      <div className="flex flex-col justify-between gap-3 rounded-md border border-[#d9dfe6] bg-white px-5 py-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            <span>Accounts Payable (AP-INV)</span>
            <span>·</span>
            <span>Company Code VINCE-AE01</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold tracking-tight text-[#1d2d3e]">
            Manage Supplier Invoices
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded bg-[#0070f2] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#0057c2] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UploadCloud className="h-3.5 w-3.5" />
            )}
            {uploading ? "Ingesting..." : "Upload Invoices"}
          </button>

          <a
            href="/api/export?format=csv"
            className={`inline-flex items-center gap-1.5 rounded border px-3 py-2 text-xs font-semibold transition ${
              exportableCount > 0
                ? "border-[#bcc6d2] bg-white text-[#1d2d3e] hover:bg-[#f5f6f7]"
                : "pointer-events-none border-[#e5e9ee] bg-[#f5f6f7] text-[#9aa8b8]"
            }`}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#107e3e]" />
            Export CSV ({exportableCount})
          </a>

          <a
            href="/api/export?format=json"
            className={`inline-flex items-center gap-1.5 rounded border px-3 py-2 text-xs font-semibold transition ${
              exportableCount > 0
                ? "border-[#bcc6d2] bg-white text-[#1d2d3e] hover:bg-[#f5f6f7]"
                : "pointer-events-none border-[#e5e9ee] bg-[#f5f6f7] text-[#9aa8b8]"
            }`}
          >
            <Download className="h-3.5 w-3.5 text-[#0a6ed1]" />
            Export JSON ({exportableCount})
          </a>
        </div>
      </div>

      {/* SAP Analytical KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-md border border-[#d9dfe6] border-l-4 border-l-[#0a6ed1] bg-white px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            <span>Total Documents</span>
            <FileText className="h-4 w-4 text-[#0a6ed1]" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#1d2d3e]">
            {kpis.totalDocs}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6a7d91]">
            SHA-256 deduplicated ledger
          </div>
        </div>

        <div className="rounded-md border border-[#d9dfe6] border-l-4 border-l-[#e9730c] bg-white px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            <span>Pending Verification</span>
            <Clock className="h-4 w-4 text-[#e9730c]" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#b24b00]">
            {kpis.pendingReview}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6a7d91]">
            Awaiting operator sign-off
          </div>
        </div>

        <div className="rounded-md border border-[#d9dfe6] border-l-4 border-l-[#107e3e] bg-white px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            <span>Posted to ERP</span>
            <CheckCircle2 className="h-4 w-4 text-[#107e3e]" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#107e3e]">
            {kpis.synced}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6a7d91]">
            Zoho Books / Odoo synced
          </div>
        </div>

        <div className="rounded-md border border-[#d9dfe6] border-l-4 border-l-[#bb0000] bg-white px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#556b82]">
            <span>Compliance Exceptions</span>
            <ShieldAlert className="h-4 w-4 text-[#bb0000]" />
          </div>
          <div className="mt-1.5 text-2xl font-bold tabular-nums text-[#bb0000]">
            {kpis.flaggedErrors}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6a7d91]">
            Unresolved VAT/TRN or math errors
          </div>
        </div>
      </div>

      {/* SAP Message Strip for Errors */}
      {errorBanner && (
        <div className="flex items-start justify-between gap-3 rounded-md border border-[#f4b6b6] bg-[#ffebeb] px-4 py-2.5 text-xs text-[#7f0000]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#bb0000]" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="font-semibold text-[#bb0000] hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Document Dropzone Strip */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer.files?.length) {
            void handleUploadFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-md border border-dashed px-5 py-4 transition-colors ${
          isDragging
            ? "border-[#0070f2] bg-[#ebf3fa]"
            : "border-[#b8c4d1] bg-white hover:border-[#0070f2]"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleUploadFiles(e.target.files);
            }
          }}
        />
        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded border border-[#d9dfe6] bg-[#f5f6f7] text-[#0070f2]">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <UploadCloud className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="text-xs font-bold text-[#1d2d3e]">
                {uploading
                  ? uploadStatus || "Processing invoice batch..."
                  : "Drag & drop supplier invoices or receipts (PDF, PNG, JPG)"}
              </div>
              <div className="mt-0.5 text-[11px] text-[#556b82]">
                Multilingual EN / AR · Currencies GBP, AED, SAR, USD, EUR · Max
                20 MB per document · Automated SHA-256 duplicate check
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="shrink-0 rounded border border-[#0070f2] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0070f2] transition hover:bg-[#ebf3fa] disabled:opacity-50"
          >
            Browse Files
          </button>
        </div>
      </div>

      {/* SAP Filter Bar & Smart Table */}
      <div className="overflow-hidden rounded-md border border-[#d9dfe6] bg-white">
        <div className="flex flex-col justify-between gap-3 border-b border-[#d9dfe6] bg-[#fafbfc] px-4 py-3 lg:flex-row lg:items-center">
          <div className="flex flex-wrap items-center gap-1">
            {[
              { key: "all", label: `All (${documents.length})` },
              {
                key: "needs_review",
                label: `Needs Review (${documents.filter((d) => d.status === "needs_review").length})`,
              },
              { key: "approved", label: `Approved (${kpis.approved})` },
              { key: "synced", label: `Posted (${kpis.synced})` },
              {
                key: "flagged",
                label: `Exceptions (${kpis.flaggedErrors})`,
              },
              {
                key: "failed",
                label: `Failed (${documents.filter((d) => d.status === "failed").length})`,
              },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                  statusFilter === tab.key
                    ? "bg-[#1b2432] text-white"
                    : "text-[#556b82] hover:bg-[#eef1f5] hover:text-[#1d2d3e]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6a7d91]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter supplier, invoice #, TRN/VAT..."
                className="w-64 rounded border border-[#bcc6d2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#1d2d3e] placeholder:text-[#8997a5] focus:border-[#0070f2] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => void loadDocuments()}
              className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-xs font-medium text-[#556b82]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0070f2]" />
            Loading supplier invoice worklist...
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#556b82]">
            No invoice records match the active filter. Upload a PDF, PNG, or
            JPG document above to start extraction.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#e5e9ee] text-left text-xs">
              <thead className="bg-[#f5f6f7] text-[11px] font-bold uppercase tracking-wider text-[#556b82]">
                <tr>
                  <th className="px-4 py-2.5">Supplier / Source File</th>
                  <th className="px-4 py-2.5">Tax ID (TRN/VAT)</th>
                  <th className="px-4 py-2.5">Invoice #</th>
                  <th className="px-4 py-2.5">Doc Date</th>
                  <th className="px-4 py-2.5 text-right">Gross Amount</th>
                  <th className="px-4 py-2.5">Compliance</th>
                  <th className="px-4 py-2.5">Lifecycle Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f5] bg-white">
                {filteredDocs.map((doc) => {
                  const errCount = doc.validationFlags.filter(
                    (f) => f.severity === "error" && !f.resolved
                  ).length;
                  const warnCount = doc.validationFlags.filter(
                    (f) => f.severity === "warning" && !f.resolved
                  ).length;

                  return (
                    <tr
                      key={doc.id}
                      className="transition-colors hover:bg-[#f7f9fc]"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="font-semibold text-[#0070f2] hover:underline"
                          >
                            {doc.extraction?.supplier_name || doc.fileName}
                          </Link>
                          {doc.extraction?.language && (
                            <LanguageBadge language={doc.extraction.language} />
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#6a7d91]">
                          <span className="max-w-[200px] truncate">
                            {doc.fileName}
                          </span>
                          <span className="font-mono text-[10px]">
                            #{doc.sha256.slice(0, 8)}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#354a5f]">
                        {doc.extraction?.supplier_tax_id || "—"}
                      </td>

                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#1d2d3e]">
                        {doc.extraction?.invoice_number || "—"}
                      </td>

                      <td className="px-4 py-2.5 tabular-nums text-[#354a5f]">
                        {doc.extraction?.invoice_date || "—"}
                      </td>

                      <td className="px-4 py-2.5 text-right font-bold tabular-nums text-[#1d2d3e]">
                        {doc.extraction
                          ? `${doc.extraction.currency} ${doc.extraction.total_amount.toFixed(2)}`
                          : "—"}
                      </td>

                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {errCount > 0 && (
                            <span className="inline-flex items-center rounded border border-[#f4b6b6] bg-[#ffebeb] px-1.5 py-0.5 text-[10px] font-bold text-[#bb0000]">
                              {errCount} ERR
                            </span>
                          )}
                          {warnCount > 0 && (
                            <span className="inline-flex items-center rounded border border-[#f6c893] bg-[#fff4e5] px-1.5 py-0.5 text-[10px] font-bold text-[#b24b00]">
                              {warnCount} WARN
                            </span>
                          )}
                          {errCount === 0 &&
                            warnCount === 0 &&
                            doc.extraction && (
                              <span className="inline-flex items-center rounded border border-[#9fd7b5] bg-[#ebf8f1] px-1.5 py-0.5 text-[10px] font-semibold text-[#107e3e]">
                                VERIFIED
                              </span>
                            )}
                          {!doc.extraction && doc.errorMessage && (
                            <span
                              title={doc.errorMessage}
                              className="max-w-[160px] truncate text-[11px] text-[#bb0000]"
                            >
                              {doc.errorMessage}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-2.5">
                        <StatusBadge status={doc.status} />
                        {doc.erpExternalId && (
                          <div className="mt-0.5 font-mono text-[10px] text-[#556b82]">
                            {doc.erpProvider?.toUpperCase()}: {doc.erpExternalId}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {(doc.status === "failed" || !doc.extraction) && (
                            <button
                              type="button"
                              disabled={extractingId === doc.id}
                              onClick={() => void handleQuickExtract(doc.id)}
                              className="inline-flex items-center gap-1 rounded border border-[#bcc6d2] bg-white px-2 py-1 text-[11px] font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7] disabled:opacity-50"
                            >
                              {extractingId === doc.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              Extract
                            </button>
                          )}
                          <Link
                            href={`/documents/${doc.id}`}
                            className="inline-flex items-center gap-1 rounded bg-[#0070f2] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0057c2]"
                          >
                            Verify
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                          <button
                            type="button"
                            aria-label={`Delete ${doc.fileName}`}
                            disabled={deletingId === doc.id}
                            onClick={() =>
                              void handleDelete(doc.id, doc.fileName)
                            }
                            className="inline-flex items-center rounded border border-[#d9dfe6] p-1 text-[#556b82] hover:border-[#f4b6b6] hover:bg-[#ffebeb] hover:text-[#bb0000] disabled:opacity-50"
                          >
                            {deletingId === doc.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
