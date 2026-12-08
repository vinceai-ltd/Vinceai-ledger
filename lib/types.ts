import { z } from "zod";

export const SUPPORTED_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export const SUPPORTED_CURRENCIES = ["GBP", "AED", "SAR", "USD", "EUR"] as const;

export const DOCUMENT_STATUSES = [
  "processing",
  "needs_review",
  "approved",
  "synced",
  "failed",
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const LineItemSchema = z.object({
  description: z.string().min(1, "Description is required"),
  quantity: z.number().finite(),
  unit_price: z.number().finite(),
  tax_rate: z.number().finite().min(0).max(100),
  line_total: z.number().finite(),
});

export type LineItem = z.infer<typeof LineItemSchema>;

export const ConfidenceScoresSchema = z.object({
  overall: z.number().min(0).max(1),
  supplier: z.number().min(0).max(1),
  tax_id: z.number().min(0).max(1),
  totals: z.number().min(0).max(1),
});

export type ConfidenceScores = z.infer<typeof ConfidenceScoresSchema>;

export const ExtractionOutputSchema = z.object({
  language: z.enum(["en", "ar", "bilingual"]),
  supplier_name: z.string(),
  supplier_tax_id: z.string().nullable().optional().transform((v) => v ?? ""),
  invoice_number: z.string(),
  invoice_date: z.string(),
  due_date: z.string().nullable().optional().transform((v) => v || null),
  currency: z.string().min(3).max(5).transform((v) => v.toUpperCase()),
  subtotal: z.number().finite(),
  tax_amount: z.number().finite(),
  total_amount: z.number().finite(),
  line_items: z.array(LineItemSchema),
  confidence_scores: ConfidenceScoresSchema,
});

export type ExtractionOutput = z.infer<typeof ExtractionOutputSchema>;

export const DraftUpdateSchema = z.object({
  language: z.enum(["en", "ar", "bilingual"]),
  supplier_name: z.string().min(1, "Supplier name is required"),
  supplier_tax_id: z.string().default(""),
  invoice_number: z.string().min(1, "Invoice number is required"),
  invoice_date: z.string().min(1, "Invoice date is required"),
  due_date: z.string().nullable().optional().transform((v) => (v && v.trim() ? v.trim() : null)),
  currency: z.string().min(3).max(5).transform((v) => v.trim().toUpperCase()),
  subtotal: z.number().finite(),
  tax_amount: z.number().finite(),
  total_amount: z.number().finite(),
  line_items: z.array(LineItemSchema),
  gl_account: z.string().optional(),
  tax_category: z.string().optional(),
  override_warnings: z.boolean().optional(),
});

export type DraftUpdateInput = z.infer<typeof DraftUpdateSchema>;

export const SyncRequestSchema = z.object({
  provider: z.enum(["zoho", "odoo"]).optional(),
  override_warnings: z.boolean().optional(),
  approve_only: z.boolean().optional(),
});

export const ErpSettingsUpdateSchema = z.object({
  activeProvider: z.enum(["zoho", "odoo"]),
  zoho: z.object({
    sandboxMode: z.boolean(),
    regionDomain: z.string().url().optional().or(z.literal("")),
    organizationId: z.string().optional(),
    defaultExpenseAccount: z.string().optional(),
    accessToken: z.string().optional(),
  }),
  odoo: z.object({
    sandboxMode: z.boolean(),
    url: z.string().url().optional().or(z.literal("")),
    database: z.string().optional(),
    journalCode: z.string().optional(),
    username: z.string().optional(),
    apiKey: z.string().optional(),
  }),
});

export const ErpTestSchema = z.object({
  provider: z.enum(["zoho", "odoo"]),
});

export type ValidationSeverity = "error" | "warning";

export type ValidationCode =
  | "MATH_MISMATCH"
  | "DUPLICATE_FILE"
  | "DUPLICATE_INVOICE"
  | "INVALID_TAX_ID"
  | "INVALID_DATE"
  | "SECURITY_ALERT";

export interface ValidationIssue {
  code: ValidationCode;
  severity: ValidationSeverity;
  field: string | null;
  message: string;
}
