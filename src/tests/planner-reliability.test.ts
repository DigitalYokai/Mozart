import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkflowFactory } from "../engine/workflow-factory.js";
import { Mozart } from "../mozart.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { buildDeveloperPrompt } from "../prompts/developer.js";
import { buildReviewerPrompt } from "../prompts/reviewer.js";
import { plannerSchema } from "../schemas/planner.js";
import type { Plan } from "../domain/plan.js";

const task = () => ({ id: "a", objective: "Implement", dependencies: [] as string[], acceptanceCriteria: ["It works"] });
const plan = () => ({ outcome: "executable" as const, objective: "Work", tasks: [task()] });
const factory = new WorkflowFactory();

test("valid executable plans are accepted", () => {
  const p = plan(); p.tasks.push({ ...task(), id: "b", dependencies: ["a"] });
  assert.equal(factory.create(p).tasks.length, 2);
});

test("invalid task definitions and dependencies are rejected", () => {
  const cases: Array<[string, (p: ReturnType<typeof plan>) => void, RegExp]> = [
    ["empty plan", p => { p.tasks = []; }, /at least one task/],
    ["empty id", p => { p.tasks[0].id = "  "; }, /ID must not be empty/],
    ["empty objective", p => { p.tasks[0].objective = " "; }, /objective must not be empty/],
    ["missing criteria", p => { p.tasks[0].acceptanceCriteria = []; }, /must have acceptance criteria/],
    ["empty criterion", p => { p.tasks[0].acceptanceCriteria = [" "]; }, /empty acceptance/],
    ["duplicate criteria", p => { p.tasks[0].acceptanceCriteria = ["It works", " It works "]; }, /duplicate acceptance/],
    ["duplicate id", p => { p.tasks.push(task()); }, /Duplicate task ID/],
    ["unknown dependency", p => { p.tasks[0].dependencies = ["missing"]; }, /unknown dependency/],
    ["self dependency", p => { p.tasks[0].dependencies = ["a"]; }, /depends on itself/],
    ["cycle", p => { p.tasks[0].dependencies = ["b"]; p.tasks.push({ ...task(), id: "b", dependencies: ["a"] }); }, /Circular dependency/],
  ];
  for (const [name, mutate, error] of cases) { const p = plan(); mutate(p); assert.throws(() => factory.create(p), error, name); }
});

test("global constraints reach approval, developer and reviewer", async () => {
  const constraints = ["Use the existing architecture"];
  const seen: string[][] = [];
  const mozart = new Mozart(
    { async plan() { return { plan: plan() }; } },
    new Orchestrator({ async execute(task, context) { seen.push(context!.constraints!); assert.match(buildDeveloperPrompt(task, context), /Use the existing architecture/); return { success: true, output: "done" }; } },
      { async review(request) { seen.push(request.constraints!); assert.match(buildReviewerPrompt(request), /Use the existing architecture/); return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "checked" }], issues: [] } }; } },
      undefined, undefined, undefined, undefined,
      { async verify() { return [{ command: { executable: "check", args: [], cwd: "/" }, status: "passed" as const }]; } }),
    { async approve(workflow) { seen.push(workflow.constraints!); return { approved: true }; } },
  );
  const result = await mozart.run({ objective: "Work", constraints });
  assert.equal(result.status, "executed");
  assert.deepEqual(seen, [constraints, constraints, constraints]);
});

test("explicit no-work outcome skips approval and execution", async () => {
  const noWork: Plan = { outcome: "no_work", objective: "Work", reason: "Already implemented" };
  assert.deepEqual(plannerSchema.parse(noWork), noWork);
  assert.equal(plannerSchema.safeParse({ ...noWork, reason: " " }).success, false);
  const mozart = new Mozart({ async plan() { return { plan: noWork }; } },
    new Orchestrator({ async execute() { throw new Error("unexpected execution"); } }, { async review() { throw new Error("unexpected review"); } }),
    { async approve() { throw new Error("unexpected approval"); } });
  const result = await mozart.run({ objective: "Work", constraints: [] });
  assert.equal(result.status, "no_work");
  if (result.status === "no_work") assert.equal(result.reason, "Already implemented");
});
