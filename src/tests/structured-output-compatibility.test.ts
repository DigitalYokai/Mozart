import { test } from "node:test";
import assert from "node:assert/strict";
import { CodexPlanner } from "../planners/codex.js";
import { CodexWorker } from "../workers/codex.js";
import { CodexReviewer } from "../reviewers/codex.js";
import { plannerOutputSchema, plannerResponseSchema } from "../schemas/planner.js";
import { developerOutputSchema } from "../schemas/developer.js";
import { reviewerOutputSchema } from "../schemas/reviewer.js";
import type { Task } from "../domain/task.js";

const executable = { outcome: "executable", objective: "work", tasks: [{ id: "a", objective: "implement", dependencies: [], acceptanceCriteria: ["works"] }] };
const noWork = { outcome: "no_work", objective: "work", reason: "already done" };
const task: Task = { id: "a", objective: "work", dependencies: [], acceptanceCriteria: [{ id: "AC-1", description: "works" }], attempts: 1, maxAttempts: 3, status: "running" };

function fakeCodex(target: object, response: unknown, captured: unknown[]) {
  Object.defineProperty(target, "codex", { value: { startThread: () => ({
    async runStreamed(_prompt: string, options: { outputSchema: unknown }) {
      captured.push(JSON.parse(JSON.stringify(options.outputSchema)));
      return { events: (async function* () {
        yield { type: "item.completed", item: { type: "agent_message", text: JSON.stringify(response) } };
        yield { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
      })() };
    },
  }) } });
}

function checkSchema(node: unknown): void {
  assert.ok(node && typeof node === "object" && !Array.isArray(node));
  const schema = node as Record<string, unknown>;
  for (const key of ["oneOf", "allOf", "not", "dependentRequired", "dependentSchemas", "if", "then", "else"]) assert.equal(key in schema, false, key);
  if (schema.type === "object") {
    const properties = schema.properties as Record<string, unknown>;
    assert.ok(properties);
    assert.equal(schema.additionalProperties, false);
    assert.ok(Array.isArray(schema.required));
    assert.deepEqual([...schema.required].sort(), Object.keys(properties).sort());
    for (const child of Object.values(properties)) checkSchema(child);
  }
  if (schema.items) checkSchema(schema.items);
  if (schema.anyOf) {
    assert.ok(Array.isArray(schema.anyOf));
    for (const child of schema.anyOf) checkSchema(child);
  }
}

test("serialized schemas passed to each Codex role use supported object and union structure", async () => {
  const schemas: unknown[] = [];
  const planner = new CodexPlanner("/"); fakeCodex(planner, { plan: executable }, schemas);
  assert.deepEqual((await planner.plan({ objective: "work", constraints: [] })).plan, executable);
  const worker = new CodexWorker("/"); fakeCodex(worker, { success: true, summary: "done", filesChanged: [], testsPassed: true, issues: [] }, schemas);
  assert.equal((await worker.execute(task)).success, true);
  const reviewer = new CodexReviewer("/"); fakeCodex(reviewer, { approved: true, summary: "ok", criteria: [], issues: [] }, schemas);
  await reviewer.review({ task, developerResult: { success: true, output: "done" }, verification: [] });
  assert.deepEqual(schemas, [plannerOutputSchema, developerOutputSchema, reviewerOutputSchema].map(schema => JSON.parse(JSON.stringify(schema))));
  for (const value of schemas) {
    const schema = value as Record<string, unknown>;
    assert.equal(schema.type, "object");
    assert.equal("anyOf" in schema, false);
    assert.equal("oneOf" in schema, false);
    checkSchema(schema);
  }
  const plannerSchema = schemas[0] as { properties: { plan: { anyOf: unknown[] } } };
  assert.equal(plannerSchema.properties.plan.anyOf.length, 2);
});

test("planner parses both enveloped outcomes and rejects malformed responses", async () => {
  for (const plan of [executable, noWork]) {
    const planner = new CodexPlanner("/"); fakeCodex(planner, { plan }, []);
    assert.deepEqual((await planner.plan({ objective: "work", constraints: [] })).plan, plan);
  }
  for (const invalid of [executable, {}, { plan: { ...noWork, reason: " " } }, { plan: { ...noWork, extra: true } }, { plan: { ...executable, tasks: [{ id: "a" }] } }, { plan: { ...noWork, outcome: "other" } }, { plan: noWork, extra: true }]) {
    assert.equal(plannerResponseSchema.safeParse(invalid).success, false);
    const planner = new CodexPlanner("/"); fakeCodex(planner, invalid, []);
    await assert.rejects(planner.plan({ objective: "work", constraints: [] }));
  }
});
