import { cp, chmod, lstat, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { LocalVerifier } from "./local.js";
import type { AuthorizedCommand, CommandRequest, CommandResult, VerificationProfile } from "../domain/verification.js";

export type ContainerCommandRunner = (request: CommandRequest) => Promise<CommandResult>;

async function makeWritable(path: string): Promise<void> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    await chmod(path, 0o777);
    for (const name of await readdir(path)) await makeWritable(join(path, name));
  } else if (stat.isFile()) {
    await chmod(path, stat.mode | 0o666);
  } else {
    throw new Error(`Unsupported workspace file type: ${path}`);
  }
}

export interface ContainerExecution {
  command: AuthorizedCommand;
  result?: CommandResult;
  error?: string;
  unauthorized?: boolean;
  commandExecuted?: boolean;
}

/** Executes only checks captured from trusted configuration; it never interprets test output. */
export class ContainerExecutor {
  private readonly profile: VerificationProfile;
  constructor(private readonly workspace: string, profile: VerificationProfile,
    private readonly docker = "docker", private readonly run: ContainerCommandRunner = request => new LocalVerifier([request]).execute(request)) {
    this.profile = { ...profile, environment: { ...profile.environment }, checks: profile.checks.map(check => ({ ...check, args: [...check.args] })) };
  }

  async execute(checkId: string): Promise<ContainerExecution> {
    const checks = this.profile.checks;
    const check = checks.find(item => item.id === checkId);
    const command = { executable: check?.executable ?? "", args: [...(check?.args ?? [])], cwd: "/workspace" };
    const execution: ContainerExecution = { command };
    const env = Object.entries(this.profile.environment ?? {});
    if (!this.profile.id || !this.profile.image || this.profile.image.startsWith("-") || this.profile.image.includes("\0") ||
        !checks.length || new Set(checks.map(item => item.id)).size !== checks.length ||
        checks.some(item => !item.id || !item.executable.startsWith("/") || item.executable.includes("\0") ||
          item.args.some(arg => typeof arg !== "string" || arg.includes("\0")) ||
          !Number.isInteger(item.timeoutMs) || item.timeoutMs < 1 || item.timeoutMs > 2_147_483_647) ||
        env.some(([key, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === "HOME" || typeof value !== "string" || value.includes("\0")) || !check) {
      return { ...execution, unauthorized: true, error: "Unknown check or invalid trusted verification profile" };
    }
    let temp: string | undefined;
    let containerName: string | undefined;
    try {
      const source = await realpath(this.workspace);
      temp = await mkdtemp(join(tmpdir(), "mozart-verification-"));
      const pathFromSource = relative(source, await realpath(temp));
      if (!isAbsolute(pathFromSource) && pathFromSource !== ".." && !pathFromSource.startsWith(`..${sep}`)) {
        throw new Error("Temporary directory is inside the workspace");
      }
      const copy = join(temp, "workspace");
      await cp(source, copy, { recursive: true, verbatimSymlinks: true, filter: path => path !== join(source, ".git") });
      await makeWritable(temp);
      containerName = `mozart-verification-${randomUUID()}`;
      const request: CommandRequest = {
        executable: this.docker, cwd: dirname(temp), timeoutMs: check.timeoutMs,
        args: ["run", "--name", containerName, "--pull", "never", "--network", "none", "--read-only",
          "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "256",
          "--memory", "2g", "--user", "65534:65534", "--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=1g",
          "--env", "HOME=/tmp", ...env.flatMap(([key, value]) => ["--env", `${key}=${value}`]),
          "--mount", `type=bind,src=${copy},dst=/workspace`,
          "--workdir", "/workspace", "--entrypoint", check.executable, this.profile.image, ...check.args],
      };
      execution.commandExecuted = true;
      execution.result = await this.run(request);
      // Docker reserves 125–127 for launch failures; treat them conservatively.
      if (!execution.result.timedOut && execution.result.exitCode !== null && execution.result.exitCode >= 125) {
        execution.error = `Container launch or execution failed (exit ${execution.result.exitCode})`;
      }
    } catch (error) {
      execution.error = String(error);
    } finally {
      if (containerName) {
        try {
          const cleanup = await this.run({ executable: this.docker, args: ["rm", "-f", "-v", containerName], cwd: dirname(temp!), timeoutMs: 15000 });
          if (cleanup.timedOut || cleanup.error || cleanup.signal || (cleanup.exitCode !== 0 && !/No such container/i.test(cleanup.stderr))) {
            throw new Error(cleanup.error ?? cleanup.stderr ?? "Container cleanup failed");
          }
        } catch (error) {
          execution.error = `Container cleanup failed: ${String(error)}`;
        }
      }
      if (temp) {
        try { await rm(temp, { recursive: true, force: true }); }
        catch (error) { execution.error = `Temporary workspace cleanup failed: ${String(error)}`; }
      }
    }
    return execution;
  }
}
