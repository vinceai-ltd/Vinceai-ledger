import { describe, expect, it } from "vitest";
import { getErpConnector } from "./index";
import type { ValidatedErpBill } from "./types";

const sampleBill: ValidatedErpBill = {
  documentId: "doc_1234567890",
  sha256: "abcdef1234567890abcdef1234567890",
  supplierName: "Emirates Cloud Services LLC",
  supplierTaxId: "100123456789012",
  invoiceNumber: "INV-2026-042",
  invoiceDate: "2026-12-01",
  dueDate: "2026-12-31",
  currency: "AED",
  subtotal: 2000,
  taxAmount: 100,
  totalAmount: 2100,
  language: "bilingual",
  lineItems: [
    {
      description: "Managed Cloud Hosting",
      quantity: 2,
      unit_price: 1000,
      tax_rate: 5,
      line_total: 2000,
    },
  ],
};

describe("ERP Connectors (Sandbox Dry-Run)", () => {
  it("builds and validates Zoho Books bill payload in dry-run mode", async () => {
    const zoho = getErpConnector("zoho");
    const result = await zoho.syncBill(sampleBill, {
      sandboxMode: true,
      config: { organizationId: "org_demo" },
    });

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("zoho");
    expect(result.mode).toBe("sandbox_dry_run");
    expect(result.externalId).toMatch(/^zoho-dryrun-/);
    expect(result.payload).toMatchObject({
      vendor_name: "Emirates Cloud Services LLC",
      bill_number: "INV-2026-042",
      currency_code: "AED",
      total: 2100,
    });
  });

  it("builds and validates Odoo account.move (in_invoice) JSON-RPC envelope in dry-run mode", async () => {
    const odoo = getErpConnector("odoo");
    const result = await odoo.syncBill(sampleBill, {
      sandboxMode: true,
      config: { database: "vince_demo" },
    });

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("odoo");
    expect(result.mode).toBe("sandbox_dry_run");
    expect(result.externalId).toMatch(/^odoo-dryrun-/);
    expect(result.response).toMatchObject({
      model: "account.move",
      move_type: "in_invoice",
    });
  });
});
