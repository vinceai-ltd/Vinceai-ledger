"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  Cpu,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { LanguageBadge, StatusBadge } from "@/components/StatusBadge";

interface LineItem {
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  line_total: number;
}

interface ValidationFlag {
  id: string;
  code: string;
  severity: "error" | "warning";
  field: string | null;
  message: string;
  resolved: boolean;
}

interface AuditEntry {
  id: string;
  action: string;
  actor: string;
  summary: string;
  createdAt: string;
}

interface NoteEntry {
  id: string;
  author: string;
  note: string;
  createdAt: string;
}

interface DocumentDetail {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  status: string;
  overrideWarnings: boolean;
  errorMessage: string | null;
  erpProvider: string | null;
  erpExternalId: string | null;
  erpSyncPayload: Record<string, unknown> | null;
  syncedAt: string | null;
  createdAt: string;
  extraction: {
    language: "en" | "ar" | "bilingual";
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
    confidence_scores: {
      overall: number;
      supplier: number;
      tax_id: number;
      totals: number;
    } | null;
    modelName: string;
    gl_account?: string;
    tax_category?: string;
    extraction_latency_ms?: number | null;
    verification_score?: number;
    security_risk?: "low" | "medium" | "high";
  } | null;
  validationFlags: ValidationFlag[];
  auditLogs?: AuditEntry[];
  notes?: NoteEntry[];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export default function DocumentReviewPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    "extract" | "save" | "approve" | "sync" | null
  >(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [language, setLanguage] = useState<"en" | "ar" | "bilingual">("en");
  const [supplierName, setSupplierName] = useState("");
  const [supplierTaxId, setSupplierTaxId] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [currency, setCurrency] = useState("AED");
  const [subtotal, setSubtotal] = useState<number>(0);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [totalAmount, setTotalAmount] = useState<number>(0);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [overrideWarnings, setOverrideWarnings] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<"zoho" | "odoo">(
    "zoho"
  );
  const [glAccount, setGlAccount] = useState("General Purchases");
  const [taxCategory, setTaxCategory] = useState("STANDARD");
  const [noteInput, setNoteInput] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  const populateForm = useCallback((d: DocumentDetail) => {
    setOverrideWarnings(d.overrideWarnings);
    if (d.erpProvider === "zoho" || d.erpProvider === "odoo") {
      setSelectedProvider(d.erpProvider);
    }
    if (d.extraction) {
      setLanguage(d.extraction.language);
      setSupplierName(d.extraction.supplier_name);
      setSupplierTaxId(d.extraction.supplier_tax_id);
      setInvoiceNumber(d.extraction.invoice_number);
      setInvoiceDate(d.extraction.invoice_date);
      setDueDate(d.extraction.due_date ?? "");
      setCurrency(d.extraction.currency);
      setSubtotal(d.extraction.subtotal);
      setTaxAmount(d.extraction.tax_amount);
      setTotalAmount(d.extraction.total_amount);
      setLineItems(d.extraction.line_items ?? []);
      setGlAccount(d.extraction.gl_account ?? "General Purchases");
      setTaxCategory(d.extraction.tax_category ?? "STANDARD");
    }
  }, []);

  const loadDocument = useCallback(async () => {
    try {
      const [docRes, erpRes] = await Promise.all([
        fetch(`/api/documents/${id}`, { cache: "no-store" }),
        fetch("/api/erp/settings", { cache: "no-store" }),
      ]);

      if (!docRes.ok) throw new Error("Document not found");
      const docData = (await docRes.json()) as { document: DocumentDetail };
      setDoc(docData.document);
      populateForm(docData.document);

      if (erpRes.ok) {
        const erpData = (await erpRes.json()) as {
          connections: Array<{ provider: "zoho" | "odoo"; isActive: boolean }>;
        };
        const active = erpData.connections.find((c) => c.isActive);
        if (active && !docData.document.erpProvider) {
          setSelectedProvider(active.provider);
        }
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load document",
      });
    } finally {
      setLoading(false);
    }
  }, [id, populateForm]);

  useEffect(() => {
    void loadDocument();
  }, [loadDocument]);

  const recalcFromLines = (items: LineItem[]) => {
    const nextSub = round2(items.reduce((sum, i) => sum + i.line_total, 0));
    const nextTax = round2(
      items.reduce((sum, i) => sum + (i.line_total * i.tax_rate) / 100, 0)
    );
    setSubtotal(nextSub);
    setTaxAmount(nextTax);
    setTotalAmount(round2(nextSub + nextTax));
  };

  const updateLineItem = (
    idx: number,
    patch: Partial<LineItem>,
    autoRecalcTotals = true
  ) => {
    setLineItems((prev) => {
      const next = prev.map((item, i) => {
        if (i !== idx) return item;
        const updated = { ...item, ...patch };
        if (patch.quantity !== undefined || patch.unit_price !== undefined) {
          updated.line_total = round2(updated.quantity * updated.unit_price);
        }
        return updated;
      });
      if (autoRecalcTotals) {
        recalcFromLines(next);
      }
      return next;
    });
  };

  const addLineItem = () => {
    const next = [
      ...lineItems,
      {
        description: "New line item",
        quantity: 1,
        unit_price: 0,
        tax_rate: currency === "GBP" ? 20 : currency === "AED" ? 5 : 0,
        line_total: 0,
      },
    ];
    setLineItems(next);
    recalcFromLines(next);
  };

  const removeLineItem = (idx: number) => {
    const next = lineItems.filter((_, i) => i !== idx);
    setLineItems(next);
    recalcFromLines(next);
  };

  const saveDraft = async (): Promise<boolean> => {
    setBusyAction("save");
    setFeedback(null);
    try {
      const res = await fetch(`/api/documents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language,
          supplier_name: supplierName,
          supplier_tax_id: supplierTaxId,
          invoice_number: invoiceNumber,
          invoice_date: invoiceDate,
          due_date: dueDate || null,
          currency,
          subtotal: Number(subtotal),
          tax_amount: Number(taxAmount),
          total_amount: Number(totalAmount),
          line_items: lineItems.map((li) => ({
            description: li.description,
            quantity: Number(li.quantity),
            unit_price: Number(li.unit_price),
            tax_rate: Number(li.tax_rate),
            line_total: Number(li.line_total),
          })),
          gl_account: glAccount,
          tax_category: taxCategory,
          override_warnings: overrideWarnings,
        }),
      });
      const data = (await res.json()) as {
        document?: DocumentDetail;
        error?: string;
      };
      if (!res.ok || !data.document) {
        throw new Error(data.error || "Failed to save draft");
      }
      setDoc(data.document);
      populateForm(data.document);
      setFeedback({
        type: "success",
        text: "Draft saved and deterministic compliance checks re-evaluated.",
      });
      return true;
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Save failed",
      });
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleReExtract = async () => {
    setBusyAction("extract");
    setFeedback(null);
    try {
      const res = await fetch(`/api/documents/${id}/extract`, {
        method: "POST",
      });
      const data = (await res.json()) as {
        document?: DocumentDetail;
        error?: string;
      };
      if (!res.ok || !data.document) {
        throw new Error(data.error || "AI extraction failed");
      }
      setDoc(data.document);
      populateForm(data.document);
      setFeedback({
        type: "success",
        text: "Gemini 2.5 Flash extraction & deterministic compliance checks completed.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Extraction failed",
      });
      await loadDocument();
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveOrSync = async (approveOnly: boolean) => {
    const saved = await saveDraft();
    if (!saved) return;

    setBusyAction(approveOnly ? "approve" : "sync");
    setFeedback(null);
    try {
      const res = await fetch(`/api/documents/${id}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: selectedProvider,
          override_warnings: overrideWarnings,
          approve_only: approveOnly,
        }),
      });
      const data = (await res.json()) as {
        document?: DocumentDetail;
        syncResult?: { mode: string; externalId: string } | null;
        error?: string;
      };

      if (!res.ok || !data.document) {
        throw new Error(data.error || "Sync failed");
      }

      setDoc(data.document);
      populateForm(data.document);
      setFeedback({
        type: "success",
        text: approveOnly
          ? "Invoice approved and queued for CSV/JSON batch export."
          : `Posted to ${selectedProvider.toUpperCase()} (${data.syncResult?.mode}) — Document ID: ${data.syncResult?.externalId}`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Approval/Sync failed",
      });
      await loadDocument();
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    setAddingNote(true);
    try {
      const res = await fetch(`/api/documents/${id}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: noteInput.trim() }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errData.error || "Failed to add note");
      }
      setNoteInput("");
      await loadDocument();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save note",
      });
    } finally {
      setAddingNote(false);
    }
  };

  const unresolvedErrors = useMemo(
    () =>
      (doc?.validationFlags ?? []).filter(
        (f) => f.severity === "error" && !f.resolved
      ),
    [doc]
  );

  const hasBlockingErrors = unresolvedErrors.length > 0 && !overrideWarnings;

  // Keyboard-first triage shortcuts: Cmd/Ctrl+S = Save Draft, Cmd/Ctrl+Enter = Approve & Sync
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (busyAction === null) void saveDraft();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (busyAction === null && !hasBlockingErrors) {
          void handleApproveOrSync(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
  const isArabic = language === "ar" || language === "bilingual";

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-xs font-medium text-[#556b82]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0070f2]" />
        Loading SAP-style invoice verification workspace...
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="rounded-md border border-[#d9dfe6] bg-white p-8 text-center">
        <p className="text-sm font-semibold text-[#1d2d3e]">
          Document record could not be found.
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0070f2] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Supplier Invoices
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* SAP Object Page Header */}
      <div className="rounded-md border border-[#d9dfe6] bg-white px-5 py-4">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3">
            <Link
              href="/"
              className="mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded border border-[#bcc6d2] bg-white text-[#354a5f] hover:bg-[#f5f6f7]"
              title="Back to worklist"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#556b82]">
                  Invoice Verification · {doc.id.slice(0, 8)}
                </span>
                <StatusBadge status={doc.status} />
                {doc.extraction && (
                  <LanguageBadge language={doc.extraction.language} />
                )}
              </div>
              <h1 className="mt-0.5 text-lg font-bold text-[#1d2d3e]">
                {supplierName || doc.fileName}
                {invoiceNumber ? ` · #${invoiceNumber}` : ""}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#556b82]">
                <span className="font-mono">
                  SHA-256: {doc.sha256.slice(0, 16)}…
                </span>
                <span>{(doc.fileSize / 1024).toFixed(1)} KB</span>
                <span>{doc.mimeType}</span>
                <span className="rounded border border-[#d9dfe6] bg-[#f5f6f7] px-1.5 py-0.5 font-mono text-[10px] text-[#354a5f]">
                  ⌘S Save · ⌘⏎ Post to ERP
                </span>
                {doc.extraction?.extraction_latency_ms && (
                  <span className="inline-flex items-center gap-1 rounded border border-[#d9dfe6] bg-[#f5f6f7] px-1.5 py-0.5 font-mono text-[10px] text-[#354a5f]">
                    <Cpu className="h-3 w-3 text-[#6366f1]" />
                    {doc.extraction.extraction_latency_ms} ms
                  </span>
                )}
                {doc.extraction && (
                  <span className="inline-flex items-center gap-1 rounded border border-[#9fd7b5] bg-[#ebf8f1] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#107e3e]">
                    Proof {Math.round((doc.extraction.verification_score ?? 1) * 100)}%
                  </span>
                )}
                {doc.extraction && (
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                      doc.extraction.security_risk === "high"
                        ? "border-[#f4b6b6] bg-[#ffebeb] text-[#bb0000]"
                        : doc.extraction.security_risk === "medium"
                          ? "border-[#f6c893] bg-[#fff4e5] text-[#b24b00]"
                          : "border-[#9fd7b5] bg-[#ebf8f1] text-[#107e3e]"
                    }`}
                  >
                    <ShieldAlert className="h-3 w-3" />
                    Safety: {doc.extraction.security_risk ?? "low"}
                  </span>
                )}
                {doc.extraction?.confidence_scores && (
                  <span className="inline-flex items-center gap-1 font-semibold text-[#0a6ed1]">
                    <Sparkles className="h-3.5 w-3.5" />
                    AI Confidence{" "}
                    {Math.round(doc.extraction.confidence_scores.overall * 100)}
                    % (Supplier{" "}
                    {Math.round(
                      doc.extraction.confidence_scores.supplier * 100
                    )}
                    %, Tax{" "}
                    {Math.round(doc.extraction.confidence_scores.tax_id * 100)}
                    %, Totals{" "}
                    {Math.round(doc.extraction.confidence_scores.totals * 100)}
                    %)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleReExtract()}
              className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7] disabled:opacity-50"
            >
              {busyAction === "extract" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Re-run AI Extraction
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void saveDraft()}
              className="inline-flex items-center gap-1.5 rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7] disabled:opacity-50"
            >
              {busyAction === "save" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Draft
            </button>

            <button
              type="button"
              disabled={busyAction !== null || hasBlockingErrors}
              onClick={() => void handleApproveOrSync(true)}
              className="inline-flex items-center gap-1.5 rounded border border-[#107e3e] bg-[#ebf8f1] px-3 py-1.5 text-xs font-semibold text-[#107e3e] hover:bg-[#daf3e5] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busyAction === "approve" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" />
              )}
              Approve Only
            </button>

            <div className="flex items-center overflow-hidden rounded border border-[#0057c2] bg-[#0070f2]">
              <select
                aria-label="Target ERP Provider"
                value={selectedProvider}
                onChange={(e) =>
                  setSelectedProvider(e.target.value as "zoho" | "odoo")
                }
                className="border-r border-[#0057c2] bg-[#0057c2] px-2.5 py-1.5 text-xs font-semibold text-white outline-none"
              >
                <option value="zoho">Zoho Books</option>
                <option value="odoo">Odoo</option>
              </select>
              <button
                type="button"
                disabled={busyAction !== null || hasBlockingErrors}
                onClick={() => void handleApproveOrSync(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0057c2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyAction === "sync" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Approve & Sync to ERP
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Message Strips */}
      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-md border px-4 py-2.5 text-xs font-medium ${
            feedback.type === "success"
              ? "border-[#9fd7b5] bg-[#ebf8f1] text-[#107e3e]"
              : "border-[#f4b6b6] bg-[#ffebeb] text-[#7f0000]"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#107e3e]" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-[#bb0000]" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {doc.errorMessage && (
        <div className="flex items-start gap-2 rounded-md border border-[#f4b6b6] bg-[#ffebeb] px-4 py-2.5 text-xs text-[#7f0000]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#bb0000]" />
          <div>
            <span className="font-bold">System Exception: </span>
            {doc.errorMessage}
          </div>
        </div>
      )}

      {/* Split-Screen MIRO Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Pane: Source Document */}
        <div className="lg:col-span-5">
          <div className="sticky top-16 overflow-hidden rounded-md border border-[#d9dfe6] bg-white">
            <div className="flex items-center justify-between border-b border-[#d9dfe6] bg-[#fafbfc] px-4 py-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#556b82]">
                Original Invoice Document
              </span>
              <a
                href={`/api/documents/${doc.id}/file`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-[#0070f2] hover:underline"
              >
                Open Raw File ↗
              </a>
            </div>
            <div className="h-[75vh] bg-[#eef1f5]">
              {doc.mimeType === "application/pdf" ? (
                <iframe
                  src={`/api/documents/${doc.id}/file`}
                  title={doc.fileName}
                  className="h-full w-full border-0"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center overflow-auto p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/documents/${doc.id}/file`}
                    alt={doc.fileName}
                    className="max-h-full max-w-full rounded border border-[#d9dfe6] object-contain shadow-xs"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Pane: Compliance + Form + Line Items */}
        <div className="space-y-4 lg:col-span-7">
          {/* Validation Flags Section */}
          <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
            <div className="flex items-center justify-between border-b border-[#eef1f5] pb-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
                Deterministic Compliance & Arithmetic Checks
              </h2>
              {doc.validationFlags.length === 0 && doc.extraction && (
                <span className="inline-flex items-center gap-1 rounded border border-[#9fd7b5] bg-[#ebf8f1] px-2 py-0.5 text-[11px] font-semibold text-[#107e3e]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  All Checks Passed
                </span>
              )}
            </div>

            {doc.validationFlags.length > 0 ? (
              <div className="mt-3 space-y-2">
                {doc.validationFlags.map((flag) => {
                  const isError = flag.severity === "error";
                  return (
                    <div
                      key={flag.id}
                      className={`flex items-start gap-2.5 rounded border px-3 py-2 text-xs ${
                        isError
                          ? "border-[#f4b6b6] bg-[#ffebeb] text-[#7f0000]"
                          : "border-[#f6c893] bg-[#fff4e5] text-[#8a3a00]"
                      }`}
                    >
                      {isError ? (
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#bb0000]" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#e9730c]" />
                      )}
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-2 font-bold">
                          <span className="font-mono">{flag.code}</span>
                          <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] uppercase">
                            {flag.severity}
                          </span>
                          {flag.field && (
                            <span className="font-mono text-[10px] opacity-80">
                              field: {flag.field}
                            </span>
                          )}
                          {flag.resolved && (
                            <span className="rounded bg-[#1b2432] px-1.5 py-0.5 text-[10px] text-white">
                              OVERRIDDEN
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 leading-relaxed">{flag.message}</p>
                      </div>
                    </div>
                  );
                })}

                {unresolvedErrors.length > 0 && (
                  <label className="mt-2 flex cursor-pointer items-center gap-2 rounded border border-[#d9dfe6] bg-[#f5f6f7] px-3 py-2 text-xs font-semibold text-[#1d2d3e]">
                    <input
                      type="checkbox"
                      checked={overrideWarnings}
                      onChange={(e) => setOverrideWarnings(e.target.checked)}
                      className="h-4 w-4 rounded border-[#8997a5] text-[#0070f2]"
                    />
                    Override warning & permit posting despite unresolved error
                    flags (recorded in audit log)
                  </label>
                )}
              </div>
            ) : (
              <p className="mt-2.5 text-xs text-[#556b82]">
                {doc.extraction
                  ? "Arithmetic, SHA-256 / invoice duplicate, VAT/TRN format, and date sanity checks all passed."
                  : "Run AI extraction or populate fields and click Save Draft to execute deterministic checks."}
              </p>
            )}
          </div>

          {/* Basic Data & Tax Section */}
          <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
            <h2 className="border-b border-[#eef1f5] pb-2.5 text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
              Basic Data & Tax Registration
            </h2>

            <div className="mt-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Supplier Legal / Trading Name
                </label>
                <input
                  type="text"
                  dir={isArabic ? "auto" : "ltr"}
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g., Al Futtaim Supplies LLC"
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 text-xs font-medium text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Tax ID (UAE 15-digit TRN / UK VAT)
                </label>
                <input
                  type="text"
                  value={supplierTaxId}
                  onChange={(e) => setSupplierTaxId(e.target.value)}
                  placeholder="100123456789012 or GB123456789"
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Supplier Invoice Reference #
                </label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="INV-2026-001"
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 font-mono text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Invoice Date (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 text-xs tabular-nums text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Due Date (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] px-3 py-1.5 text-xs tabular-nums text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Document Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-semibold text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                >
                  <option value="AED">AED — UAE Dirham</option>
                  <option value="GBP">GBP — British Pound</option>
                  <option value="SAR">SAR — Saudi Riyal</option>
                  <option value="USD">USD — US Dollar</option>
                  <option value="EUR">EUR — Euro</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Document Language
                </label>
                <select
                  value={language}
                  onChange={(e) =>
                    setLanguage(e.target.value as "en" | "ar" | "bilingual")
                  }
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                >
                  <option value="en">English (en)</option>
                  <option value="ar">Arabic (ar)</option>
                  <option value="bilingual">Bilingual EN/AR</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  GL Expense Account
                </label>
                <select
                  value={glAccount}
                  onChange={(e) => setGlAccount(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-3 py-1.5 text-xs font-medium text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                >
                  <option value="General Purchases">General Purchases</option>
                  <option value="Cloud & Software">Cloud & Software</option>
                  <option value="Professional Services">
                    Professional Services
                  </option>
                  <option value="Travel & Logistics">Travel & Logistics</option>
                  <option value="Facilities & Utilities">
                    Facilities & Utilities
                  </option>
                  <option value="Marketing & Media">Marketing & Media</option>
                  <option value="IT Hardware & Supplies">
                    IT Hardware & Supplies
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  VAT / TRN Tax Category
                </label>
                <select
                  value={taxCategory}
                  onChange={(e) => setTaxCategory(e.target.value)}
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-3 py-1.5 font-mono text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                >
                  <option value="STANDARD">STANDARD</option>
                  <option value="UAE_VAT_5">UAE_VAT_5 (5%)</option>
                  <option value="KSA_VAT_15">KSA_VAT_15 (15%)</option>
                  <option value="UK_VAT_20">UK_VAT_20 (20%)</option>
                  <option value="UK_VAT_5">UK_VAT_5 (5%)</option>
                  <option value="ZERO_RATED">ZERO_RATED (0%)</option>
                  <option value="EXEMPT">EXEMPT</option>
                </select>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 rounded border border-[#d9dfe6] bg-[#f5f6f7] p-3 sm:grid-cols-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Net Subtotal ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={subtotal}
                  onChange={(e) => setSubtotal(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#556b82]">
                  Tax Amount ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={taxAmount}
                  onChange={(e) => setTaxAmount(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-[#bcc6d2] bg-white px-2.5 py-1.5 text-xs font-semibold tabular-nums text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#1d2d3e]">
                  Gross Invoice Total ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(Number(e.target.value))}
                  className="mt-1 w-full rounded border-2 border-[#0070f2] bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-[#1d2d3e] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Line Items Grid */}
          <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef1f5] pb-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
                Invoice Line Items ({lineItems.length})
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => recalcFromLines(lineItems)}
                  className="inline-flex items-center gap-1 rounded border border-[#bcc6d2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1d2d3e] hover:bg-[#f5f6f7]"
                >
                  <Calculator className="h-3.5 w-3.5 text-[#0070f2]" />
                  Recalculate Totals
                </button>
                <button
                  type="button"
                  onClick={addLineItem}
                  className="inline-flex items-center gap-1 rounded bg-[#1b2432] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2c3a4f]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Line
                </button>
              </div>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-[#e5e9ee] text-xs">
                <thead className="bg-[#f5f6f7] text-left text-[10px] font-bold uppercase tracking-wider text-[#556b82]">
                  <tr>
                    <th className="px-2 py-2">Item</th>
                    <th className="px-2 py-2">Description</th>
                    <th className="w-16 px-2 py-2 text-right">Qty</th>
                    <th className="w-24 px-2 py-2 text-right">Unit Price</th>
                    <th className="w-20 px-2 py-2 text-right">Tax %</th>
                    <th className="w-24 px-2 py-2 text-right">Line Total</th>
                    <th className="w-8 px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef1f5]">
                  {lineItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-6 text-center text-xs text-[#6a7d91]"
                      >
                        No line items extracted. Click &ldquo;Add Line&rdquo; to
                        insert a row.
                      </td>
                    </tr>
                  ) : (
                    lineItems.map((item, idx) => (
                      <tr key={idx}>
                        <td className="px-2 py-1.5 font-mono text-[11px] text-[#6a7d91]">
                          {(idx + 1) * 10}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            dir="auto"
                            value={item.description}
                            onChange={(e) =>
                              updateLineItem(
                                idx,
                                { description: e.target.value },
                                false
                              )
                            }
                            className="w-full rounded border border-[#d9dfe6] px-2 py-1 text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
                          />
                        </td>
                        <td className="px-1 py-1.5">
                          <input
                            type="number"
                            step="any"
                            value={item.quantity}
                            onChange={(e) =>
                              updateLineItem(idx, {
                                quantity: Number(e.target.value),
                              })
                            }
                            className="w-full rounded border border-[#d9dfe6] px-1.5 py-1 text-right tabular-nums focus:border-[#0070f2] focus:outline-none"
                          />
                        </td>
                        <td className="px-1 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={item.unit_price}
                            onChange={(e) =>
                              updateLineItem(idx, {
                                unit_price: Number(e.target.value),
                              })
                            }
                            className="w-full rounded border border-[#d9dfe6] px-1.5 py-1 text-right tabular-nums focus:border-[#0070f2] focus:outline-none"
                          />
                        </td>
                        <td className="px-1 py-1.5">
                          <input
                            type="number"
                            step="0.1"
                            value={item.tax_rate}
                            onChange={(e) =>
                              updateLineItem(idx, {
                                tax_rate: Number(e.target.value),
                              })
                            }
                            className="w-full rounded border border-[#d9dfe6] px-1.5 py-1 text-right tabular-nums focus:border-[#0070f2] focus:outline-none"
                          />
                        </td>
                        <td className="px-1 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={item.line_total}
                            onChange={(e) =>
                              updateLineItem(idx, {
                                line_total: Number(e.target.value),
                              })
                            }
                            className="w-full rounded border border-[#d9dfe6] px-1.5 py-1 text-right font-semibold tabular-nums focus:border-[#0070f2] focus:outline-none"
                          />
                        </td>
                        <td className="px-1 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => removeLineItem(idx)}
                            className="rounded p-1 text-[#6a7d91] hover:bg-[#ffebeb] hover:text-[#bb0000]"
                            aria-label="Remove line item"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ERP Posting Receipt */}
          {doc.erpSyncPayload && (
            <div className="rounded-md border border-[#9fd7b5] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#eef1f5] pb-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#107e3e]">
                  ERP Posting Receipt ({doc.erpProvider?.toUpperCase()})
                </h2>
                <span className="font-mono text-xs font-bold text-[#107e3e]">
                  DOC ID: {doc.erpExternalId}
                </span>
              </div>
              <pre className="mt-3 max-h-64 overflow-auto rounded bg-[#1b2432] p-3 text-[11px] text-[#7ee2b8]">
                {JSON.stringify(doc.erpSyncPayload, null, 2)}
              </pre>
            </div>
          )}

          {/* Operator Collaboration Notes */}
          <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
            <h2 className="border-b border-[#eef1f5] pb-2 text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
              Operator Review Notes ({doc.notes?.length ?? 0})
            </h2>
            <form onSubmit={(e) => void handleAddNote(e)} className="mt-3 flex gap-2">
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Add compliance note, PO cross-reference, or sign-off comment..."
                className="flex-1 rounded border border-[#bcc6d2] px-3 py-1.5 text-xs text-[#1d2d3e] focus:border-[#0070f2] focus:outline-none"
              />
              <button
                type="submit"
                disabled={addingNote || !noteInput.trim()}
                className="inline-flex items-center gap-1 rounded bg-[#1b2432] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2c3a4f] disabled:opacity-50"
              >
                {addingNote ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                )}
                Add Note
              </button>
            </form>
            {doc.notes && doc.notes.length > 0 && (
              <ul className="mt-3 divide-y divide-[#eef1f5] text-xs">
                {doc.notes.map((n) => (
                  <li key={n.id} className="flex items-start justify-between gap-3 py-2">
                    <div>
                      <span className="mr-2 font-mono text-[10px] font-bold text-[#0a6ed1]">
                        {n.author}
                      </span>
                      <span className="text-[#1d2d3e]">{n.note}</span>
                    </div>
                    <span className="shrink-0 tabular-nums text-[10px] text-[#6a7d91]">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Document Flow / Audit History */}
          {doc.auditLogs && doc.auditLogs.length > 0 && (
            <div className="rounded-md border border-[#d9dfe6] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#eef1f5] pb-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#1d2d3e]">
                  Document Change Flow
                </h2>
                <Link
                  href="/audit"
                  className="text-xs font-semibold text-[#0070f2] hover:underline"
                >
                  Open Change Documents →
                </Link>
              </div>
              <ul className="mt-2 divide-y divide-[#eef1f5] text-xs">
                {doc.auditLogs.slice(0, 8).map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-3 py-2"
                  >
                    <div>
                      <span className="mr-2 rounded border border-[#d9dfe6] bg-[#f5f6f7] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#354a5f]">
                        {entry.action}
                      </span>
                      <span className="text-[#1d2d3e]">{entry.summary}</span>
                    </div>
                    <span className="shrink-0 tabular-nums text-[11px] text-[#6a7d91]">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
