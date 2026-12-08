import { describe, expect, it } from "vitest";
import {
  runDeterministicValidators,
  validateUaeTrn,
  validateUkVat,
  type ValidationInput,
} from "./validators";

function baseValidInvoice(
  overrides: Partial<ValidationInput> = {}
): ValidationInput {
  return {
    supplier_name: "Al Futtaim Supplies LLC",
    supplier_tax_id: "100123456789012",
    invoice_number: "INV-2026-001",
    invoice_date: "2026-12-01",
    due_date: "2026-12-31",
    currency: "AED",
    subtotal: 1000,
    tax_amount: 50,
    total_amount: 1050,
    line_items: [
      {
        description: "Cloud infrastructure services",
        quantity: 1,
        unit_price: 1000,
        tax_rate: 5,
        line_total: 1000,
      },
    ],
    referenceDate: "2026-12-08",
    ...overrides,
  };
}

describe("UAE TRN Validation", () => {
  it("accepts a valid 15-digit UAE TRN starting with 100", () => {
    expect(validateUaeTrn("100123456789012")).toBe(true);
    expect(validateUaeTrn("100 1234 5678 9012")).toBe(true);
    const flags = runDeterministicValidators(baseValidInvoice());
    expect(flags.filter((f) => f.code === "INVALID_TAX_ID")).toHaveLength(0);
  });

  it("rejects UAE TRN not starting with 100 or wrong length", () => {
    expect(validateUaeTrn("200123456789012")).toBe(false);
    expect(validateUaeTrn("10012345678901")).toBe(false); // 14 digits
    expect(validateUaeTrn("1001234567890123")).toBe(false); // 16 digits

    const flags = runDeterministicValidators(
      baseValidInvoice({ supplier_tax_id: "200123456789012" })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "INVALID_TAX_ID",
        severity: "error",
        field: "supplier_tax_id",
      })
    );
  });

  it("emits warning when AED invoice has missing TRN", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({ supplier_tax_id: "" })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "INVALID_TAX_ID",
        severity: "warning",
      })
    );
  });
});

describe("UK VAT Validation", () => {
  it("accepts valid 9-digit and 12-digit UK VAT numbers with or without GB prefix", () => {
    expect(validateUkVat("GB123456789")).toBe(true);
    expect(validateUkVat("gb 123 4567 89")).toBe(true);
    expect(validateUkVat("123456789")).toBe(true);
    expect(validateUkVat("GB123456789012")).toBe(true);

    const flags = runDeterministicValidators(
      baseValidInvoice({
        supplier_name: "Thames Valley Consulting Ltd",
        supplier_tax_id: "GB123456789",
        currency: "GBP",
        subtotal: 500,
        tax_amount: 100,
        total_amount: 600,
        line_items: [
          {
            description: "Advisory retainer",
            quantity: 1,
            unit_price: 500,
            tax_rate: 20,
            line_total: 500,
          },
        ],
      })
    );
    expect(flags).toHaveLength(0);
  });

  it("flags malformed UK VAT number as error", () => {
    expect(validateUkVat("GB12345")).toBe(false);
    expect(validateUkVat("US123456789")).toBe(false);

    const flags = runDeterministicValidators(
      baseValidInvoice({
        supplier_name: "London Office Supplies",
        supplier_tax_id: "GB12345",
        currency: "GBP",
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "INVALID_TAX_ID",
        severity: "error",
        field: "supplier_tax_id",
      })
    );
  });
});

describe("Arithmetic Check (MATH_MISMATCH)", () => {
  it("flags mismatch when subtotal + tax_amount differs from total_amount by > 0.02", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        subtotal: 1000,
        tax_amount: 50,
        total_amount: 1055,
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "MATH_MISMATCH",
        severity: "error",
        field: "total_amount",
      })
    );
  });

  it("allows minor rounding tolerance <= 0.02 on totals", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        subtotal: 100.0,
        tax_amount: 5.01,
        total_amount: 105.02,
        line_items: [
          {
            description: "Item",
            quantity: 1,
            unit_price: 100,
            tax_rate: 5,
            line_total: 100,
          },
        ],
      })
    );
    expect(flags.filter((f) => f.code === "MATH_MISMATCH")).toHaveLength(0);
  });

  it("flags mismatch when line_items sum differs from both subtotal and total_amount by > 0.05", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        subtotal: 1000,
        tax_amount: 50,
        total_amount: 1050,
        line_items: [
          {
            description: "Line A",
            quantity: 1,
            unit_price: 800,
            tax_rate: 5,
            line_total: 800,
          },
        ],
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "MATH_MISMATCH",
        severity: "error",
        field: "line_items",
      })
    );
  });

  it("accepts tax-inclusive line items whose sum matches total_amount", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        subtotal: 1000,
        tax_amount: 50,
        total_amount: 1050,
        line_items: [
          {
            description: "Tax-inclusive line",
            quantity: 1,
            unit_price: 1050,
            tax_rate: 5,
            line_total: 1050,
          },
        ],
      })
    );
    expect(flags.filter((f) => f.code === "MATH_MISMATCH")).toHaveLength(0);
  });
});

describe("Duplicate & Date Sanity Checks", () => {
  it("flags duplicate file hash and duplicate invoice", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        duplicateContext: {
          hasDuplicateFileHash: true,
          duplicateFileDocumentId: "doc_abc",
          hasDuplicateInvoice: true,
          duplicateInvoiceDocumentId: "doc_xyz",
        },
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({ code: "DUPLICATE_FILE", severity: "error" })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({ code: "DUPLICATE_INVOICE", severity: "error" })
    );
  });

  it("flags due_date earlier than invoice_date as error and future invoice_date as warning", () => {
    const flags = runDeterministicValidators(
      baseValidInvoice({
        invoice_date: "2026-12-20",
        due_date: "2026-12-10",
        referenceDate: "2026-12-08",
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "INVALID_DATE",
        severity: "warning",
        field: "invoice_date",
      })
    );
    expect(flags).toContainEqual(
      expect.objectContaining({
        code: "INVALID_DATE",
        severity: "error",
        field: "due_date",
      })
    );
  });
});
