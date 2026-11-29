import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalVerifier } from "../verifiers/local.ts";
import type { CommandRequest } from "../domain/verification.ts";

const cwd = process.cwd();
const command = (script: string, timeoutMs = 5000): CommandRequest => ({
  executable: process.execPath, args: ["-e", script], cwd, timeoutMs,
});
const run = (request: CommandRequest) => new LocalVerifier([request]).execute(request);

test("captures both streams, exit code, and duration without a shell", async () => {
  const result = await run(command('process.stdout.write("hello"); process.stderr.write("oops"); process.exitCode = 7'));
  assert.equal(result.stdout, "hello");
  assert.equal(result.stderr, "oops");
  assert.equal(result.exitCode, 7);
  assert.equal(result.signal, null);
  assert.equal(result.timedOut, false);
  assert.ok(result.durationMs >= 0);
});

test("requires an exact authorization and copies its argument list", async () => {
  const request = command('process.stdout.write("ok")');
  const args = [...request.args];
  const verifier = new LocalVerifier([{ ...request, args }]);
  args[1] = 'process.stdout.write("changed")';
  assert.equal((await verifier.execute(request)).stdout, "ok");
  await assert.rejects(verifier.execute({ ...request, args }), /not authorized/);
  await assert.rejects(verifier.execute({ ...request, cwd: `${cwd}/other` }), /not authorized/);
  await assert.rejects(verifier.execute({ ...request, executable: "other" }), /not authorized/);
});

test("bounds each output stream and continues draining", async () => {
  const result = await run(command('process.stdout.write("a".repeat(100000)); process.stderr.write("b".repeat(100000))'));
  assert.equal(Buffer.byteLength(result.stdout), 65536);
  assert.equal(Buffer.byteLength(result.stderr), 65536);
  assert.equal(result.stdoutTruncated, true);
  assert.equal(result.stderrTruncated, true);
  assert.equal(result.exitCode, 0);
});

test("kills a command when its timeout expires", async () => {
  const result = await run(command("setInterval(() => {}, 1000)", 100));
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, null);
  assert.equal(result.signal, "SIGKILL");
});

test("reports missing executables and invalid working directories", async () => {
  const missing = { executable: "/mozart-nonexistent-executable", args: [], cwd, timeoutMs: 1000 };
  const result = await run(missing);
  assert.match(result.error ?? "", /ENOENT/);
  assert.equal(result.exitCode, null);
  const badCwd = await run({ ...missing, executable: process.execPath, cwd: "/mozart-nonexistent-directory" });
  assert.match(badCwd.error ?? "", /ENOENT/);
});

test("rejects invalid timeouts and reports synchronous spawn failures", async () => {
  const request = command("");
  await assert.rejects(run({ ...request, timeoutMs: 0 }), RangeError);
  await assert.rejects(run({ ...request, timeoutMs: Infinity }), RangeError);
  const invalid = { ...request, executable: "bad\0name" };
  const result = await run(invalid);
  assert.ok(result.error);
  assert.equal(result.exitCode, null);
});
