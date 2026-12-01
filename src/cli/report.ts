import type { MozartResult } from "../domain/mozart-result.js";
import type { WorkflowMetrics } from "../domain/metrics.js";
import { safeDiagnostic } from "../domain/diagnostics.js";

export function formatMetrics(metrics: WorkflowMetrics, retries?: number, skipVerification = false): string {
  const v = metrics.verifier;
  const usage = metrics.aggregateKnownUsage;
  const unavailable = metrics.planner.executionsWithUnavailableTokenUsage + metrics.developer.executionsWithUnavailableTokenUsage + metrics.reviewer.executionsWithUnavailableTokenUsage;
  return [
    `Developer attempts: ${metrics.developer.totalAttempts}; retries: ${retries === undefined ? "unavailable" : retries}`,
    `Reviewer invocations: ${metrics.reviewer.totalAttempts}`,
    skipVerification ? "Independent verification: skipped" : `Verification: ${v.invocations} invocations, ${v.commandsExecuted} commands, ${v.successfulChecks} passed, ${v.failedChecks} failed, ${v.infrastructureErrors} infrastructure errors, ${v.timeouts} timeouts, ${v.unauthorizedChecks} unauthorized, ${v.inconclusiveResults} inconclusive`,
    `Elapsed: ${metrics.elapsedMs.toFixed(0)} ms`,
    `Known input tokens: ${usage.inputTokens} (cached: ${usage.cachedInputTokens}; uncached: ${usage.inputTokens - usage.cachedInputTokens}); output tokens: ${usage.outputTokens}`,
    `Executions with unavailable token usage: ${unavailable}`,
  ].join("\n");
}

export function formatReport(result: MozartResult, skipVerification = false): string {
  if (result.status !== "executed") return [`Outcome: ${result.status}`, `Reason: ${result.reason ?? "not provided"}`, formatMetrics(result.metrics, 0, skipVerification)].join("\n");
  const e = result.execution;
  const retries = e.implementationRetries ?? Math.max(0, result.metrics.developer.totalAttempts - e.completedTasks - e.failedTasks);
  return [`Outcome: ${e.status}`, `Tasks: ${e.completedTasks} completed, ${e.failedTasks} failed, ${e.pendingTasks} pending, ${e.blockedTasks} blocked`, ...(e.failure ? [safeDiagnostic(`${e.status === "blocked" ? "Blocked" : "Failed"} task: ${e.failure.taskId}\n${e.failure.output}`)] : []), formatMetrics(result.metrics, retries, skipVerification)].join("\n");
}
