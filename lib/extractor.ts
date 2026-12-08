import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { getSecret } from "./cf-env";
import { ExtractionOutputSchema, type ExtractionOutput } from "./types";

const EXTRACTION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    language: {
      type: Type.STRING,
      format: "enum",
      enum: ["en", "ar", "bilingual"],
      description:
        "Document primary language: 'en' for English, 'ar' for Arabic, 'bilingual' if both English and Arabic appear.",
    },
    supplier_name: {
      type: Type.STRING,
      description:
        "Legal or trading name of the vendor/supplier issuing the invoice.",
    },
    supplier_tax_id: {
      type: Type.STRING,
      nullable: true,
      description:
        "Supplier VAT / TRN registration number (e.g. 15-digit UAE TRN starting with 100, or UK VAT GBxxxxxxxxx). Empty string or null if absent.",
    },
    invoice_number: {
      type: Type.STRING,
      description: "Invoice or receipt reference number.",
    },
    invoice_date: {
      type: Type.STRING,
      description: "Invoice issue date formatted strictly as YYYY-MM-DD.",
    },
    due_date: {
      type: Type.STRING,
      nullable: true,
      description:
        "Payment due date formatted strictly as YYYY-MM-DD, or null if not stated.",
    },
    currency: {
      type: Type.STRING,
      description:
        "3-letter ISO 4217 currency code (e.g. GBP, AED, SAR, USD, EUR).",
    },
    subtotal: {
      type: Type.NUMBER,
      description: "Pre-tax subtotal amount as a numeric value.",
    },
    tax_amount: {
      type: Type.NUMBER,
      description: "Total VAT / GST / tax amount as a numeric value (0 if none).",
    },
    total_amount: {
      type: Type.NUMBER,
      description: "Grand total payable amount including tax.",
    },
    line_items: {
      type: Type.ARRAY,
      description: "Individual invoice/receipt line items.",
      items: {
        type: Type.OBJECT,
        properties: {
          description: {
            type: Type.STRING,
            description:
              "Item or service description (preserve Arabic or English text accurately).",
          },
          quantity: {
            type: Type.NUMBER,
            description: "Line quantity (default 1 if omitted).",
          },
          unit_price: {
            type: Type.NUMBER,
            description: "Unit price before or per line convention.",
          },
          tax_rate: {
            type: Type.NUMBER,
            description:
              "Tax percentage for the line item (e.g. 5, 15, 20, or 0).",
          },
          line_total: {
            type: Type.NUMBER,
            description: "Total amount for this line item.",
          },
        },
        required: [
          "description",
          "quantity",
          "unit_price",
          "tax_rate",
          "line_total",
        ],
      },
    },
    confidence_scores: {
      type: Type.OBJECT,
      properties: {
        overall: {
          type: Type.NUMBER,
          description: "Overall extraction confidence from 0.0 to 1.0.",
        },
        supplier: {
          type: Type.NUMBER,
          description: "Confidence in supplier_name from 0.0 to 1.0.",
        },
        tax_id: {
          type: Type.NUMBER,
          description: "Confidence in supplier_tax_id from 0.0 to 1.0.",
        },
        totals: {
          type: Type.NUMBER,
          description:
            "Confidence in subtotal, tax_amount, and total_amount from 0.0 to 1.0.",
        },
      },
      required: ["overall", "supplier", "tax_id", "totals"],
    },
  },
  required: [
    "language",
    "supplier_name",
    "supplier_tax_id",
    "invoice_number",
    "invoice_date",
    "due_date",
    "currency",
    "subtotal",
    "tax_amount",
    "total_amount",
    "line_items",
    "confidence_scores",
  ],
};

const SYSTEM_PROMPT = `You are a high-precision financial document extraction engine for UK and GCC SME accounting (Vince Ledger).
Analyze the attached PDF or image invoice/receipt carefully. It may be in English, Arabic, or bilingual (English + Arabic).
Rules:
1. Extract exact printed values; do NOT invent missing numbers or alter arithmetic to force totals to match.
2. Convert dates to strict ISO YYYY-MM-DD format. If due_date is not present, return null.
3. Convert Arabic-Indic numerals (٠١٢٣٤٥٦٧٨٩) to Western digits for all numeric fields, dates, invoice numbers, and tax IDs.
4. For currency, normalize symbols (£ -> GBP, د.إ / AED -> AED, ر.س / SAR -> SAR, $ -> USD, € -> EUR).
5. Preserve supplier_name and line item descriptions faithfully (including Arabic text when present).
6. Extract UAE 15-digit TRN (usually starting with 100) or UK VAT number (e.g. GB123456789) into supplier_tax_id if shown.
7. Provide realistic confidence_scores between 0.0 and 1.0 based on legibility and certainty.`;

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export async function extractInvoiceWithGemini(
  fileBytes: Uint8Array,
  mimeType: string
): Promise<{
  output: ExtractionOutput;
  rawJson: string;
  modelName: string;
  latencyMs: number;
}> {
  const apiKey = getSecret("GEMINI_API_KEY");
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to Worker secrets or .env to run AI extraction."
    );
  }

  const startedAt = Date.now();
  const ai = new GoogleGenAI({ apiKey });
  const candidateModels = ["gemini-3.5-flash", "gemini-3.5-flash-lite"];
  let modelName = candidateModels[0];
  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null =
    null;
  let lastError: unknown = null;

  for (const candidate of candidateModels) {
    try {
      modelName = candidate;
      response = await ai.models.generateContent({
        model: candidate,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: uint8ToBase64(fileBytes),
                },
              },
              {
                text: SYSTEM_PROMPT,
              },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: EXTRACTION_RESPONSE_SCHEMA,
          temperature: 0.1,
        },
      });
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!response) {
    throw lastError instanceof Error
      ? lastError
      : new Error("All Gemini extraction models failed.");
  }

  const latencyMs = Date.now() - startedAt;
  const rawText = response.text;
  if (!rawText) {
    throw new Error("Gemini returned an empty response during extraction.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Gemini returned invalid JSON output.");
  }

  const validated = ExtractionOutputSchema.safeParse(parsed);
  if (!validated.success) {
    throw new Error(
      `Extracted JSON failed schema validation: ${validated.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`
    );
  }

  return {
    output: validated.data,
    rawJson: rawText,
    modelName,
    latencyMs,
  };
}
