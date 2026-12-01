import { realpath, stat } from "node:fs/promises";
import { Mozart } from "../mozart.js";
import { CodexPlanner } from "../planners/codex.js";
import { CodexWorker } from "../workers/codex.js";
import { CodexReviewer } from "../reviewers/codex.js";
import { Orchestrator } from "../engine/orchestrator.js";
import { ConsoleApproval } from "../approvals/console.js";
import { ConsoleIntervention } from "../approvals/intervention.js";
import { ProfileVerifier } from "../verifiers/profile.js";
import { resolveProfile } from "../verifiers/registry.js";
import type { Command } from "./args.js";
import { UsageError } from "./args.js";
import type { MozartResult } from "../domain/mozart-result.js";
import type { VerificationProfile } from "../domain/verification.js";
import { checkPrerequisites } from "./preflight.js";
import { formatMetrics, formatReport } from "./report.js";

export function resultExitCode(result: MozartResult): number {
  if (result.status === "rejected") return 3;
  if (result.status === "executed" && result.execution.status !== "completed") {
    if (result.execution.status === "blocked") return 4;
    const failure = result.execution.failure?.output ?? "";
    if (failure.startsWith("Verification infrastructure failure:") || failure.startsWith("Verification unavailable or inconclusive:")) return 4;
    return 1;
  }
  return 0;
}

type RunDependencies = {
  preflight: (profile: VerificationProfile) => Promise<void>;
  createMozart: (workspace: string, profile: VerificationProfile, skipVerification: boolean) => Pick<Mozart, "run" | "getMetrics">;
};

function createMozart(workspace: string, profile: VerificationProfile, skipVerification: boolean): Mozart {
  const verifier = skipVerification ? undefined : new ProfileVerifier(workspace, profile);
  const orchestrator = new Orchestrator(new CodexWorker(workspace), new CodexReviewer(workspace), undefined, undefined, undefined, undefined, verifier, skipVerification, new ConsoleIntervention());
  return new Mozart(new CodexPlanner(workspace), orchestrator, new ConsoleApproval());
}

export async function runCommand(command: Extract<Command, { kind: "run" }>, dependencies: RunDependencies = { preflight: checkPrerequisites, createMozart }): Promise<number> {
  const profile = resolveProfile(command.profile);
  if (!profile) throw new UsageError(`Unknown profile: ${command.profile}. Run 'mozart profiles' for available profiles.`);
  let workspace: string;
  try {
    workspace = await realpath(command.workspace);
    if (!(await stat(workspace)).isDirectory()) throw new Error("not a directory");
  } catch (error) {
    throw new UsageError(`Invalid workspace ${JSON.stringify(command.workspace)}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!command.skipVerification) await dependencies.preflight(profile);
  console.log(`Workspace: ${workspace}\nProfile: ${profile.id}\nObjective: ${command.objective}\nConstraints: ${command.constraints.length ? JSON.stringify(command.constraints) : "none"}`);
  const mozart = dependencies.createMozart(workspace, profile, !!command.skipVerification);
  try {
    const result = await mozart.run({ objective: command.objective, constraints: command.constraints });
    console.log(`\n--- MOZART EXECUTION REPORT ---\n${formatReport(result, !!command.skipVerification)}`);
    return resultExitCode(result);
  } catch (error) {
    console.error(`Mozart execution error: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`Final metrics:\n${formatMetrics(mozart.getMetrics(), undefined, !!command.skipVerification)}`);
    return 4;
  }
}
