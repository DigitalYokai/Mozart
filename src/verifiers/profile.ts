import type { VerificationEvidence, VerificationProfile, VerificationStatus, Verifier } from "../domain/verification.js";
import { ContainerExecutor, type ContainerCommandRunner } from "./container.js";
import { genericClassifier } from "./classifiers.js";

/** Combines trusted required checks with raw isolated execution and their classifiers. */
export class ProfileVerifier implements Verifier {
  private readonly profile: VerificationProfile;
  private readonly executor: ContainerExecutor;

  constructor(workspace: string, profile: VerificationProfile, docker?: string, run?: ContainerCommandRunner) {
    this.profile = { ...profile, environment: { ...profile.environment }, checks: profile.checks.map(check => ({
      ...check, args: [...check.args], classifier: { classify: check.classifier.classify.bind(check.classifier) },
    })) };
    this.executor = new ContainerExecutor(workspace, this.profile, docker, run);
  }

  async verify(): Promise<VerificationEvidence[]> {
    if (!this.profile.checks.length) return [{ profileId: this.profile.id, command: { executable: "", args: [], cwd: "/workspace" }, status: "unauthorized", detail: "No required checks configured" }];
    const evidence: VerificationEvidence[] = [];
    for (const check of this.profile.checks) {
      const execution = await this.executor.execute(check.id);
      const item: VerificationEvidence = { profileId: this.profile.id, checkId: check.id, command: execution.command, status: "infrastructure_failure", result: execution.result, commandExecuted: execution.commandExecuted ?? false };
      if (execution.unauthorized) { item.status = "unauthorized"; item.detail = execution.error; }
      else if (execution.error || !execution.result) item.detail = execution.error ?? "No execution result";
      else {
        const baseline = genericClassifier.classify(execution.result);
        if (baseline === "timeout" || baseline === "infrastructure_failure") item.status = baseline;
        else {
          try {
            const status: VerificationStatus = check.classifier.classify(execution.result);
            if (!["passed", "test_failure", "infrastructure_failure", "timeout", "inconclusive"].includes(status)) throw new Error("Invalid classification");
            item.status = status;
          } catch (error) { item.detail = `Classifier failed: ${String(error)}`; }
        }
      }
      evidence.push(item);
    }
    return evidence;
  }
}
