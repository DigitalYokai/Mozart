
<p align="center">
  <img src="assets/mozart-ascii.png" width="200" alt="Mozart" />
</p>

<h1 align="center">Mozart</h1>

<p align="center">
  An orchestration engine for AI coding agents.
</p>

<p align="center">
  Plan. Execute. Coordinate.
</p>

---

## Overview

Mozart is an extensible orchestration engine designed to
coordinate AI coding agents through structured workflows.

Instead of relying on a single agent to handle an entire
task, Mozart separates planning, execution, and coordination
into independent components.

## Core Concepts

- **Planner** — Decomposes objectives into executable tasks.
- **Orchestrator** — Coordinates workflow execution.
- **Workers** — Execute specialized tasks.
- **Workflows** — Define the structure of execution.
- **Metrics** — Track execution performance.

## Tech Stack

- TypeScript
- Node.js
- OpenAI SDK

## Status

Under active development.

## Independent verification

The example in `src/index.ts` verifies `/tmp/mozart-playground` with
`go test -json ./...` and `go test -race -json ./...` before review. Start
Docker and make the pinned image available locally (the verifier never pulls
images):

```sh
docker pull golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804
```

With TypeScript 5.7 or newer installed, compile and run the existing example:

```sh
tsc --outDir dist --target es2022 --module esnext --moduleResolution bundler --rewriteRelativeImportExtensions --skipLibCheck src/index.ts
node dist/index.js
```

Running the example invokes Codex and requires its normal credentials and
human workflow approval. The Go profile in `src/verifiers/go.ts` is selected
by trusted application configuration in `src/index.ts`; it is not chosen by
the reviewer or developer. Adjust the profile for the project before running it. The image has
no network access and Go dependency downloads are disabled, so projects with
external modules need an appropriately prepared trusted image or a different
verification policy. A missing image, unavailable Docker, timeout, or
inconclusive test result fails the workflow without a developer retry.

### Defining a profile

Profiles are trusted application code; do not load them from a repository
being reviewed. Each check in `checks` is required. For example, an operator
could configure a trusted image that contains `/usr/local/bin/check`:

```ts
import type { VerificationProfile } from "./domain/verification.js";
import { genericClassifier } from "./verifiers/classifiers.js";
import { ProfileVerifier } from "./verifiers/profile.js";

const profile: VerificationProfile = {
  id: "example",
  image: "example/checker@sha256:<trusted-image-digest>",
  environment: { CHECK_MODE: "offline" },
  checks: [{
    id: "check",
    executable: "/usr/local/bin/check",
    args: ["--verify"],
    timeoutMs: 120_000,
    classifier: genericClassifier,
  }],
};
const verifier = new ProfileVerifier(workingDirectory, profile);
```

The generic classifier treats a nonzero exit as inconclusive. A trusted custom
`ResultClassifier` can interpret framework-specific evidence to identify a
confirmed test failure. The container executor fixes the isolation options;
profiles cannot configure mounts, networking, privileges, or resource limits.

