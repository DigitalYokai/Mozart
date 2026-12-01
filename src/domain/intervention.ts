import type { z } from "zod";
import { blockerSchema } from "../schemas/developer.js";

export type EnvironmentalBlocker = z.infer<typeof blockerSchema>;
export interface InterventionRequest {
  taskId: string;
  blocker: EnvironmentalBlocker;
  commandEvents: { id: string; status: string; exitCode: number | null }[];
}
export interface InterventionProvider {
  request(request: InterventionRequest): Promise<{ action: "continue"; description: string } | { action: "abort" }>;
}
