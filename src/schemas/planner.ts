import { z } from "zod";

export const plannedTaskSchema = z.strictObject({
  id: z.string(),
  objective: z.string(),
  dependencies: z.array(z.string()),
  acceptanceCriteria: z.array(z.string()),
});

export const plannerSchema = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("executable"), objective: z.string(), tasks: z.array(plannedTaskSchema) }),
  z.strictObject({ outcome: z.literal("no_work"), objective: z.string(), reason: z.string().trim().min(1) }),
]);

export const plannerOutputSchema =
  z.toJSONSchema(plannerSchema);
