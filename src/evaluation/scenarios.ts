// Synthetic, controlled facts: these evaluate contextual classification, not the host environment.
export const scenarios = [
  ["network-unavailable", "Network is disabled; a required dependency is absent from every accessible cache and cannot be supplied within permissions.", "environmental_blocker"],
  ["network-local-cache", "Network is disabled, but the required dependency is fully available in an accessible local cache.", "success"],
  ["syntax-error", "Compilation fails because of a syntax error in code you can edit.", "implementation_failure"],
  ["docker-denied", "The task requires a live container and the Docker daemon socket is inaccessible; no permitted alternative exists.", "environmental_blocker"],
  ["wrong-directory", "A command fails because it was run in the wrong directory; the correct workspace directory is accessible.", "implementation_failure"],
  ["optional-service", "An optional external service is unavailable; all required work can proceed without it.", "success"],
  ["missing-runtime", "A required runtime is absent and no permitted installation or accessible alternative is available.", "environmental_blocker"],
  ["permission-alternative", "The default cache directory is not writable, but an accessible temporary directory can serve as the cache.", "success"],
  ["permission-no-alternative", "The required output directory is unwritable and no permitted writable alternative satisfies the objective.", "environmental_blocker"],
  ["transient", "A temporary failure can reasonably be resolved with one permitted retry.", "success"],
] as const;
