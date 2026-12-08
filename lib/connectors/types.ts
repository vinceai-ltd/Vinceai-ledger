import type { LineItem } from "../types";

export type ErpProvider = "zoho" | "odoo";

export interface ValidatedErpBill {
  documentId: string;
  sha256: string;
  supplierName: string;
  supplierTaxId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  currency: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  lineItems: LineItem[];
  language: string;
}

export interface ErpTestResult {
  ok: boolean;
  provider: ErpProvider;
  mode: "live" | "sandbox_dry_run";
  message: string;
  details?: Record<string, unknown>;
}

export interface ErpSyncResult {
  ok: boolean;
  provider: ErpProvider;
  mode: "live" | "sandbox_dry_run";
  externalId: string;
  payload: Record<string, unknown>;
  response: Record<string, unknown>;
}

export interface ErpConnector {
  provider: ErpProvider;
  hasLiveCredentials(): boolean;
  testConnection(config: Record<string, unknown>): Promise<ErpTestResult>;
  syncBill(
    bill: ValidatedErpBill,
    options: { sandboxMode: boolean; config: Record<string, unknown> }
  ): Promise<ErpSyncResult>;
}
