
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

## Planning outcomes

The planner returns either an `executable` plan containing tasks or a `no_work`
outcome with a reason when the objective is already satisfied. A no-work result
skips workflow approval and execution. Executable plans are validated before
approval and again before execution. Global request constraints are retained on
the workflow and provided to developers and reviewers separately from each
task's acceptance criteria. Custom planner integrations must return the new
outcome discriminator. WorkflowFactory assigns task-local criterion IDs (`AC-1`,
`AC-2`, etc.) by position. IDs remain fixed throughout execution and retries;
reordering criteria in a newly created plan can assign different IDs. Review
integrations must return `criterionId` for each evaluation, while workflow task
criteria expose `{ id, description }`.

## Development and testing

Use Node.js 24.x and npm. Install the exact dependencies from the committed
lockfile with `npm ci`.

## Command-line interface

Requirements: Node.js 24.x, npm, working Codex credentials, and Docker with an
accessible daemon and the trusted verification image installed locally. Runs
start real Codex sessions and may consume credits. Mozart asks for human approval
before execution; it does not automatically approve workflows.

From a local checkout:

```sh
npm ci
npm run build
npm link

mozart --help
mozart --version
mozart profiles
```

The trusted `go` profile runs Go tests and race tests in isolated containers.
The `react` profile checks npm projects with lint, typecheck, test and build scripts.
After reviewing the digest against your trusted source, prepare its image:

```sh
docker pull golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804
```

For example:

```sh
mozart run --workspace ./project --profile go --objective "Implement a REST API" \
  --constraint "Preserve existing interfaces" --constraint "Use only the standard library"
```

`--objective` and `--profile` are required. `--workspace` defaults to the
current directory, and `--constraint` may be repeated. Mozart checks Docker
and the local image before planning; it does not pull images. The Go verifier runs offline, so external modules must already
be available in the trusted image. `mozart profiles` lists the built-in trusted
profiles without requiring Docker or Codex authentication.

### React and TypeScript projects

Review and pull the pinned Node 24 image before running the profile:

```sh
docker pull node:24-bookworm@sha256:aca79828f8a4afc627f189387c965625bcc419233946210a3b9522d90a59b5c6
```

Provide a committed `package-lock.json` and npm scripts named `lint`,
`typecheck`, `test`, and `build`. All four are mandatory. For example, a
Vite, Vitest, TypeScript and ESLint project can use `eslint .`, `tsc --noEmit`,
`vitest run`, and `vite build` respectively. Ensure the scripts exit nonzero on
failure and do not require a terminal. Mozart sets `CI=true` and invokes each
with `npm run`.

Prepare the project's npm cache before verification, using Node 24 and a
compatible Linux environment with access to its configured registry:

```sh
cd ./project
npm ci --include=dev --cache .mozart-npm-cache
mozart run --workspace . --profile react --objective "Implement the requested feature"
```

Keep `.mozart-npm-cache` available in the workspace (normally gitignored),
including tarballs for Linux and its CPU architecture, and refresh it when the
lockfile changes. A host-only cache may omit platform-specific optional
packages; populate it on the target Linux architecture when necessary. Each
check gets a separate workspace copy and runs `npm ci --offline --include=dev`
from that cache before its script. Containers remain network-disabled; packages
or installation scripts that require network access cannot be used during
verification. A missing cache, invalid lockfile, or failed install is reported
as an infrastructure failure; a missing or failing script triggers the normal
verification failure and retry path. Offline installation is repeated for each
check, so large projects may take longer and consume temporary disk space.

Exit codes: 0 for a completed workflow, no work, or an informational command;
1 for a failed workflow; 2 for invalid arguments or configuration; 3 for user
rejection; 4 for missing infrastructure or an unexpected execution error; and
130 for a normal SIGINT termination on systems that report it. Interrupting a
run does not guarantee graceful cleanup. Metrics count known usage only and
report unavailable usage separately. On an execution exception, the engine does
not expose task counts or enough information to calculate retries, so the CLI
reports retries as unavailable. Verification infrastructure failure detection
uses the engine's existing failure messages because its report has no typed
failure category.

## Development commands

```sh
npm ci
npm run typecheck        # strict TypeScript checking, without emitting files
npm run build            # compile source and tests into dist/
npm test                 # build and run the deterministic Node.js test suite
npm run dev              # build and run the existing example entry point
```

The example can also be started with `node dist/index.js` after building. It
starts a real Codex workflow, requires Codex credentials and human approval,
and can consume credits. Building, typechecking and deterministic tests do not
start a Codex session or require Docker or Codex authentication.

### Real-container integration test

Install Docker, start its daemon, and make a trusted Go 1.24 image available
locally. The test needs `/usr/local/go/bin/go` and runs with networking
disabled. For example, after reviewing the image and digest against a trusted
source, use the same pinned image as the example verification profile:

```sh
docker pull golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804
export MOZART_CONTAINER_TEST_IMAGE='golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804'
npm run test:integration
```

The command reports missing prerequisites as errors. It executes the real
container isolation test; `npm test` runs the remaining deterministic tests.
The verifier uses locally available images and does not pull them itself.

## Execution metrics

`Mozart.run()` returns `metrics` for executed and rejected plans. If planning,
approval, or execution throws, `mozart.getMetrics()` returns the final snapshot;
the original error still propagates. A new run resets the snapshot. Direct
`orchestrator.executeWorkflow()` calls start a separate measurement and expose
it through the returned report or `orchestrator.getMetrics()` after an error.

`planner`, `developer`, and `reviewer` each report `totalAttempts` (component
invocations), `totalDurationMs`, `usage`, and
`executionsWithUnavailableTokenUsage`. `developer.totalAttempts` is also the
number of developer attempts. The existing top-level `totalAttempts`,
`totalDurationMs`, `usage`, and `executionsWithUnavailableTokenUsage` retain
their developer-plus-reviewer meaning. `aggregateKnownUsage` adds known planner
usage to those token totals; unavailable usage is not estimated.

`verifier` reports invocations, commands executed, invocation duration, and
check outcomes, including unauthorized checks. Commands count check requests
submitted to the executor, excluding container cleanup; a submitted command
may fail before the command inside the container actually starts. For custom
verifiers, set `commandExecuted` on each evidence item; when omitted, an item
with a result is counted as one command. Infrastructure errors include both
classified check errors and verifier invocations that throw. A throwing custom
verifier cannot provide partial evidence through the current interface.

`cumulativeComponentDurationMs` is the sum of planner, developer, reviewer,
and verifier invocation durations. `elapsedMs` is monotonic wall-clock time
from the beginning to the end of the run, including human approval and other
overhead. Component durations may be supplied by integrations, so neither
duration is derived from or expected to equal the other.

### Environmental blockers

The developer can report a structured environmental blocker when a required
prerequisite cannot reasonably be satisfied with its current permissions. The
CLI displays the developer's report separately from any matched recorded command
event metadata. Suggested commands are untrusted and are never run by Mozart.
The operator may describe an intervention or abort. In non-interactive sessions
the workflow stops blocked with exit code 4. At most two interventions are
accepted per task; the developer must report a verification result after each
intervention, and another blocker remains blocked. Intervention does not expand
sandbox permissions, and an operator-prepared resource must still be accessible
to the developer. Blocked workflows cannot be resumed after process exit.

Developer attempt metrics count all model invocations, including recovery turns;
the CLI retry count excludes blocker turns. Diagnostic redaction is best effort:
developers and operators must not include credentials in reports or commands.

### Developer classification evaluation

`npm run evaluate:classification -- --real-model` explicitly opts into real
Codex calls and API usage. It runs ten synthetic, controlled fact scenarios in
temporary workspaces, not live fault injection or a test of actual infrastructure.
Each JSON result records expected and observed outcomes, blocker false positives
and negatives, proposed intervention, available token usage, and retry count.
Before any model calls, the harness creates and verifies a separate temporary
Git repository for each scenario. Setup failures and missing valid developer
responses stop the run as evaluation errors, not classifications; temporary
workspaces are removed when the run exits normally or with an error.
Intervention correctness requires manual operator assessment; model errors are
reported separately. The scenarios have no orchestration retries, so their zero
retry count is not a measurement of retry behavior. Deterministic mocked tests
exercise orchestration and do not measure model classification reliability.

## Tech Stack

- TypeScript
- Node.js
- OpenAI SDK

## Status

Under active development.

### Skipping independent verification

Use `--skip-verification` with `mozart run` to run without the independent
verifier. The required profile and workspace are still validated, but Docker
and the verification image are not required. Planning, human approval,
developer attempts, and independent review still run, and a task completes only
after reviewer approval. The developer should attempt relevant project checks
and report their actual results; the reviewer evaluates the implementation,
acceptance criteria, and available evidence. The execution report explicitly
marks independent verification as skipped, not passed. Without the flag,
independent verification remains required.

## Independent verification

The example in `src/index.ts` verifies `/tmp/mozart-playground` with
`go test -json ./...` and `go test -race -json ./...` before review. Start
Docker and make the pinned image available locally (the verifier never pulls
images):

```sh
docker pull golang:1.24@sha256:d2d2bc1c84f7e60d7d2438a3836ae7d0c847f4888464e7ec9ba3a1339a1ee804
```

Compile and run the existing example:

```sh
npm run build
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

