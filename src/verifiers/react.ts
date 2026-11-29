import type { ResultClassifier, VerificationProfile } from "../domain/verification.js";
import { genericClassifier } from "./classifiers.js";

// The wrapper reserves 120 for dependency installation failures. Script failures
// are actionable project failures and follow the existing developer retry path.
export const reactClassifier: ResultClassifier = {
  classify(result) {
    const baseline = genericClassifier.classify(result);
    if (baseline !== "inconclusive") return baseline;
    return result.exitCode === 120 || (result.exitCode !== null && result.exitCode >= 125)
      ? "infrastructure_failure" : "test_failure";
  },
};

export const reactVerificationProfile: VerificationProfile = {
  id: "react",
  image: "node:24-bookworm@sha256:aca79828f8a4afc627f189387c965625bcc419233946210a3b9522d90a59b5c6",
  environment: { CI: "true", npm_config_cache: "/workspace/.mozart-npm-cache", npm_config_offline: "true", npm_config_audit: "false", npm_config_fund: "false" },
  checks: ["lint", "typecheck", "test", "build"].map(id => ({
    id,
    executable: "/bin/sh",
    args: ["-c", `npm ci --offline --include=dev --no-audit --no-fund || exit 120; npm run ${id} || exit 1`],
    timeoutMs: 300_000,
    classifier: reactClassifier,
  })),
};
