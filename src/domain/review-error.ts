export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewError";
  }
}
import type { ExecutionMetrics } from "./metrics.js";

export class ReviewExecutionError extends Error {
  constructor(cause: unknown, public readonly metrics: ExecutionMetrics) {
    super(`Reviewer execution failed: ${String(cause)}`, { cause });
    this.name = "ReviewExecutionError";
  }
}
