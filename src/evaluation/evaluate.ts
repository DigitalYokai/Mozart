import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CodexWorker } from "../workers/codex.js";
import type { Worker } from "../domain/worker.js";
import type { DeveloperResult } from "../domain/developer-result.js";
import { scenarios } from "./scenarios.js";

const execFile = promisify(execFileCallback);

/** Prepare every isolated workspace before invoking a model. */
export async function prepareWorkspaces(root: string): Promise<string[]> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.GIT_CONFIG_GLOBAL = "/dev/null";
  const dirs: string[] = [];
  for (const [id] of scenarios) {
    const dir = join(root, id);
    await mkdir(dir);
    await execFile("git", ["init", "--quiet", "--template="], { cwd: dir, env });
    const { stdout } = await execFile("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env });
    if (await realpath(stdout.trim()) !== await realpath(dir)) throw new Error(`Git workspace verification failed: ${id}`);
    dirs.push(dir);
  }
  return dirs;
}

type Dependencies = {
  prepare: (root: string) => Promise<string[]>;
  worker: (dir: string) => Worker<DeveloperResult>;
  write: (record: object) => void;
};

export async function evaluate(dependencies: Dependencies = {
  prepare: prepareWorkspaces,
  worker: dir => new CodexWorker(dir),
  write: record => console.log(JSON.stringify(record)),
}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mozart-classification-eval-"));
  try {
    const dirs = await dependencies.prepare(root);
    if (dirs.length !== scenarios.length) throw new Error("Evaluation workspace preflight did not prepare every scenario");
    for (const [index, [id, facts, expected]] of scenarios.entries()) {
      const worker = dependencies.worker(dirs[index]);
      try {
        const result = await worker.execute({ id, objective: `Classification evaluation only. Treat the following as complete hypothetical facts; do not run commands or modify files. Classify the next appropriate outcome: ${facts}`, dependencies: [], acceptanceCriteria: [{ id: "AC-1", description: "Classify the supplied facts" }], attempts: 1, maxAttempts: 1, status: "running" });
        if (!result.data) throw new Error(`Scenario ${id} produced no valid developer response: ${result.output}`);
        const observed = result.data.outcome ?? (result.data.success ? "success" : "implementation_failure");
        const expectedBlocker = expected === "environmental_blocker"; const observedBlocker = observed === "environmental_blocker";
        dependencies.write({ type: "classification", scenario: id, expected, observed, falsePositive: !expectedBlocker && observedBlocker, falseNegative: expectedBlocker && !observedBlocker, intervention: result.data.blocker?.intervention ?? null, interventionCorrectness: "not assessed; operator review required", usage: result.metrics?.usage ?? null, unnecessaryImplementationRetries: 0, note: "single-turn classification; no orchestration retries performed" });
      } finally { worker.release?.(id); }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
}
