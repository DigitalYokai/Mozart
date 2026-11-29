import { Plan } from "./plan.js";
import { ExecutionMetrics } from "./metrics.js"

export interface PlanningRequest {
  objective: string;
  constraints: string[];
}

export interface PlanningResult {
  plan: Plan;
  metrics?: ExecutionMetrics;
}

export interface Planner {
  plan(request: PlanningRequest): Promise<PlanningResult>;
}
