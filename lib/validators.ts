import type { LineItem, ValidationIssue } from "./types";

export interface ValidationInput {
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
  duplicateContext?: {
    hasDuplicateFileHash?: boolean;
    duplicateFileDocumentId?: string | null;
    hasDuplicateInvoice?: boolean;
    duplicateInvoiceDocumentId?: string | null;
  };
  /** Optional ISO date YYYY-MM-DD for deterministic testing */
  referenceDate?: string;
}

const UAE_TRN_REGEX = /^100\d{12}$/;
const UK_VAT_REGEX = /^(GB)?\d{9}(\d{3})?$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const UAE_SUPPLIER_HINTS =
  /\b(uae|u\.a\.e\.|united arab emirates|dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|umm al quwain)\b/i;
const UK_SUPPLIER_HINTS =
  /\b(uk|u\.k\.|united kingdom|london|manchester|birmingham|edinburgh|glasgow|england|scotland|wales)\b/i;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function normalizeTaxId(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[\s-]+/g, "").toUpperCase();
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateUaeTrn(taxId: string): boolean {
  return UAE_TRN_REGEX.test(normalizeTaxId(taxId));
}

export function validateUkVat(taxId: string): boolean {
  return UK_VAT_REGEX.test(normalizeTaxId(taxId));
}

/**
 * Deterministic validation engine for arithmetic, duplicate detection,
 * UK VAT / UAE TRN compliance, and invoice date sanity.
 * Never relies on an LLM.
 */
export function runDeterministicValidators(
  input: ValidationInput
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const currency = input.currency.trim().toUpperCase();

  // 1. Arithmetic Check (MATH_MISMATCH)
  const expectedTotal = round2(input.subtotal + input.tax_amount);
  const totalDiff = Math.abs(expectedTotal - input.total_amount);
  if (totalDiff > 0.02) {
    issues.push({
      code: "MATH_MISMATCH",
      severity: "error",
      field: "total_amount",
      message: `Subtotal (${input.subtotal.toFixed(2)}) + Tax (${input.tax_amount.toFixed(2)}) = ${expectedTotal.toFixed(2)}, which differs from Total (${input.total_amount.toFixed(2)}) by ${totalDiff.toFixed(2)}.`,
    });
  }

  if (input.line_items.length > 0) {
    const lineSum = round2(
      input.line_items.reduce((acc, item) => acc + item.line_total, 0)
    );
    const diffFromSubtotal = Math.abs(lineSum - input.subtotal);
    const diffFromTotal = Math.abs(lineSum - input.total_amount);

    if (diffFromSubtotal > 0.05 && diffFromTotal > 0.05) {
      issues.push({
        code: "MATH_MISMATCH",
        severity: "error",
        field: "line_items",
        message: `Sum of line items (${lineSum.toFixed(2)}) differs from both subtotal (${input.subtotal.toFixed(2)}) and tax-inclusive total (${input.total_amount.toFixed(2)}) by more than 0.05.`,
      });
    }
  }

  // 2. Duplicate Check (DUPLICATE_FILE / DUPLICATE_INVOICE)
  if (input.duplicateContext?.hasDuplicateFileHash) {
    const ref = input.duplicateContext.duplicateFileDocumentId
      ? ` (existing doc: ${input.duplicateContext.duplicateFileDocumentId})`
      : "";
    issues.push({
      code: "DUPLICATE_FILE",
      severity: "error",
      field: null,
      message: `Exact file duplicate detected via SHA-256 hash match${ref}.`,
    });
  }

  if (input.duplicateContext?.hasDuplicateInvoice) {
    const ref = input.duplicateContext.duplicateInvoiceDocumentId
      ? ` (existing doc: ${input.duplicateContext.duplicateInvoiceDocumentId})`
      : "";
    issues.push({
      code: "DUPLICATE_INVOICE",
      severity: "error",
      field: "invoice_number",
      message: `Invoice #${input.invoice_number} for Tax ID ${input.supplier_tax_id} already exists as an approved or synced record${ref}.`,
    });
  }

  // 3. Tax ID Check (INVALID_TAX_ID)
  const cleanTaxId = normalizeTaxId(input.supplier_tax_id);
  const isUae =
    currency === "AED" || UAE_SUPPLIER_HINTS.test(input.supplier_name);
  const isUk =
    currency === "GBP" ||
    UK_SUPPLIER_HINTS.test(input.supplier_name) ||
    cleanTaxId.startsWith("GB");

  if (isUae) {
    if (!cleanTaxId) {
      issues.push({
        code: "INVALID_TAX_ID",
        severity: "warning",
        field: "supplier_tax_id",
        message:
          "UAE supplier or AED invoice is missing a 15-digit Tax Registration Number (TRN).",
      });
    } else if (!validateUaeTrn(cleanTaxId)) {
      issues.push({
        code: "INVALID_TAX_ID",
        severity: "error",
        field: "supplier_tax_id",
        message: `Invalid UAE TRN "${input.supplier_tax_id}". Expected 15 digits starting with 100 (e.g., 100123456789012).`,
      });
    }
  } else if (isUk) {
    if (!cleanTaxId) {
      issues.push({
        code: "INVALID_TAX_ID",
        severity: "warning",
        field: "supplier_tax_id",
        message:
          "UK supplier or GBP invoice is missing a UK VAT registration number.",
      });
    } else if (!validateUkVat(cleanTaxId)) {
      issues.push({
        code: "INVALID_TAX_ID",
        severity: "error",
        field: "supplier_tax_id",
        message: `Invalid UK VAT number "${input.supplier_tax_id}". Expected optional "GB" prefix followed by 9 or 12 digits.`,
      });
    }
  }

  // 4. Date Sanity (INVALID_DATE)
  const todayStr =
    input.referenceDate ?? new Date().toISOString().slice(0, 10);

  if (!input.invoice_date || !isValidIsoDate(input.invoice_date)) {
    issues.push({
      code: "INVALID_DATE",
      severity: "error",
      field: "invoice_date",
      message: `Invalid or missing invoice date "${input.invoice_date}". Expected YYYY-MM-DD.`,
    });
  } else {
    if (input.invoice_date > todayStr) {
      issues.push({
        code: "INVALID_DATE",
        severity: "warning",
        field: "invoice_date",
        message: `Invoice date (${input.invoice_date}) is in the future relative to ${todayStr}.`,
      });
    }

    if (input.due_date) {
      if (!isValidIsoDate(input.due_date)) {
        issues.push({
          code: "INVALID_DATE",
          severity: "error",
          field: "due_date",
          message: `Invalid due date "${input.due_date}". Expected YYYY-MM-DD.`,
        });
      } else if (input.due_date < input.invoice_date) {
        issues.push({
          code: "INVALID_DATE",
          severity: "error",
          field: "due_date",
          message: `Due date (${input.due_date}) is earlier than invoice date (${input.invoice_date}).`,
        });
      }
    }
  }

  return issues;
}
