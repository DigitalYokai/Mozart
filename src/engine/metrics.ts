import type { ExecutionMetrics, ExecutionRole, RoleMetrics, WorkflowMetrics } from "../domain/metrics.js";
import type { VerificationEvidence } from "../domain/verification.js";

function emptyMetrics(): RoleMetrics {
  return {
    totalAttempts: 0,
    totalDurationMs: 0,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
    executionsWithUnavailableTokenUsage: 0,
  };
}

function accumulate(total: RoleMetrics, metrics?: ExecutionMetrics): void {
  total.totalAttempts++;
  total.totalDurationMs += metrics?.durationMs ?? 0;
  if (!metrics?.usage) {
    total.executionsWithUnavailableTokenUsage++;
    return;
  }
  total.usage.inputTokens += metrics.usage.inputTokens;
  total.usage.cachedInputTokens += metrics.usage.cachedInputTokens;
  total.usage.outputTokens += metrics.usage.outputTokens;
}

export class MetricsCollector {
  private metrics: WorkflowMetrics = this.emptySummary();
  private startedAt?: number;
  private endedAt?: number;

  record(role: ExecutionRole, metrics?: ExecutionMetrics): void {
    // The historical aggregate covers developer and reviewer executions only.
    if (role !== "planner") accumulate(this.metrics, metrics);
    accumulate(this.metrics[role], metrics);
    this.metrics.cumulativeComponentDurationMs += metrics?.durationMs ?? 0;
    if (metrics?.usage) {
      this.metrics.aggregateKnownUsage.inputTokens += metrics.usage.inputTokens;
      this.metrics.aggregateKnownUsage.cachedInputTokens += metrics.usage.cachedInputTokens;
      this.metrics.aggregateKnownUsage.outputTokens += metrics.usage.outputTokens;
    }
  }

  recordVerification(durationMs: number, evidence: VerificationEvidence[], failed = false): void {
    const total = this.metrics.verifier;
    total.invocations++;
    total.totalDurationMs += durationMs;
    this.metrics.cumulativeComponentDurationMs += durationMs;
    if (failed) total.infrastructureErrors++;
    for (const item of evidence) {
      if (item.commandExecuted ?? Boolean(item.result)) total.commandsExecuted++;
      switch (item.status) {
        case "passed": total.successfulChecks++; break;
        case "test_failure": total.failedChecks++; break;
        case "infrastructure_failure": total.infrastructureErrors++; break;
        case "timeout": total.timeouts++; break;
        case "inconclusive": total.inconclusiveResults++; break;
        case "unauthorized": total.unauthorizedChecks++; break;
      }
    }
  }

  start(): void {
    this.reset();
    this.startedAt = performance.now();
  }

  finish(): void {
    if (this.startedAt !== undefined && this.endedAt === undefined) this.endedAt = performance.now();
  }

  getSummary(): WorkflowMetrics {
    const snapshot = structuredClone(this.metrics);
    snapshot.elapsedMs = this.startedAt === undefined ? 0 : (this.endedAt ?? performance.now()) - this.startedAt;
    return snapshot;
  }

  reset(): void {
    this.metrics = this.emptySummary();
    this.startedAt = undefined;
    this.endedAt = undefined;
  }

  private emptySummary(): WorkflowMetrics {
    return { ...emptyMetrics(), planner: emptyMetrics(), developer: emptyMetrics(), reviewer: emptyMetrics(),
      verifier: { invocations: 0, commandsExecuted: 0, totalDurationMs: 0, successfulChecks: 0, failedChecks: 0, infrastructureErrors: 0, timeouts: 0, inconclusiveResults: 0, unauthorizedChecks: 0 },
      aggregateKnownUsage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, cumulativeComponentDurationMs: 0, elapsedMs: 0 };
  }
}
