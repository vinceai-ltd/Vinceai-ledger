import { describe, expect, it } from "vitest";
import { evaluateAutopilotEligibility } from "./autopilot";

describe("Autopilot Zero-Touch Eligibility", () => {
  it("approves clean needs_review document above confidence threshold", () => {
    const res = evaluateAutopilotEligibility({
      status: "needs_review",
      flags: [],
      confidence: { overall: 0.94, supplier: 0.98, tax_id: 0.95, totals: 0.99 },
      minConfidence: 0.85,
    });
    expect(res.eligible).toBe(true);
  });

  it("blocks document with deterministic error or warning flags", () => {
    const withError = evaluateAutopilotEligibility({
      status: "needs_review",
      flags: [
        {
          code: "MATH_MISMATCH",
          severity: "error",
          field: "total_amount",
          message: "Mismatch",
        },
      ],
      confidence: { overall: 0.99, supplier: 0.99, tax_id: 0.99, totals: 0.99 },
      minConfidence: 0.85,
    });
    expect(withError.eligible).toBe(false);

    const withWarning = evaluateAutopilotEligibility({
      status: "needs_review",
      flags: [
        {
          code: "INVALID_TAX_ID",
          severity: "warning",
          field: "supplier_tax_id",
          message: "Missing TRN",
        },
      ],
      confidence: { overall: 0.99, supplier: 0.99, tax_id: 0.99, totals: 0.99 },
      minConfidence: 0.85,
    });
    expect(withWarning.eligible).toBe(false);
  });

  it("holds document below confidence threshold for human triage", () => {
    const res = evaluateAutopilotEligibility({
      status: "needs_review",
      flags: [],
      confidence: { overall: 0.72, supplier: 0.8, tax_id: 0.65, totals: 0.75 },
      minConfidence: 0.85,
    });
    expect(res.eligible).toBe(false);
  });
});
