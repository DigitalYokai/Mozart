export interface TokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface ExecutionMetrics {
  durationMs: number;
  usage?: TokenUsage;
}

export interface RoleMetrics {
  totalAttempts: number;
  totalDurationMs: number;
  usage: TokenUsage;
  executionsWithUnavailableTokenUsage: number;
}

export type ExecutionRole = "planner" | "developer" | "reviewer";

export interface VerifierMetrics {
  invocations: number;
  /** Check commands submitted for execution, excluding cleanup commands. */
  commandsExecuted: number;
  totalDurationMs: number;
  successfulChecks: number;
  failedChecks: number;
  infrastructureErrors: number;
  timeouts: number;
  inconclusiveResults: number;
  unauthorizedChecks: number;
}

export interface WorkflowMetrics extends RoleMetrics {
  planner: RoleMetrics;
  developer: RoleMetrics;
  reviewer: RoleMetrics;
  verifier: VerifierMetrics;
  /** Known token usage across planner, developer, and reviewer. */
  aggregateKnownUsage: TokenUsage;
  /** Sum of component invocation durations, including verification. */
  cumulativeComponentDurationMs: number;
  /** Wall-clock duration of the measured run, including approval and overhead. */
  elapsedMs: number;
}
