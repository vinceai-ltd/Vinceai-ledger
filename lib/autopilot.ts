import type { ConfidenceScores, ValidationIssue } from "./types";

export interface AutopilotEligibilityInput {
  status: string;
  flags: ValidationIssue[];
  confidence: ConfidenceScores | null;
  minConfidence: number;
}

export interface AutopilotEligibilityResult {
  eligible: boolean;
  reason: string;
}

/**
 * First-principles straight-through processing gate:
 * Only documents with zero deterministic validation flags (errors or warnings)
 * and overall AI confidence >= threshold are eligible for zero-touch ERP posting.
 */
export function evaluateAutopilotEligibility(
  input: AutopilotEligibilityInput
): AutopilotEligibilityResult {
  if (input.status !== "needs_review") {
    return {
      eligible: false,
      reason: `Status is "${input.status}", expected "needs_review".`,
    };
  }

  const errors = input.flags.filter((f) => f.severity === "error");
  if (errors.length > 0) {
    return {
      eligible: false,
      reason: `Blocked by ${errors.length} deterministic error flag(s): ${errors.map((e) => e.code).join(", ")}.`,
    };
  }

  const warnings = input.flags.filter((f) => f.severity === "warning");
  if (warnings.length > 0) {
    return {
      eligible: false,
      reason: `Held for review due to ${warnings.length} warning flag(s): ${warnings.map((w) => w.code).join(", ")}.`,
    };
  }

  const overall = input.confidence?.overall ?? 0;
  if (overall < input.minConfidence) {
    return {
      eligible: false,
      reason: `AI confidence ${(overall * 100).toFixed(0)}% is below Autopilot threshold ${(input.minConfidence * 100).toFixed(0)}%.`,
    };
  }

  return {
    eligible: true,
    reason: `Verified clean (0 flags, ${(overall * 100).toFixed(0)}% confidence).`,
  };
}
