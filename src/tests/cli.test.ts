import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCommand, UsageError } from "../cli/args.js";
import { runCommand, resultExitCode } from "../cli/run.js";
import { MetricsCollector } from "../engine/metrics.js";
import { checkPrerequisites, PrerequisiteError } from "../cli/preflight.js";
import { formatReport } from "../cli/report.js";
import { listProfiles, resolveProfile } from "../verifiers/registry.js";
import type { MozartResult } from "../domain/mozart-result.js";

const cli = new URL("../cli/index.js", import.meta.url);
function invoke(...args: string[]) { return spawnSync(process.execPath, [fileURLToPath(cli), ...args], { encoding: "utf8" }); }

test("parses required options, default workspace and repeated constraints", () => {
  assert.deepEqual(parseCommand(["run", "--objective", "build", "--profile", "go", "--constraint", "first", "--constraint=second"]), { kind: "run", objective: "build", profile: "go", workspace: process.cwd(), constraints: ["first", "second"] });
  assert.deepEqual(parseCommand(["run", "--objective=x", "--profile=go", "--workspace=./project"]), { kind: "run", objective: "x", profile: "go", workspace: "./project", constraints: [] });
  assert.equal((parseCommand(["run", "--objective=x", "--profile=go", "--skip-verification"]) as { skipVerification?: boolean }).skipVerification, true);
  assert.throws(() => parseCommand(["run", "--objective=x", "--profile=go", "--skip-verification", "--skip-verification"]), UsageError);
  for (const args of [["run"], ["run", "--profile", "go"], ["run", "--objective", "x"], ["run", "--profile", "go", "--objective", " "], ["run", "--profile", "go", "--objective", "x", "--unknown"], ["run", "--profile", "go", "--objective", "x", "--constraint", ""], ["run", "--profile", "go", "--profile", "go", "--objective", "x"], ["profiles", "extra"], ["run", "--objective"], ["run", "--objective", "x", "--profile"]]) assert.throws(() => parseCommand(args), UsageError);
});

test("entry point handles help, version, profiles and invalid arguments without starting Codex", () => {
  const help = invoke("--help"); assert.equal(help.status, 0); assert.match(help.stdout, /--constraint/);
  const version = invoke("--version"); assert.equal(version.status, 0); assert.equal(version.stdout.trim(), "0.1.0");
  const profiles = invoke("profiles"); assert.equal(profiles.status, 0); assert.match(profiles.stdout, /\bgo\b/); assert.match(profiles.stdout, /\breact\b/);
  const invalid = invoke("run", "--objective", "x"); assert.equal(invalid.status, 2); assert.match(invalid.stderr, /--profile/);
  const unknown = invoke("run", "--objective", "x", "--profile", "other"); assert.equal(unknown.status, 2); assert.match(unknown.stderr, /Unknown profile/);
});

test("run validates inputs before components, resolves workspace and forwards the request", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mozart-cli-"));
  let calls = 0; let preflights = 0; let actualWorkspace = "";
  const metrics = new MetricsCollector().getSummary();
  const dependencies = {
    async preflight() { preflights++; },
    createMozart(workspace: string) { actualWorkspace = workspace; return {
      async run(request: { objective: string; constraints: string[] }) { calls++; assert.deepEqual(request, { objective: "work", constraints: ["one", "two"] }); return { status: "no_work" as const, reason: "done", planning: { plan: { outcome: "no_work" as const, objective: "work", reason: "done" } }, metrics }; },
      getMetrics() { return metrics; },
    }; },
  };
  try {
    await assert.rejects(runCommand({ kind: "run", workspace: join(dir, "missing"), objective: "work", profile: "go", constraints: [] }, dependencies), UsageError);
    await writeFile(join(dir, "file"), "");
    await assert.rejects(runCommand({ kind: "run", workspace: join(dir, "file"), objective: "work", profile: "go", constraints: [] }, dependencies), UsageError);
    await assert.rejects(runCommand({ kind: "run", workspace: dir, objective: "work", profile: "unknown", constraints: [] }, dependencies), UsageError);
    assert.equal(calls, 0); assert.equal(preflights, 0);
    assert.equal(await runCommand({ kind: "run", workspace: join(dir, "."), objective: "work", profile: "go", constraints: ["one", "two"] }, dependencies), 0);
    assert.equal(actualWorkspace, await import("node:fs/promises").then(fs => fs.realpath(dir)));
    assert.equal(calls, 1); assert.equal(preflights, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("trusted profile registry and Docker preflight", async () => {
  const profile = resolveProfile("go")!;
  assert.deepEqual(listProfiles().map(item => item.id), ["go", "react"]);
  assert.equal(resolveProfile("react")?.id, "react");
  assert.equal(resolveProfile("unknown"), undefined);
  const calls: string[][] = [];
  await checkPrerequisites(profile, async args => { calls.push(args); });
  assert.deepEqual(calls, [["info", "--format", "{{.ServerVersion}}"], ["image", "inspect", "--format", "{{.Id}}", profile.image]]);
  await assert.rejects(checkPrerequisites(profile, async () => { throw Error("missing"); }), /Install Docker/);
  let count = 0;
  await assert.rejects(checkPrerequisites(profile, async () => { if (++count === 2) throw Error("missing"); }), /docker pull/);
  let created = false;
  await assert.rejects(runCommand({ kind: "run", workspace: process.cwd(), objective: "work", profile: "go", constraints: [] }, { async preflight() { throw new PrerequisiteError("offline"); }, createMozart() { created = true; throw Error("unexpected"); } }), PrerequisiteError);
  assert.equal(created, false);
});

test("reports metrics on execution error and returns infrastructure exit code", async () => {
  const metrics = new MetricsCollector().getSummary(); metrics.planner.totalAttempts = 1; metrics.planner.executionsWithUnavailableTokenUsage = 1;
  const messages: string[] = []; const original = console.error;
  try {
    console.error = (...args: unknown[]) => { messages.push(args.join(" ")); };
    const code = await runCommand({ kind: "run", workspace: process.cwd(), objective: "work", profile: "go", constraints: [] }, { async preflight() {}, createMozart() { return { async run() { throw Error("offline"); }, getMetrics() { return metrics; } }; } });
    assert.equal(code, 4); assert.match(messages.join("\n"), /unavailable token usage: 1/); assert.match(messages.join("\n"), /offline/);
  } finally { console.error = original; }
});

test("summary reports task and usage metrics without double counting cached input", () => {
  const metrics = new MetricsCollector().getSummary();
  metrics.aggregateKnownUsage = { inputTokens: 100, cachedInputTokens: 30, outputTokens: 5 };
  metrics.developer.totalAttempts = 3; metrics.reviewer.totalAttempts = 2;
  const report = formatReport({ status: "executed", planning: {} as never, metrics, execution: { workflowId: "w", status: "completed", totalTasks: 2, completedTasks: 2, failedTasks: 0, pendingTasks: 0, blockedTasks: 0, metrics } });
  assert.match(report, /attempts: 3; retries: 1/); assert.match(report, /cached: 30; uncached: 70/); assert.match(report, /2 completed/);
});

test("run maps returned outcomes without starting Codex", async () => {
  const metrics = new MetricsCollector().getSummary();
  const planning = { plan: { outcome: "no_work" as const, objective: "work", reason: "done" } };
  const execution = { workflowId: "w", status: "completed" as const, totalTasks: 1, completedTasks: 1, failedTasks: 0, pendingTasks: 0, blockedTasks: 0, metrics };
  const cases: [MozartResult, number][] = [
    [{ status: "no_work", planning, reason: "done", metrics }, 0],
    [{ status: "rejected", planning, reason: "no", metrics }, 3],
    [{ status: "executed", planning, execution, metrics }, 0],
    [{ status: "executed", planning, execution: { ...execution, status: "failed", completedTasks: 0, failedTasks: 1, failure: { taskId: "t", output: "defect" } }, metrics }, 1],
    [{ status: "executed", planning, execution: { ...execution, status: "failed", completedTasks: 0, failedTasks: 1, failure: { taskId: "t", output: "Verification infrastructure failure: offline" } }, metrics }, 4],
  ];
  let workspace = "";
  for (const [result, expected] of cases) {
    const command = parseCommand(["run", "--objective", "work", "--profile", "go"]);
    assert.equal(command.kind, "run");
    if (command.kind !== "run") throw new Error("unexpected command");
    const code = await runCommand(command, { async preflight() {}, createMozart(path) { workspace = path; return { async run() { return result; }, getMetrics() { return metrics; } }; } });
    assert.equal(code, expected);
  }
  assert.equal(workspace, await import("node:fs/promises").then(fs => fs.realpath(process.cwd())));
});

test("exit codes distinguish no work, rejection and failed workflow", () => {
  assert.equal(resultExitCode({ status: "no_work" } as MozartResult), 0);
  assert.equal(resultExitCode({ status: "rejected" } as MozartResult), 3);
  assert.equal(resultExitCode({ status: "executed", execution: { status: "failed" } } as MozartResult), 1);
  assert.equal(resultExitCode({ status: "executed", execution: { status: "completed" } } as MozartResult), 0);
  assert.equal(resultExitCode({ status: "executed", execution: { status: "failed", failure: { output: "Verification unavailable or inconclusive: []" } } } as MozartResult), 4);
});


test("skip verification retains input validation and reports the skip", async () => {
  const metrics = new MetricsCollector().getSummary();
  let created = false; const messages: string[] = []; const original = console.log;
  const dependencies = {
    async preflight() { throw Error("Docker must not be checked"); },
    createMozart(_workspace: string, _profile: unknown, skip: boolean) {
      assert.equal(skip, true); created = true;
      return { async run() { return { status: "no_work" as const, reason: "done", planning: { plan: { outcome: "no_work" as const, objective: "work", reason: "done" } }, metrics }; }, getMetrics() { return metrics; } };
    },
  };
  try {
    console.log = (...args: unknown[]) => { messages.push(args.join(" ")); };
    await assert.rejects(runCommand({ kind: "run", workspace: "/missing-mozart-workspace", profile: "go", objective: "work", constraints: [], skipVerification: true }, dependencies), UsageError);
    await assert.rejects(runCommand({ kind: "run", workspace: process.cwd(), profile: "unknown", objective: "work", constraints: [], skipVerification: true }, dependencies), UsageError);
    assert.equal(created, false);
    assert.equal(await runCommand({ kind: "run", workspace: process.cwd(), profile: "go", objective: "work", constraints: [], skipVerification: true }, dependencies), 0);
    assert.match(messages.join("\n"), /Independent verification: skipped/);
    assert.doesNotMatch(messages.join("\n"), /Verification:.*passed/);
  } finally { console.log = original; }
});
