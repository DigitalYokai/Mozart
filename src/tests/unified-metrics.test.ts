import { test } from "node:test";
import assert from "node:assert/strict";
import { Mozart } from "../mozart.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { CodexPlanner } from "../planners/codex.js";
import { PlanningExecutionError } from "../domain/planning-error.js";
import type { Planner } from "../domain/planner.js";
import type { Reviewer } from "../domain/reviewer.js";
import type { VerificationEvidence, Verifier } from "../domain/verification.js";
import type { Worker } from "../domain/worker.js";
import type { DeveloperResult } from "../domain/developer-result.js";

const usage = { inputTokens: 10, cachedInputTokens: 3, outputTokens: 4 };
const plan = { outcome: "executable" as const, objective: "work", tasks: [{ id: "t", objective: "work", dependencies: [], acceptanceCriteria: ["works"] }] };
const review = { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "checked" }], issues: [] };
const request = { objective: "work", constraints: [] };
const evidence = (status: VerificationEvidence["status"], commandExecuted = true): VerificationEvidence => ({ command: { executable: "check", args: [], cwd: "/" }, status, commandExecuted });
const planner: Planner = { async plan() { return { plan, metrics: { durationMs: 10, usage } }; } };
const approval = { async approve() { return { approved: true }; } };
const defaultReviewer: Reviewer = { async review() { return { review, metrics: { durationMs: 30, usage } }; } };
const defaultVerifier: Verifier = { async verify() { return [evidence("passed"), evidence("passed")]; } };

function setup(options: { planner?: Planner; reviewer?: Reviewer; verifier?: Verifier; approval?: typeof approval; worker?: Worker<DeveloperResult> } = {}) {
  const worker = options.worker ?? { async execute() { return { success: true, output: "done", metrics: { durationMs: 20, usage } }; } };
  const orchestrator = new Orchestrator(worker, options.reviewer ?? defaultReviewer, undefined, undefined, undefined, undefined, options.verifier ?? defaultVerifier);
  return new Mozart(options.planner ?? planner, orchestrator, options.approval ?? approval);
}

test("complete run reports all components and retains workflow total semantics", async () => {
  const mozart = setup();
  const result = await mozart.run(request);
  assert.equal(result.status, "executed");
  const m = result.metrics;
  assert.equal(m.planner.totalAttempts, 1);
  assert.equal(m.developer.totalAttempts, 1);
  assert.equal(m.reviewer.totalAttempts, 1);
  assert.equal(m.totalAttempts, 2);
  assert.equal(m.totalDurationMs, 50);
  assert.deepEqual(m.usage, { inputTokens: 20, cachedInputTokens: 6, outputTokens: 8 });
  assert.deepEqual(m.aggregateKnownUsage, { inputTokens: 30, cachedInputTokens: 9, outputTokens: 12 });
  assert.equal(m.verifier.invocations, 1);
  assert.equal(m.verifier.commandsExecuted, 2);
  assert.equal(m.verifier.successfulChecks, 2);
  assert.equal(m.cumulativeComponentDurationMs, 60 + m.verifier.totalDurationMs);
  assert.ok(m.elapsedMs >= 0);
  if (result.status === "executed") assert.deepEqual(result.execution.metrics, m);
});

test("planning and approval errors retain finalized metrics", async () => {
  const broken = setup({ planner: { async plan() { throw new PlanningExecutionError(new Error("invalid"), { durationMs: 7, usage }); } } });
  await assert.rejects(broken.run(request), /invalid/);
  assert.equal(broken.getMetrics().planner.totalDurationMs, 7);
  assert.deepEqual(broken.getMetrics().aggregateKnownUsage, usage);
  const approvalFailure = setup({ approval: { async approve() { throw new Error("approval offline"); } } });
  await assert.rejects(approvalFailure.run(request), /approval offline/);
  assert.equal(approvalFailure.getMetrics().planner.totalAttempts, 1);
  const elapsed = approvalFailure.getMetrics().elapsedMs;
  assert.equal(approvalFailure.getMetrics().elapsedMs, elapsed);
});

test("rejection retains planning metrics and next run resets all metrics", async () => {
  let approved = false;
  const mozart = setup({ approval: { async approve() { return { approved }; } } });
  const rejected = await mozart.run(request);
  assert.equal(rejected.status, "rejected");
  assert.deepEqual(rejected.metrics.aggregateKnownUsage, usage);
  assert.equal(rejected.metrics.verifier.invocations, 0);
  approved = true;
  const result = await mozart.run(request);
  assert.equal(result.metrics.planner.totalAttempts, 1);
  assert.equal(result.metrics.verifier.invocations, 1);
  assert.equal(result.metrics.aggregateKnownUsage.inputTokens, 30);
});

test("developer and reviewer retries count independently, including missing usage", async () => {
  let workers = 0; let reviews = 0;
  const mozart = setup({
    worker: { async execute() { workers++; return workers === 1 ? { success: false, output: "retry", metrics: { durationMs: 2 } } : { success: true, output: "done", metrics: { durationMs: 3, usage } }; } },
    reviewer: { async review() { reviews++; if (reviews === 1) throw new Error("unavailable"); return { review, metrics: { durationMs: 5, usage } }; } },
  });
  const { metrics: m } = await mozart.run(request);
  assert.equal(m.developer.totalAttempts, 2);
  assert.equal(m.reviewer.totalAttempts, 2);
  assert.equal(m.developer.executionsWithUnavailableTokenUsage, 1);
  assert.equal(m.reviewer.executionsWithUnavailableTokenUsage, 1);
  assert.equal(m.executionsWithUnavailableTokenUsage, 2);
  assert.equal(m.verifier.invocations, 1);
  assert.equal(m.aggregateKnownUsage.inputTokens, 30);
});

test("verification defect retry counts developer, checks, and only the eventual review", async () => {
  let calls = 0;
  const mozart = setup({ verifier: { async verify() {
    return calls++ === 0 ? [evidence("test_failure"), evidence("passed")] : [evidence("passed"), evidence("passed")];
  } } });
  const result = await mozart.run(request);
  assert.equal(result.status, "executed");
  if (result.status === "executed") assert.equal(result.execution.status, "completed");
  const m = result.metrics;
  assert.equal(m.planner.totalAttempts, 1);
  assert.equal(m.developer.totalAttempts, 2);
  assert.equal(m.reviewer.totalAttempts, 1);
  assert.equal(m.totalAttempts, 3);
  assert.equal(m.verifier.invocations, 2);
  assert.equal(m.verifier.commandsExecuted, 4);
  assert.equal(m.verifier.failedChecks, 1);
  assert.equal(m.verifier.successfulChecks, 3);
  assert.deepEqual(m.aggregateKnownUsage, { inputTokens: 40, cachedInputTokens: 12, outputTokens: 16 });
  assert.equal(m.cumulativeComponentDurationMs, 80 + m.verifier.totalDurationMs);
});

test("verification outcomes, absent commands, and invocation errors are measured", async () => {
  const statuses = ["passed", "test_failure", "infrastructure_failure", "timeout", "inconclusive", "unauthorized"] as const;
  const mozart = setup({ verifier: { async verify() { return statuses.map(status => evidence(status, status !== "unauthorized")); } } });
  const result = await mozart.run(request);
  assert.equal(result.status, "executed");
  const m = result.metrics.verifier;
  assert.equal(m.invocations, 1);
  assert.equal(m.commandsExecuted, 5);
  assert.deepEqual([m.successfulChecks, m.failedChecks, m.infrastructureErrors, m.timeouts, m.inconclusiveResults, m.unauthorizedChecks], [1, 1, 1, 1, 1, 1]);
  assert.equal(result.metrics.reviewer.totalAttempts, 0);
  const broken = setup({ verifier: { async verify() { throw new Error("offline"); } } });
  const failed = await broken.run(request);
  assert.equal(failed.metrics.verifier.infrastructureErrors, 1);
  assert.equal(failed.metrics.verifier.commandsExecuted, 0);
});

test("review exhaustion retains metrics after workflow throws", async () => {
  const mozart = setup({ reviewer: { async review() { return { review: { ...review, criteria: [] }, metrics: { durationMs: 4, usage } }; } } });
  await assert.rejects(mozart.run(request), /Review attempts exhausted/);
  assert.equal(mozart.getMetrics().reviewer.totalAttempts, 2);
  assert.equal(mozart.getMetrics().aggregateKnownUsage.inputTokens, 40);
});

test("Codex planner carries usage through malformed responses and stream failures", async () => {
  for (const events of [
    [{ type: "item.completed", item: { type: "agent_message", text: "invalid" } }, { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 4 } }],
    [{ type: "error", message: "offline" }],
  ]) {
    const codexPlanner = new CodexPlanner("/");
    Object.defineProperty(codexPlanner, "codex", { value: { startThread: () => ({ runStreamed: async () => ({ events: (async function* () { yield* events; })() }) }) } });
    await assert.rejects(codexPlanner.plan(request), (error: unknown) => {
      assert.ok(error instanceof PlanningExecutionError);
      assert.deepEqual(error.metrics.usage, events.length === 1 ? undefined : usage);
      assert.ok(error.metrics.durationMs >= 0);
      return true;
    });
  }
});
