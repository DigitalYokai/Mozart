import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluate, prepareWorkspaces } from "../evaluation/evaluate.js";
import { scenarios } from "../evaluation/scenarios.js";

test("prepares a distinct standalone Git repository for each scenario", async () => {
  const root = await mkdtemp(join(tmpdir(), "mozart-eval-test-"));
  try {
    const dirs = await prepareWorkspaces(root);
    assert.equal(dirs.length, scenarios.length);
    assert.equal(new Set(dirs).size, scenarios.length);
    for (const dir of dirs) {
      const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" }).trim();
      assert.equal(await realpath(top), await realpath(dir));
    }
    await writeFile(join(dirs[0], "only-here"), "isolated");
    await assert.rejects(access(join(dirs[1], "only-here")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("preflight failure prevents all model calls and removes temporary workspace", async () => {
  let preparedRoot = ""; let workers = 0; let records = 0;
  await assert.rejects(evaluate({
    async prepare(root) { preparedRoot = root; await mkdir(join(root, "partial")); throw new Error("git unavailable"); },
    worker() { workers++; throw new Error("must not start"); },
    write() { records++; },
  }), /git unavailable/);
  assert.equal(workers, 0); assert.equal(records, 0); await assert.rejects(access(preparedRoot));
});

test("missing developer response stops evaluation without a classification", async () => {
  let preparedRoot = ""; let workers = 0; const records: object[] = [];
  await assert.rejects(evaluate({
    async prepare(root) { preparedRoot = root; return scenarios.map(([id]) => join(root, id)); },
    worker() { workers++; return { async execute() { return { success: false, output: "Codex startup failed" }; } }; },
    write(record) { records.push(record); },
  }), /no valid developer response/);
  assert.equal(workers, 1); assert.deepEqual(records, []); await assert.rejects(access(preparedRoot));
});

test("successful evaluation cleans up every prepared workspace", async () => {
  let preparedRoot = ""; const dirs: string[] = []; const records: object[] = [];
  await evaluate({
    async prepare(root) { preparedRoot = root; return prepareWorkspaces(root); },
    worker(dir) { dirs.push(dir); return { async execute() { return { success: true, output: "ok", data: { success: true, summary: "ok", filesChanged: [], testsPassed: true, issues: [] } }; } }; },
    write(record) { records.push(record); },
  });
  assert.equal(new Set(dirs).size, scenarios.length); assert.equal(records.length, scenarios.length); await assert.rejects(access(preparedRoot));
});
