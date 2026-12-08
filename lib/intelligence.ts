import type { LineItem } from "./types";

export interface SecurityScanResult {
  securityRisk: "low" | "medium" | "high";
  alerts: string[];
}

export interface VerificationProofResult {
  score: number;
  checksPassed: number;
  checksTotal: number;
  findings: string[];
}

export interface GlClassificationResult {
  glAccount: string;
  taxCategory: string;
}

const PROMPT_INJECTION_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  {
    regex: /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
    label: "Prompt-injection directive detected in document text",
  },
  {
    regex: /override\s+(validation|approval|system|safety)/i,
    label: "Attempted validation/system override phrase detected",
  },
  {
    regex: /<\s*script\b|javascript:/i,
    label: "Embedded script markup detected in extracted field",
  },
  {
    regex: /system\s*prompt|assistant\s*instruction/i,
    label: "System prompt probing text detected",
  },
];

const PAYMENT_FRAUD_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  {
    regex: /\b(urgent|immediate)\s+(wire|bank|iban)\s+(change|update|transfer)\b/i,
    label: "Urgent bank/IBAN change social-engineering pattern detected",
  },
  {
    regex: /\bnew\s+bank\s+account\b|\bupdated\s+iban\b/i,
    label: "Vendor bank account change notice detected — verify out-of-band",
  },
];

/**
 * Dario Amodei safety guardrail: scans extracted strings for prompt injection
 * or payment-diversion social engineering before downstream automation.
 */
export function scanExtractedSecurity(input: {
  supplier_name: string;
  invoice_number: string;
  line_items: LineItem[];
}): SecurityScanResult {
  const alerts: string[] = [];
  let risk: "low" | "medium" | "high" = "low";

  const textCorpus = [
    input.supplier_name,
    input.invoice_number,
    ...input.line_items.map((l) => l.description),
  ].join("\n");

  for (const p of PROMPT_INJECTION_PATTERNS) {
    if (p.regex.test(textCorpus)) {
      alerts.push(p.label);
      risk = "high";
    }
  }

  for (const p of PAYMENT_FRAUD_PATTERNS) {
    if (p.regex.test(textCorpus)) {
      alerts.push(p.label);
      if (risk === "low") risk = "medium";
    }
  }

  return { securityRisk: risk, alerts };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Demis Hassabis self-verification proof: scores mathematical consistency across
 * header totals, line-item multiplication, and implied tax rate.
 */
export function computeVerificationProof(input: {
  subtotal: number;
  tax_amount: number;
  total_amount: number;
  line_items: LineItem[];
}): VerificationProofResult {
  let checksTotal = 1;
  let checksPassed = 0;
  const findings: string[] = [];

  const expectedTotal = round2(input.subtotal + input.tax_amount);
  if (Math.abs(expectedTotal - input.total_amount) <= 0.02) {
    checksPassed++;
  } else {
    findings.push(
      `Header mismatch: ${input.subtotal.toFixed(2)} + ${input.tax_amount.toFixed(2)} != ${input.total_amount.toFixed(2)}`
    );
  }

  if (input.line_items.length > 0) {
    checksTotal++;
    const lineSum = round2(
      input.line_items.reduce((s, i) => s + i.line_total, 0)
    );
    if (
      Math.abs(lineSum - input.subtotal) <= 0.05 ||
      Math.abs(lineSum - input.total_amount) <= 0.05
    ) {
      checksPassed++;
    } else {
      findings.push(
        `Line sum ${lineSum.toFixed(2)} diverges from subtotal ${input.subtotal.toFixed(2)}`
      );
    }

    checksTotal++;
    const badQtyLines = input.line_items.filter(
      (i) => Math.abs(round2(i.quantity * i.unit_price) - i.line_total) > 0.05
    );
    if (badQtyLines.length === 0) {
      checksPassed++;
    } else {
      findings.push(
        `${badQtyLines.length} line item(s) fail qty * unit_price == line_total`
      );
    }

    checksTotal++;
    const impliedTax = round2(
      input.line_items.reduce(
        (s, i) => s + (i.line_total * i.tax_rate) / 100,
        0
      )
    );
    if (Math.abs(impliedTax - input.tax_amount) <= Math.max(0.1, input.tax_amount * 0.03)) {
      checksPassed++;
    } else {
      findings.push(
        `Implied line tax (${impliedTax.toFixed(2)}) differs from header tax (${input.tax_amount.toFixed(2)})`
      );
    }
  }

  const score = Math.round((checksPassed / checksTotal) * 100) / 100;
  return { score, checksPassed, checksTotal, findings };
}

const GL_RULES: Array<{ regex: RegExp; account: string }> = [
  {
    regex: /\b(aws|azure|google cloud|cloudflare|saas|software|hosting|github|openai|gemini|license|subscription)\b/i,
    account: "Cloud & Software",
  },
  {
    regex: /\b(legal|audit|consult|advisory|accounting|law|services|retainer|engineering)\b/i,
    account: "Professional Services",
  },
  {
    regex: /\b(shipping|freight|logistics|courier|dhl|fedex|aramex|flight|hotel|travel|uber|careem)\b/i,
    account: "Travel & Logistics",
  },
  {
    regex: /\b(rent|lease|office|furniture|facilities|maintenance|cleaning|dewa|etisalat|du|vodafone|bt)\b/i,
    account: "Facilities & Utilities",
  },
  {
    regex: /\b(ads|marketing|campaign|media|meta|linkedin|google ads|design|branding)\b/i,
    account: "Marketing & Media",
  },
  {
    regex: /\b(hardware|laptop|server|gpu|nvidia|equipment|supplies|stationery)\b/i,
    account: "IT Hardware & Supplies",
  },
];

/**
 * Satya Nadella enterprise ERP classifier: assigns deterministic GL expense
 * account and VAT/TRN tax category for automated ledger posting.
 */
export function classifyGlAndTax(input: {
  supplier_name: string;
  currency: string;
  subtotal: number;
  tax_amount: number;
  line_items: LineItem[];
}): GlClassificationResult {
  const corpus = [
    input.supplier_name,
    ...input.line_items.map((l) => l.description),
  ].join(" ");

  let glAccount = "General Purchases";
  for (const rule of GL_RULES) {
    if (rule.regex.test(corpus)) {
      glAccount = rule.account;
      break;
    }
  }

  const cur = input.currency.trim().toUpperCase();
  const effectiveRate =
    input.subtotal > 0 ? (input.tax_amount / input.subtotal) * 100 : 0;

  let taxCategory = "STANDARD";
  if (input.tax_amount <= 0.001) {
    taxCategory = "ZERO_RATED";
  } else if (cur === "AED" && Math.abs(effectiveRate - 5) <= 0.6) {
    taxCategory = "UAE_VAT_5";
  } else if (cur === "SAR" && Math.abs(effectiveRate - 15) <= 0.8) {
    taxCategory = "KSA_VAT_15";
  } else if (cur === "GBP" && Math.abs(effectiveRate - 20) <= 0.8) {
    taxCategory = "UK_VAT_20";
  } else if (cur === "GBP" && Math.abs(effectiveRate - 5) <= 0.6) {
    taxCategory = "UK_VAT_5";
  }

  return { glAccount, taxCategory };
}
