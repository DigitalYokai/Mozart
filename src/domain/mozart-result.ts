import type { PlanningResult } from "./planner.js";
import type { WorkflowResult } from "./workflow-result.js";
import type { WorkflowMetrics } from "./metrics.js";

export type MozartResult =
  | {
    status: "rejected";
    planning: PlanningResult;
    metrics: WorkflowMetrics;
    reason?: string;
  }
  | {
    status: "executed";
    planning: PlanningResult;
    metrics: WorkflowMetrics;
    execution: WorkflowResult;
  };
