import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Orchestrator } from "../engine/orchestrator.js";
import { buildReviewerPrompt } from "../prompts/reviewer.js";
import { formatReport } from "../cli/report.js";
import { ContainerExecutor } from "../verifiers/container.js";
import { ProfileVerifier } from "../verifiers/profile.js";
import { goTestClassifier, goVerificationProfile } from "../verifiers/go.js";
import { reactClassifier, reactVerificationProfile } from "../verifiers/react.js";
import { genericClassifier } from "../verifiers/classifiers.js";
import { LocalVerifier } from "../verifiers/local.js";
import type { CommandRequest, CommandResult, VerificationEvidence, VerificationProfile } from "../domain/verification.js";
import type { Task } from "../domain/task.js";
import type { Reviewer, ReviewRequest } from "../domain/reviewer.js";
import type { Worker } from "../domain/worker.js";
import type { DeveloperResult } from "../domain/developer-result.js";

const result = (overrides: Partial<CommandResult> = {}): CommandResult => ({
  stdout: "", stderr: "", exitCode: 0, signal: null, durationMs: 1, timedOut: false,
  stdoutTruncated: false, stderrTruncated: false, ...overrides,
});
const command = { executable: "/usr/local/go/bin/go", args: ["test", "-json", "./..."], cwd: "/workspace" };
const profile = (timeoutMs = 1000, image = "trusted"): VerificationProfile => ({
  id: "go-test", image, checks: [{ id: "test", executable: command.executable, args: command.args, timeoutMs, classifier: goTestClassifier }],
});
const evidence = (status: VerificationEvidence["status"]): VerificationEvidence => ({ command, status, result: result() });
const task = (): Task => ({ id: "t", objective: "implement", dependencies: [], acceptanceCriteria: [{ id: "AC-1", description: "works" }], attempts: 0, maxAttempts: 2, status: "pending" });

function setup(statuses: VerificationEvidence["status"][]) {
  let executions = 0;
  let releases = 0;
  const requests: ReviewRequest[] = [];
  const worker: Worker<DeveloperResult> = {
    async execute() { executions++; return { success: true, output: "done" }; },
    release() { releases++; },
  };
  const reviewer: Reviewer = { async review(request) {
    requests.push(request);
    return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "inspected" }], issues: [] } };
  } };
  const verifier = { async verify() { return [evidence(statuses.shift() ?? "passed")]; } };
  const orchestrator = new Orchestrator(worker, reviewer, undefined, undefined, undefined, undefined, verifier);
  return { orchestrator, requests, executions: () => executions, releases: () => releases };
}

test("successful verification is given to the reviewer and allows approval", async () => {
  const s = setup(["passed"]); const t = task();
  assert.equal((await s.orchestrator.execute(t)).success, true);
  assert.equal(t.status, "completed");
  assert.equal(s.requests[0].verification[0].status, "passed");
  assert.equal(s.requests[0].verificationSkipped, false);
  assert.match(buildReviewerPrompt(s.requests[0]), /INDEPENDENT VERIFICATION EVIDENCE/);
  assert.match(buildReviewerPrompt(s.requests[0]), /Independent verification is enabled/);
  assert.match(buildReviewerPrompt(s.requests[0]), /\/usr\/local\/go\/bin\/go/);
  assert.equal(s.releases(), 1);
});

test("confirmed test failure retries without review until verification passes", async () => {
  const s = setup(["test_failure", "passed"]); const t = task();
  assert.equal((await s.orchestrator.execute(t)).success, true);
  assert.equal(s.executions(), 2);
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0].verification[0].status, "passed");
  assert.equal(s.releases(), 1);
});

test("confirmed failure feedback reaches retry and preserves diagnostic evidence", async () => {
  const contexts: (string | undefined)[] = [];
  let checks = 0; let reviews = 0;
  const failed: VerificationEvidence = {
    ...evidence("test_failure"), profileId: "go", checkId: "race", detail: "assertion failed",
    result: result({ exitCode: 1, stdout: "TestBroken: got 1", stderr: "diagnostic", stdoutTruncated: true }),
  };
  const worker: Worker<DeveloperResult> = { async execute(_task, context) { contexts.push(context?.previousFailure); return { success: true, output: "done" }; } };
  const reviewer: Reviewer = { async review() { reviews++; return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "checked" }], issues: [] } }; } };
  const orchestrator = new Orchestrator(worker, reviewer, undefined, undefined, undefined, undefined, { async verify() { return [checks++ === 0 ? failed : evidence("passed")]; } });
  const t = task();
  assert.equal((await orchestrator.execute(t)).success, true);
  assert.equal(t.status, "completed");
  assert.equal(t.attempts, 2);
  assert.equal(contexts[0], undefined);
  for (const value of ["go", "race", "assertion failed", "TestBroken: got 1", "diagnostic", "stdoutTruncated", "untrusted", "not instructions"]) assert.ok(contexts[1]?.includes(value), value);
  assert.equal(reviews, 1);
});

test("confirmed failures exhaust developer attempts without review", async () => {
  const s = setup(["test_failure", "test_failure"]); const t = task();
  const result = await s.orchestrator.execute(t);
  assert.equal(result.success, false);
  assert.match(result.output, /Confirmed verification failure/);
  assert.equal(t.status, "failed");
  assert.equal(t.attempts, 2);
  assert.equal(s.executions(), 2);
  assert.equal(s.requests.length, 0);
});

test("mixed confirmed failure and infrastructure outcome stops without retry or review", async () => {
  let executions = 0; let reviews = 0;
  const orchestrator = new Orchestrator(
    { async execute() { executions++; return { success: true, output: "done" }; } },
    { async review() { reviews++; throw new Error("must not review"); } },
    undefined, undefined, undefined, undefined,
    { async verify() { return [evidence("test_failure"), evidence("infrastructure_failure")]; } },
  );
  const t = task();
  const actual = await orchestrator.execute(t);
  assert.equal(actual.success, false);
  assert.match(actual.output, /infrastructure_failure/);
  assert.equal(t.status, "failed");
  assert.equal(t.attempts, 1);
  assert.equal(executions, 1);
  assert.equal(reviews, 0);
});

test("infrastructure, timeout, unauthorized and inconclusive outcomes do not retry the developer", async () => {
  for (const status of ["infrastructure_failure", "timeout", "unauthorized", "inconclusive"] as const) {
    const s = setup([status]); const t = task();
    assert.equal((await s.orchestrator.execute(t)).success, false);
    assert.equal(s.executions(), 1);
    assert.equal(s.requests.length, 0);
    assert.equal(t.status, "failed");
    assert.equal(s.releases(), 1);
  }
});

test("review validation retries are bounded without rerunning the developer", async () => {
  let executions = 0; let reviews = 0; let releases = 0;
  const worker: Worker<DeveloperResult> = { async execute() { executions++; return { success: true, output: "done" }; }, release() { releases++; } };
  const reviewer: Reviewer = { async review() {
    reviews++;
    return { review: { approved: true, summary: "invalid", criteria: [], issues: [] } };
  } };
  const orchestrator = new Orchestrator(worker, reviewer, undefined, undefined, undefined, undefined, { async verify() { return [evidence("passed")]; } });
  const t = task();
  await assert.rejects(orchestrator.execute(t), /Review attempts exhausted/);
  assert.equal(reviews, 2);
  assert.equal(executions, 1);
  assert.equal(t.status, "failed");
  assert.equal(releases, 1);
});

test("workflow failure report retains the verification reason", async () => {
  const s = setup(["infrastructure_failure"]);
  const report = await s.orchestrator.executeWorkflow({ id: "w", objective: "test", status: "pending", tasks: [task()] });
  assert.equal(report.status, "failed");
  assert.equal(report.failure?.taskId, "t");
  assert.match(report.failure?.output ?? "", /infrastructure_failure/);
});

test("nonzero exits need a Go test failure event, and timeouts remain distinct", () => {
  assert.equal(goTestClassifier.classify(result({ exitCode: 1, stderr: "cache unavailable" })), "inconclusive");
  assert.equal(goTestClassifier.classify(result({ exitCode: 1, stdout: '{"Action":"fail","Package":"example","Test":"TestBroken"}\n' })), "test_failure");
  assert.equal(goTestClassifier.classify(result({ exitCode: 125 })), "infrastructure_failure");
  assert.equal(goTestClassifier.classify(result({ timedOut: true, signal: "SIGKILL", exitCode: null })), "timeout");
});

test("generic classifier treats execution problems as infrastructure and nonzero as inconclusive", () => {
  assert.equal(genericClassifier.classify(result()), "passed");
  assert.equal(genericClassifier.classify(result({ error: "ENOENT", exitCode: null })), "infrastructure_failure");
  assert.equal(genericClassifier.classify(result({ timedOut: true, signal: "SIGKILL", exitCode: null })), "timeout");
  assert.equal(genericClassifier.classify(result({ signal: "SIGTERM", exitCode: null })), "infrastructure_failure");
  assert.equal(genericClassifier.classify(result({ exitCode: 1 })), "inconclusive");
});

test("Go profile retains both required commands and isolated environment", () => {
  assert.deepEqual(goVerificationProfile.checks.map(check => check.args), [["test", "-json", "./..."], ["test", "-race", "-json", "./..."]]);
  assert.equal(goVerificationProfile.checks.every(check => check.classifier === goTestClassifier), true);
  assert.equal(goVerificationProfile.environment?.GOPROXY, "off");
});

test("React profile requires all scripts and distinguishes installation failures", async () => {
  assert.deepEqual(reactVerificationProfile.checks.map(check => check.id), ["lint", "typecheck", "test", "build"]);
  assert.match(reactVerificationProfile.image, /^node:24-bookworm@sha256:[a-f0-9]{64}$/);
  assert.equal(reactVerificationProfile.environment?.CI, "true");
  for (const check of reactVerificationProfile.checks) {
    assert.match(check.args[1], /npm ci --offline/);
    assert.match(check.args[1], new RegExp(`npm run ${check.id} \\|\\| exit 1`));
    assert.doesNotMatch(check.args[1], /if-present/);
  }
  assert.equal(reactClassifier.classify(result({ exitCode: 120 })), "infrastructure_failure");
  assert.equal(reactClassifier.classify(result({ exitCode: 1 })), "test_failure");
  const source = await mkdtemp(join(tmpdir(), "mozart-react-"));
  try {
    const calls: CommandRequest[] = [];
    const verifier = new ProfileVerifier(source, reactVerificationProfile, "docker", async request => {
      calls.push(request);
      if (request.args[0] !== "run") return result();
      const script = request.args.at(-1)!;
      return result({ exitCode: script.includes("npm run typecheck") || script.includes("npm run test") ? 1 : 0 });
    });
    const evidence = await verifier.verify();
    assert.deepEqual(evidence.map(item => item.status), ["passed", "test_failure", "test_failure", "passed"]);
    assert.deepEqual(evidence.map(item => item.checkId), ["lint", "typecheck", "test", "build"]);
    for (const request of calls.filter(call => call.args[0] === "run")) {
      assert.ok(request.args.includes("none"));
      assert.ok(request.args.includes("--read-only"));
      assert.ok(request.args.includes("CI=true"));
    }
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("profiles select classifiers and share the same isolated executor", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-profiles-"));
  const calls: CommandRequest[] = [];
  try {
    const failure = '{"Action":"fail","Package":"sample","Test":"TestBroken"}\n';
    const run = async (request: CommandRequest): Promise<CommandResult> => {
      calls.push(request);
      return request.args[0] === "run" ? result({ exitCode: 1, stdout: failure }) : result();
    };
    const other: VerificationProfile = { id: "synthetic", image: "synthetic-image", environment: { TEST_MODE: "offline" }, checks: [
      { id: "check", executable: "/usr/bin/check", args: ["--verify"], timeoutMs: 2000, classifier: genericClassifier },
    ] };
    const synthetic = await new ProfileVerifier(source, other, "docker", run).verify();
    const go = await new ProfileVerifier(source, profile(), "docker", run).verify();
    assert.equal(synthetic[0].status, "inconclusive");
    assert.equal(synthetic[0].profileId, "synthetic");
    assert.equal(go[0].status, "test_failure");
    for (const request of calls.filter(call => call.args[0] === "run")) {
      for (const flag of ["--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "65534:65534", "--memory", "--pids-limit"]) assert.ok(request.args.includes(flag), flag);
      assert.equal(request.args.some(arg => arg.includes(source)), false);
    }
    assert.ok(calls[0].args.includes("TEST_MODE=offline"));
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("synthetic profile works with the unchanged orchestrator", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-synthetic-"));
  try {
    const synthetic: VerificationProfile = { id: "synthetic", image: "trusted", checks: [{ id: "check", executable: "/usr/bin/check", args: [], timeoutMs: 1000, classifier: genericClassifier }] };
    const verifier = new ProfileVerifier(source, synthetic, "docker", async () => result());
    let received: ReviewRequest | undefined;
    const worker: Worker<DeveloperResult> = { async execute() { return { success: true, output: "done" }; } };
    const reviewer: Reviewer = { async review(request) { received = request; return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "checked" }], issues: [] } }; } };
    const orchestrator = new Orchestrator(worker, reviewer, undefined, undefined, undefined, undefined, verifier);
    assert.equal((await orchestrator.execute(task())).success, true);
    assert.equal(received?.verification[0].profileId, "synthetic");
    assert.equal(received?.verification[0].command.executable, "/usr/bin/check");
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("profiles are copied and cannot override container security options", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-profile-copy-"));
  try {
    const args = ["--safe"];
    const configured: VerificationProfile = { id: "example", image: "trusted", environment: { MODE: "safe" }, checks: [{ id: "check", executable: "/usr/bin/check", args, timeoutMs: 1000, classifier: genericClassifier }] };
    const calls: CommandRequest[] = [];
    const verifier = new ProfileVerifier(source, configured, "docker", async request => { calls.push(request); return result(); });
    args[0] = "--changed";
    (configured.environment as Record<string, string>).MODE = "changed";
    assert.equal((await verifier.verify())[0].status, "passed");
    assert.ok(calls[0].args.includes("--safe"));
    assert.ok(calls[0].args.includes("MODE=safe"));
    assert.equal(calls[0].args.includes("--changed"), false);
    const invalid = new ProfileVerifier(source, { ...configured, environment: { HOME: "/host" } }, "docker", async () => { throw new Error("must not execute"); });
    assert.equal((await invalid.verify())[0].status, "unauthorized");
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("container launch errors and classifier errors fail closed", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-profile-error-"));
  try {
    const dockerError = new ProfileVerifier(source, profile(), "docker", async request => request.args[0] === "run" ? result({ exitCode: 125 }) : result());
    assert.equal((await dockerError.verify())[0].status, "infrastructure_failure");
    const bad = profile();
    const invalid: VerificationProfile = { ...bad, checks: bad.checks.map(check => ({ ...check, classifier: { classify() { throw new Error("broken"); } } })) };
    assert.equal((await new ProfileVerifier(source, invalid, "docker", async () => result()).verify())[0].status, "infrastructure_failure");
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("copies the workspace, isolates writes to the copy, and cleans up", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-source-"));
  let snapshot = "";
  const calls: CommandRequest[] = [];
  try {
    await writeFile(join(source, "file"), "original");
    const run = async (request: CommandRequest): Promise<CommandResult> => {
      calls.push(request);
      if (request.args[0] === "run") {
        const mount = request.args.find(arg => arg.startsWith("type=bind,src="))!;
        snapshot = mount.slice("type=bind,src=".length, mount.indexOf(",dst="));
        await writeFile(join(snapshot, "file"), "modified");
      }
      return result();
    };
    const verifier = new ProfileVerifier(source, profile(), "docker", run);
    assert.equal((await verifier.verify())[0].status, "passed");
    assert.equal(await readFile(join(source, "file"), "utf8"), "original");
    await assert.rejects(stat(dirname(snapshot)), { code: "ENOENT" });
    assert.equal(calls[1].args[0], "rm");
    assert.ok(calls[0].args.includes("--network"));
    assert.ok(calls[0].args.includes("--read-only"));
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("rejects an unauthorized check before invoking Docker", async () => {
  let called = false;
  const executor = new ContainerExecutor("/unused", profile(), "docker", async () => { called = true; return result(); });
  assert.equal((await executor.execute("unknown")).unauthorized, true);
  assert.equal(called, false);
});

test("timeout still removes the container and temporary copy", async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-source-"));
  let snapshot = ""; let cleaned = false;
  try {
    const run = async (request: CommandRequest): Promise<CommandResult> => {
      if (request.args[0] === "run") {
        const mount = request.args.find(arg => arg.startsWith("type=bind,src="))!;
        snapshot = mount.slice("type=bind,src=".length, mount.indexOf(",dst="));
        return result({ timedOut: true, exitCode: null, signal: "SIGKILL" });
      }
      cleaned = true; return result();
    };
    const verifier = new ProfileVerifier(source, profile(100), "docker", run);
    assert.equal((await verifier.verify())[0].status, "timeout");
    assert.equal(cleaned, true);
    await assert.rejects(stat(dirname(snapshot)), { code: "ENOENT" });
  } finally { await rm(source, { recursive: true, force: true }); }
});

test("real container cannot write the original workspace", { skip: !process.env.MOZART_CONTAINER_TEST_IMAGE, timeout: 180000 }, async () => {
  const source = await mkdtemp(join(tmpdir(), "mozart-source-"));
  let snapshot = "";
  try {
    const original = join(source, "sentinel");
    await writeFile(original, "original");
    await writeFile(join(source, "go.mod"), "module example.test/isolation\n\ngo 1.24\n");
    await writeFile(join(source, "isolation_test.go"), `package isolation
import ("os"; "testing")
func TestIsolation(t *testing.T) {
  if err := os.WriteFile(${JSON.stringify(original)}, []byte("changed"), 0666); err == nil { t.Fatal("original was writable") }
  if err := os.WriteFile("sentinel", []byte("copy"), 0666); err != nil { t.Fatal(err) }
}\n`);
    const run = async (request: CommandRequest) => {
      const mount = request.args.find(arg => arg.startsWith("type=bind,src="));
      if (mount) snapshot = mount.slice("type=bind,src=".length, mount.indexOf(",dst="));
      return new LocalVerifier([request]).execute(request);
    };
    const verifier = new ProfileVerifier(source, profile(150000, process.env.MOZART_CONTAINER_TEST_IMAGE!), "docker", run);
    const actual = (await verifier.verify())[0];
    assert.equal(actual.status, "passed", JSON.stringify(actual));
    assert.equal(await readFile(original, "utf8"), "original");
    await assert.rejects(stat(dirname(snapshot)), { code: "ENOENT" });
  } finally { await rm(source, { recursive: true, force: true }); }
});


test("skipped verification preserves developer and reviewer retries and supplies honest context", async () => {
  let developers = 0; let reviews = 0; let verifies = 0;
  const contexts: (string | undefined)[] = [];
  const orchestrator = new Orchestrator(
    { async execute(_task, context) { contexts.push(context?.previousFailure); developers++; return developers === 1 ? { success: false, output: "developer failed" } : { success: true, output: "checks could not run" }; } },
    { async review(request) {
      reviews++; assert.equal(request.verificationSkipped, true); assert.deepEqual(request.verification, []);
      assert.match(buildReviewerPrompt(request), /Independent verification was skipped/);
      if (reviews === 1) throw Error("transient review error");
      return { review: { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "inspected" }], issues: [] } };
    } },
    undefined, undefined, undefined, undefined, { async verify() { verifies++; throw Error("must not run"); } }, true,
  );
  const t = task();
  assert.equal((await orchestrator.execute(t)).success, true);
  assert.equal(t.status, "completed"); assert.equal(developers, 2); assert.equal(reviews, 2); assert.equal(verifies, 0);
  assert.equal(contexts[1], "developer failed");
  assert.equal(orchestrator.getMetrics().verifier.invocations, 0);
});

test("review rejection in skipped verification mode retries the developer", async () => {
  let developers = 0; let reviews = 0; let feedback = "";
  const orchestrator = new Orchestrator(
    { async execute(_task, context) { developers++; feedback = context?.previousFailure ?? ""; return { success: true, output: "done" }; } },
    { async review() { reviews++; return { review: reviews === 1
      ? { approved: false, summary: "missing", criteria: [{ criterionId: "AC-1", satisfied: false, evidence: "missing" }], issues: ["fix it"] }
      : { approved: true, summary: "ok", criteria: [{ criterionId: "AC-1", satisfied: true, evidence: "inspected" }], issues: [] } }; } },
    undefined, undefined, undefined, undefined, undefined, true,
  );
  assert.equal((await orchestrator.execute(task())).success, true);
  assert.equal(developers, 2); assert.equal(reviews, 2); assert.match(feedback, /fix it/);
});

test("reviewer-only prompt preserves developer command reports and explains evidence rules", () => {
  const prompt = buildReviewerPrompt({ task: task(), verification: [], verificationSkipped: true,
    developerResult: { success: true, output: "npm test: 12 passed", data: { success: true, summary: "implemented", filesChanged: [], testsPassed: true, issues: [] } } });
  for (const phrase of ["npm test: 12 passed", "implemented", "not independently verified", "absence alone is not a reason to reject", "concrete unmet", "Reconcile contradictions", "specific evidence gap"]) assert.ok(prompt.includes(phrase), phrase);
});

test("reviewer-only rejection diagnostics reach retries and final report", async () => {
  const feedback: (string | undefined)[] = [];
  const orchestrator = new Orchestrator(
    { async execute(_task, context) { feedback.push(context?.previousFailure); return { success: true, output: "done" }; } },
    { async review(request) { assert.equal(request.verificationSkipped, true); return { review: { approved: false, summary: "Required behavior missing", criteria: [{ criterionId: "AC-1", satisfied: false, evidence: "src/widget.ts does not render the graph" }], issues: ["Add the graph renderer"] } }; } },
    undefined, undefined, undefined, undefined, undefined, true,
  );
  const execution = await orchestrator.executeWorkflow({ id: "w", objective: "test", status: "pending", tasks: [task()] });
  const report = formatReport({ status: "executed", planning: {} as never, metrics: execution.metrics, execution }, true);
  assert.equal(execution.status, "failed");
  for (const detail of ["Required behavior missing", "AC-1: works", "src/widget.ts does not render the graph", "Add the graph renderer"]) {
    assert.ok(feedback[1]?.includes(detail), detail);
    assert.ok(report.includes(detail), detail);
  }
});
