import type {
  Planner,
  PlanningRequest,
} from "./domain/planner.js";

import type { MozartResult } from "./domain/mozart-result.js";

import { Orchestrator } from "./engine/orchestrator.js";
import { WorkflowFactory } from "./engine/workflow-factory.js";
import { ApprovalProvider } from "./domain/approval.js";
import { PlanningExecutionError } from "./domain/planning-error.js";

export class Mozart {
  constructor(
    private readonly planner: Planner,
    private readonly orchestrator: Orchestrator,
    private readonly approval: ApprovalProvider,
    private readonly factory = new WorkflowFactory(),
  ) { }

  async run(
    request: PlanningRequest,
    maxAttempts = 3,
  ): Promise<MozartResult> {
    this.orchestrator.startMetrics();
    try {
      console.log("[Mozart] Planning...");

      const startedAt = performance.now();
      let planning;
      try {
        planning = await this.planner.plan(request);
      } catch (error) {
        this.orchestrator.recordPlanning(error instanceof PlanningExecutionError
          ? error.metrics : { durationMs: performance.now() - startedAt });
        throw error;
      }
      this.orchestrator.recordPlanning(planning.metrics ?? { durationMs: performance.now() - startedAt });

      if (planning.plan.outcome === "no_work") {
        if (!planning.plan.reason.trim()) throw new Error("No-work outcome requires a reason");
        this.orchestrator.finishMetrics();
        return { status: "no_work", planning, metrics: this.getMetrics(), reason: planning.plan.reason };
      }

      const workflow = this.factory.create(
        planning.plan,
        maxAttempts,
        request.constraints,
      );
      const decision = await this.approval.approve(workflow);

      if (!decision.approved) {
        this.orchestrator.finishMetrics();
        return {
          status: "rejected",
          planning,
          metrics: this.getMetrics(),
          reason: decision.reason ?? "Workflow rejected",
        };
      }
      console.log("[Mozart] Workflow created");
      console.log(`[Mozart] Tasks: ${workflow.tasks.length}`);

      const execution =
        await this.orchestrator.executeWorkflow(workflow, { preserveMetrics: true });

      this.orchestrator.finishMetrics();
      const metrics = this.getMetrics();
      execution.metrics = metrics;

      return {
        status: "executed",
        planning,
        execution,
        metrics,
      };
    } finally {
      this.orchestrator.finishMetrics();
    }
  }

  getMetrics() { return this.orchestrator.getMetrics(); }
}
