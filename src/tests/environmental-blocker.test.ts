import { test } from "node:test";
import assert from "node:assert/strict";
import { developerSchema } from "../schemas/developer.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { WorkflowFactory } from "../engine/workflow-factory.js";
import { formatIntervention, ConsoleIntervention } from "../approvals/intervention.js";
import type { InterventionRequest } from "../domain/intervention.js";
import type { DeveloperResult } from "../domain/developer-result.js";
import { scenarios } from "../evaluation/scenarios.js";

const blocker = { requiredOperation: "download dependency", necessity: "build", evidence: "DNS lookup failed", limitation: "network disabled", alternatives: "checked cache", alternativesInsufficient: "cache empty", intervention: "prepare cache", workingDirectory: "/workspace", suggestedCommands: ["untrusted command"], verification: "test cache access", commandEventIds: ["cmd-1", "missing"] };
const blocked: DeveloperResult = { success: false, outcome: "environmental_blocker", blocker, summary: "blocked", filesChanged: [], testsPassed: false, issues: ["offline"] };
const done: DeveloperResult = { success: true, outcome: "success", blocker: null, resolutionEvidence: "dependency accessible", summary: "done", filesChanged: [], testsPassed: true, issues: [] };
const plan = { outcome: "executable" as const, objective: "work", tasks: [{ id: "a", objective: "work", dependencies: [], acceptanceCriteria: ["works"] }, { id: "b", objective: "next", dependencies: ["a"], acceptanceCriteria: ["works"] }] };
const reviewer = { async review() { return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "ok" }], issues: [] } }; } };

test("developer contract accepts legacy and rejects inconsistent blockers", () => {
  assert.equal(developerSchema.safeParse(blocked).success, true);
  assert.equal(developerSchema.safeParse({ success: true, summary: "x", filesChanged: [], testsPassed: true, issues: [] }).success, true);
  assert.equal(developerSchema.safeParse({ ...blocked, success: true }).success, false);
  assert.equal(developerSchema.safeParse({ ...blocked, blocker: null }).success, false);
});

test("intervention resumes same task without using retries and gates dependent work", async () => {
  const workflow = new WorkflowFactory().create(plan); const seen: string[] = []; let releases = 0; let request: InterventionRequest | undefined;
  const worker = { async execute(task: typeof workflow.tasks[number], context?: { intervention?: string }) {
    seen.push(`${task.id}:${task.attempts}:${context?.intervention ?? ""}`);
    return seen.length === 1 ? { success: false, output: "blocked", data: blocked, commandEvents: [{ id: "cmd-1", status: "failed", exitCode: 1 }] } : { success: true, output: "done", data: done };
  }, release() { releases++; } };
  const orchestrator = new Orchestrator(worker, reviewer, undefined, undefined, undefined, undefined, undefined, true, { async request(value) { request = value; assert.equal(workflow.tasks[0].status, "blocked"); assert.equal(workflow.tasks[1].status, "pending"); return { action: "continue", description: "cache prepared" }; } });
  const result = await orchestrator.executeWorkflow(workflow);
  assert.equal(result.status, "completed"); assert.deepEqual(seen, ["a:1:", "a:1:cache prepared", "b:1:"]);
  assert.equal(result.implementationRetries, 0); assert.equal(result.metrics.developer.totalAttempts, 3); assert.equal(releases, 2);
  assert.deepEqual(request?.commandEvents, [{ id: "cmd-1", status: "failed", exitCode: 1 }]);
});

test("unresolved blocker is bounded, remains blocked, and cannot run dependent tasks", async () => {
  const workflow = new WorkflowFactory().create(plan); let calls = 0; let interventions = 0;
  const orchestrator = new Orchestrator({ async execute() { calls++; return { success: false, output: "blocked", data: blocked }; } }, reviewer, undefined, undefined, undefined, undefined, undefined, true, { async request() { interventions++; return { action: "continue", description: "done" }; } });
  const result = await orchestrator.executeWorkflow(workflow);
  assert.equal(result.status, "blocked"); assert.equal(calls, 3); assert.equal(interventions, 2); assert.equal(workflow.tasks[0].attempts, 0); assert.equal(workflow.tasks[1].status, "pending"); assert.match(result.failure!.output, /recovery limit/);
});

test("abort and missing provider leave task blocked", async () => {
  for (const provider of [undefined, { async request() { return { action: "abort" as const }; } }]) {
    const workflow = new WorkflowFactory().create(plan);
    const orchestrator = new Orchestrator({ async execute() { return { success: false, output: "blocked", data: blocked }; } }, reviewer, undefined, undefined, undefined, undefined, undefined, true, provider);
    const result = await orchestrator.executeWorkflow(workflow); assert.equal(result.status, "blocked"); assert.equal(result.failedTasks, 0); assert.equal(workflow.tasks[0].attempts, 0);
  }
});

test("intervention output separates reported evidence and recorded metadata", async () => {
  const request = { taskId: "a", blocker, commandEvents: [] };
  assert.match(formatIntervention(request), /Developer-reported evidence: DNS lookup failed/);
  assert.match(formatIntervention(request), /untrusted; never executed/);
  assert.match(formatIntervention(request), /none matched/);
  if (!process.stdin.isTTY || !process.stdout.isTTY) assert.deepEqual(await new ConsoleIntervention().request(request), { action: "abort" });
});

test("operator confirmation without developer verification remains blocked", async () => {
  const workflow = new WorkflowFactory().create(plan); let calls = 0;
  const orchestrator = new Orchestrator({ async execute() { calls++; return calls === 1 ? { success: false, output: "blocked", data: blocked } : { success: true, output: "done", data: { ...done, resolutionEvidence: null } }; } }, reviewer, undefined, undefined, undefined, undefined, undefined, true, { async request() { return { action: "continue", description: "done" }; } });
  const result = await orchestrator.executeWorkflow(workflow);
  assert.equal(result.status, "blocked"); assert.equal(result.completedTasks, 0); assert.equal(workflow.tasks[0].attempts, 0); assert.match(result.failure!.output, /did not report a verification result/);
});

test("intervention output redacts common credential formats", () => {
  const rendered = formatIntervention({ taskId: "a", blocker: { ...blocker, evidence: "password=hunter2", suggestedCommands: ["connect postgres://user:password@host/db"] }, commandEvents: [] });
  assert.doesNotMatch(rendered, /hunter2|user:password/);
});

test("evaluation scenarios cover ten named cases and explicit expected outcomes", () => {
  assert.equal(scenarios.length, 10);
  assert.equal(new Set(scenarios.map(s => s[0])).size, 10);
  for (const [, facts, expected] of scenarios) { assert.ok(facts.length); assert.ok(["success", "implementation_failure", "environmental_blocker"].includes(expected)); }
});

test("structured developer failure reaches ordinary retry", async () => {
  const workflow = new WorkflowFactory().create(plan); let calls = 0; let feedback = "";
  const failed: DeveloperResult = { ...done, success: false, outcome: "implementation_failure", summary: "failed", issues: ["specific diagnostic"] };
  const orchestrator = new Orchestrator({ async execute(_task, context) { calls++; if (calls === 2) feedback = context?.previousFailure ?? ""; return calls === 1 ? { success: false, output: "failed", data: failed } : { success: true, output: "done", data: done }; } }, reviewer, undefined, undefined, undefined, undefined, undefined, true);
  const result = await orchestrator.executeWorkflow(workflow);
  assert.equal(result.status, "completed"); assert.match(feedback, /specific diagnostic/); assert.equal(result.implementationRetries, 1);
});
