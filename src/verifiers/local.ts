import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import type { AuthorizedCommand, CommandRequest, CommandResult } from "../domain/verification.js";

const OUTPUT_LIMIT = 64 * 1024;
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Executes only exact command tuples supplied by a trusted caller. */
export class LocalVerifier {
  private readonly authorized: AuthorizedCommand[];

  constructor(authorized: readonly AuthorizedCommand[]) {
    this.authorized = authorized.map(command => ({ ...command, args: [...command.args] }));
  }

  async execute(request: CommandRequest): Promise<CommandResult> {
    if (!this.authorized.some(command =>
      command.executable === request.executable && command.cwd === request.cwd &&
      command.args.length === request.args.length &&
      command.args.every((arg, index) => arg === request.args[index])
    )) {
      throw new Error("Command is not authorized");
    }
    if (!Number.isInteger(request.timeoutMs) || request.timeoutMs < 1 || request.timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError("timeoutMs must be a positive integer within the Node.js timer range");
    }

    const start = performance.now();
    return new Promise(resolve => {
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutSize = 0;
      let stderrSize = 0;
      let stdoutTruncated = false;
      let stderrTruncated = false;
      let timedOut = false;
      let error: string | undefined;
      let started = false;

      const result = (exitCode: number | null, signal: NodeJS.Signals | null): CommandResult => ({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode, signal, durationMs: performance.now() - start, timedOut,
        stdoutTruncated, stderrTruncated, ...(error === undefined ? {} : { error }),
      });

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(request.executable, [...request.args], {
          cwd: request.cwd, shell: false, stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
        resolve(result(null, null));
        return;
      }

      const capture = (chunk: Buffer, target: Buffer[], size: number): number => {
        const available = Math.max(0, OUTPUT_LIMIT - size);
        if (available > 0) target.push(chunk.subarray(0, available));
        return size + Math.min(chunk.length, available);
      };
      child.stdout?.on("data", (chunk: Buffer) => {
        if (chunk.length > OUTPUT_LIMIT - stdoutSize) stdoutTruncated = true;
        stdoutSize = capture(chunk, stdout, stdoutSize);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (chunk.length > OUTPUT_LIMIT - stderrSize) stderrTruncated = true;
        stderrSize = capture(chunk, stderr, stderrSize);
      });
      child.once("spawn", () => { started = true; });
      child.on("error", cause => { error = cause.message; });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
        // Descendants may inherit the pipes, so do not wait for them to close.
        child.stdout?.destroy();
        child.stderr?.destroy();
      }, request.timeoutMs);
      child.once("close", (exitCode, signal) => {
        clearTimeout(timer);
        resolve(result(started ? exitCode : null, signal));
      });
    });
  }
}
