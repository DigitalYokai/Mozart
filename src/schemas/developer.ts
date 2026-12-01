import { z } from "zod";

export const blockerSchema = z.strictObject({
  requiredOperation: z.string().min(1), necessity: z.string().min(1),
  evidence: z.string().min(1), limitation: z.string().min(1),
  alternatives: z.string().min(1), alternativesInsufficient: z.string().min(1),
  intervention: z.string().min(1), workingDirectory: z.string().min(1),
  suggestedCommands: z.array(z.string()), verification: z.string().min(1),
  commandEventIds: z.array(z.string()),
});

const common = {
  success: z.boolean(),
  summary: z.string(),
  filesChanged: z.array(z.string()),
  testsPassed: z.boolean().nullable(),
  issues: z.array(z.string()),
};

// Legacy integrations may omit the new fields; Codex receives the strict wire schema.
export const developerSchema = z.strictObject({ ...common,
  outcome: z.enum(["success", "implementation_failure", "environmental_blocker"]).optional(),
  blocker: blockerSchema.nullable().optional(),
  resolutionEvidence: z.string().nullable().optional(),
}).superRefine((value, ctx) => {
  if (value.outcome && ((value.outcome === "success") !== value.success || (value.outcome === "environmental_blocker") !== !!value.blocker)) {
    ctx.addIssue({ code: "custom", message: "Outcome, success, and blocker are inconsistent" });
  }
});

export const developerOutputSchema = z.toJSONSchema(z.strictObject({ ...common,
  outcome: z.enum(["success", "implementation_failure", "environmental_blocker"]),
  blocker: blockerSchema.nullable(),
  resolutionEvidence: z.string().nullable(),
}));
