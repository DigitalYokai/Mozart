import type { CommandResult, ResultClassifier, VerificationStatus } from "../domain/verification.js";

/** Timeout remains a distinct infrastructure outcome for existing callers. */
export const genericClassifier: ResultClassifier = {
  classify(result: CommandResult): VerificationStatus {
    if (result.timedOut) return "timeout";
    if (result.error || result.signal || result.exitCode === null) return "infrastructure_failure";
    return result.exitCode === 0 ? "passed" : "inconclusive";
  },
};
