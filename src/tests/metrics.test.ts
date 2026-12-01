import { test } from "node:test";
import assert from "node:assert/strict";
import { MetricsCollector } from "../engine/metrics.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { CodexReviewer } from "../reviewers/codex.js";
import { ReviewExecutionError } from "../domain/review-error.js";
import type { ReviewRequest, Reviewer } from "../domain/reviewer.js";
import type { Task } from "../domain/task.js";

const usage = { inputTokens: 10, cachedInputTokens: 3, outputTokens: 2 };
const task = (): Task => ({ id: "t", objective: "work", dependencies: [], acceptanceCriteria: [{ id: "AC-1", description: "works" }], attempts: 0, maxAttempts: 2, status: "pending" });
const good = { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "checked" }], issues: [] };
const verification = { async verify() { return [{ status: "passed" as const, command: { executable: "test", args: [], cwd: "/" }, result: { stdout: "", stderr: "", exitCode: 0, signal: null, durationMs: 1, timedOut: false, stdoutTruncated: false, stderrTruncated: false } }]; } };

test("collector aggregates roles, missing usage, snapshots and reset", () => {
  const collector = new MetricsCollector();
  collector.record("developer", { durationMs: 5, usage });
  collector.record("reviewer", { durationMs: 7 });
  const summary = collector.getSummary();
  assert.equal(summary.totalAttempts, 2);
  assert.equal(summary.totalDurationMs, 12);
  assert.deepEqual(summary.usage, usage);
  assert.equal(summary.executionsWithUnavailableTokenUsage, 1);
  assert.equal(summary.developer.totalAttempts, 1);
  assert.equal(summary.reviewer.executionsWithUnavailableTokenUsage, 1);
  summary.developer.usage.inputTokens = 999;
  assert.equal(collector.getSummary().developer.usage.inputTokens, 10);
  collector.reset();
  assert.equal(collector.getSummary().totalAttempts, 0);
  assert.equal(collector.getSummary().reviewer.totalDurationMs, 0);
});

test("validation failure and execution error retries count each review once", async () => {
  let calls = 0;
  const reviewer: Reviewer = { async review() {
    calls++;
    if (calls === 1) return { review: { ...good, criteria: [] }, metrics: { durationMs: 4, usage } };
    throw new ReviewExecutionError(new Error("bad response"), { durationMs: 6, usage });
  } };
  const orchestrator = new Orchestrator({ async execute() { return { success: true, output: "done", metrics: { durationMs: 2, usage } }; } }, reviewer, undefined, undefined, undefined, undefined, verification);
  await assert.rejects(orchestrator.execute(task()), /Review attempts exhausted/);
  const metrics = orchestrator.getMetrics();
  assert.equal(metrics.reviewer.totalAttempts, 2);
  assert.equal(metrics.reviewer.totalDurationMs, 10);
  assert.equal(metrics.totalAttempts, 3);
  assert.equal(metrics.usage.inputTokens, 30);
});

test("rejection and subsequent approval appear in workflow report", async () => {
  let calls = 0;
  const reviewer: Reviewer = { async review() { calls++; return { review: calls > 1 ? good : { ...good, approved: false, criteria: [{ criterionId: "AC-1", satisfied: false, evidence: "behavior missing" }] }, metrics: { durationMs: 3, usage } }; } };
  const orchestrator = new Orchestrator({ async execute() { return { success: true, output: "done" }; } }, reviewer, undefined, undefined, undefined, undefined, verification);
  const report = await orchestrator.executeWorkflow({ id: "w", objective: "work", status: "pending", tasks: [task()] });
  assert.equal(report.status, "completed");
  assert.equal(report.metrics.developer.totalAttempts, 2);
  assert.equal(report.metrics.developer.executionsWithUnavailableTokenUsage, 2);
  assert.equal(report.metrics.reviewer.totalAttempts, 2);
  assert.equal(report.metrics.totalAttempts, 4);
});

test("Codex reviewer preserves usage on invalid JSON and execution failures", async () => {
  for (const events of [
    [{ type: "item.completed", item: { type: "agent_message", text: "not json" } }, { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 2 } }],
    [{ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 3, output_tokens: 2 } }, { type: "turn.failed", error: { message: "failed" } }],
    [{ type: "error", message: "failed" }],
  ]) {
    const reviewer = new CodexReviewer("/");
    Object.defineProperty(reviewer, "codex", { value: { startThread: () => ({ runStreamed: async () => ({ events: (async function* () { yield* events; })() }) }) } });
    await assert.rejects(reviewer.review({ task: task(), developerResult: { success: true, output: "done" }, verification: [] } as ReviewRequest), (error: unknown) => {
      assert.ok(error instanceof ReviewExecutionError);
      assert.ok(error.metrics.durationMs >= 0);
      assert.deepEqual(error.metrics.usage, events.length === 1 ? undefined : usage);
      return true;
    });
  }
});
