import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkflowFactory } from "../engine/workflow-factory.js";
import { WorkflowValidator } from "../engine/validator.js";
import { ReviewValidator } from "../engine/review-validator.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { buildDeveloperPrompt } from "../prompts/developer.js";
import { buildReviewerPrompt } from "../prompts/reviewer.js";
import { reviewerSchema } from "../schemas/reviewer.js";
import type { ReviewerResult } from "../domain/reviewer-result.js";

const plan = { outcome: "executable" as const, objective: "work", tasks: [{ id: "task", objective: "implement", dependencies: [], acceptanceCriteria: ["First description", "Second description"] }] };
const create = () => new WorkflowFactory().create(plan);
const result = (): ReviewerResult => ({ approved: true, summary: "reviewed", criteria: [
  { criterionId: "AC-1", satisfied: true, evidence: "first checked" },
  { criterionId: "AC-2", satisfied: true, evidence: "second checked" },
], issues: [] });

test("factory assigns deterministic unique identifiers independent of description formatting", () => {
  const a = create().tasks[0];
  assert.deepEqual(a.acceptanceCriteria, [{ id: "AC-1", description: "First description" }, { id: "AC-2", description: "Second description" }]);
  assert.deepEqual(create().tasks[0].acceptanceCriteria, a.acceptanceCriteria);
  const changed = new WorkflowFactory().create({ ...plan, tasks: [{ ...plan.tasks[0], acceptanceCriteria: [" Reformatted ", "different wording"] }] });
  assert.deepEqual(changed.tasks[0].acceptanceCriteria.map(c => c.id), ["AC-1", "AC-2"]);
  assert.match(buildDeveloperPrompt(a), /AC-1: First description/);
  assert.match(buildReviewerPrompt({ task: a, developerResult: { success: true, output: "ok" }, verification: [] }), /First description/);
});

test("review validation enforces exact IDs, coverage, evidence and consistent approval", () => {
  const validator = new ReviewValidator(); const task = create().tasks[0];
  validator.validate(task, result());
  const rejection = result(); rejection.approved = false; rejection.criteria[0].satisfied = false; validator.validate(task, rejection);
  const unexplained = result(); unexplained.approved = false; assert.throws(() => validator.validate(task, unexplained), /Rejection must identify/);
  unexplained.issues = ["Objective requires graph; renderer is absent from src/app.ts"]; validator.validate(task, unexplained);
  const cases: Array<[(r: ReviewerResult) => void, RegExp]> = [
    [r => { r.criteria[0].criterionId = "First description"; }, /Unknown criterion/],
    [r => { r.criteria[0].criterionId = " AC-1"; }, /Unknown criterion/],
    [r => { r.criteria[1].criterionId = "AC-1"; }, /Duplicate criterion/],
    [r => { r.criteria.pop(); }, /Missing criterion/],
    [r => { r.criteria[0].evidence = " "; }, /Missing evidence/],
    [r => { r.criteria[0].satisfied = false; }, /approved despite unsatisfied/],
  ];
  for (const [mutate, error] of cases) { const review = result(); mutate(review); assert.throws(() => validator.validate(task, review), error); }
  assert.equal(reviewerSchema.safeParse({ ...result(), criteria: [{ criterionId: "AC-1", satisfied: true }] }).success, false);
  assert.equal(reviewerSchema.safeParse({ ...result(), criteria: [{ criterion: "First description", satisfied: true, evidence: "checked" }] }).success, false);
  const duplicateTask = create().tasks[0]; duplicateTask.acceptanceCriteria[1].id = "AC-1";
  assert.throws(() => validator.validate(duplicateTask, result()), /duplicate criteria/);
});

test("IDs remain stable through developer and reviewer retries and feedback uses authoritative descriptions", async () => {
  const workflow = create(); const seen: string[][] = []; let developerCalls = 0; let reviewerCalls = 0; let feedback = "";
  const orchestrator = new Orchestrator({ async execute(task, context) {
    seen.push(task.acceptanceCriteria.map(c => c.id)); developerCalls++;
    if (developerCalls === 2) feedback = context?.previousFailure ?? "";
    return { success: true, output: "done" };
  } }, { async review(request) {
    seen.push(request.task.acceptanceCriteria.map(c => c.id)); reviewerCalls++;
    if (reviewerCalls === 1) throw new Error("temporary reviewer failure");
    const review = result();
    if (reviewerCalls === 2) { review.approved = false; review.criteria[0].satisfied = false; review.criteria[0].evidence = "missing behavior"; review.issues = ["Fix regression"]; }
    return { review };
  } }, undefined, undefined, undefined, undefined, { async verify() { return [{ command: { executable: "check", args: [], cwd: "/" }, status: "passed" as const }]; } });
  const report = await orchestrator.executeWorkflow(workflow);
  assert.equal(report.status, "completed"); assert.equal(developerCalls, 2); assert.equal(reviewerCalls, 3);
  assert.deepEqual(seen, Array.from({ length: 5 }, () => ["AC-1", "AC-2"]));
  assert.match(feedback, /AC-1: First description/); assert.match(feedback, /Evidence: missing behavior/); assert.match(feedback, /Fix regression/);
});

test("workflow validator rejects invalid criterion identifiers", () => {
  for (const id of ["", "AC-1"]) {
    const workflow = create(); workflow.tasks[0].acceptanceCriteria[1].id = id;
    assert.throws(() => new WorkflowValidator().validate(workflow), /criterion ID/);
  }
});
