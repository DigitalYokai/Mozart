import type { PlanningResult } from "./planner.js";
import type { WorkflowResult } from "./workflow-result.js";
import type { WorkflowMetrics } from "./metrics.js";

export type MozartResult =
  | {
    status: "no_work";
    planning: PlanningResult;
    metrics: WorkflowMetrics;
    reason: string;
  }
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
