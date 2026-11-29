import type { ExecutionMetrics } from "./metrics.js";

export class PlanningExecutionError extends Error {
  constructor(cause: unknown, public readonly metrics: ExecutionMetrics) {
    super(`Planner execution failed: ${String(cause)}`, { cause });
    this.name = "PlanningExecutionError";
  }
}
