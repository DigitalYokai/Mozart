import type { CommandResult, ResultClassifier, VerificationProfile, VerificationStatus } from "../domain/verification.js";
import { genericClassifier } from "./classifiers.js";

export const goTestClassifier: ResultClassifier = {
  classify(result: CommandResult): VerificationStatus {
    const generic = genericClassifier.classify(result);
    if (generic !== "inconclusive") return generic;
    if (result.exitCode !== null && result.exitCode >= 125) return "infrastructure_failure";
    for (const line of result.stdout.split("\n")) {
      try {
        const event: unknown = JSON.parse(line);
        if (typeof event === "object" && event !== null && "Action" in event && event.Action === "fail" &&
            "Test" in event && typeof event.Test === "string" && event.Test.length > 0 &&
            "Package" in event && typeof event.Package === "string" && event.Package.length > 0) return "test_failure";
      } catch { /* Non-JSON output is not proof of a test failure. */ }
    }
    return "inconclusive";
  },
};

export const goVerificationProfile: VerificationProfile = {
  id: "go",
  image: "golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804",
  environment: { GOCACHE: "/tmp/go-cache", GOPATH: "/tmp/go", GOPROXY: "off" },
  checks: [
    { id: "test", executable: "/usr/local/go/bin/go", args: ["test", "-json", "./..."], timeoutMs: 120_000, classifier: goTestClassifier },
    { id: "race", executable: "/usr/local/go/bin/go", args: ["test", "-race", "-json", "./..."], timeoutMs: 180_000, classifier: goTestClassifier },
  ],
};
