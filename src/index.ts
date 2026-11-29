import { Mozart } from "./mozart.js";

import { CodexPlanner } from "./planners/codex.js";
import { CodexWorker } from "./workers/codex.js";
import { CodexReviewer } from "./reviewers/codex.js";

import { Orchestrator } from "./engine/orchestrator.js";
import { ConsoleApproval } from "./approvals/console.js";

const workingDirectory = "/tmp/mozart-playground";

const planner = new CodexPlanner(workingDirectory);
const worker = new CodexWorker(workingDirectory);
const reviewer = new CodexReviewer(workingDirectory);
const approval = new ConsoleApproval();

const orchestrator = new Orchestrator(
  worker,
  reviewer
);

const mozart = new Mozart(
  planner,
  orchestrator,
  approval
);

const result = await mozart.run({
  objective: "Build a simple REST API in Go.",
  constraints: [
    "Use only the Go standard library.",
    "Use in-memory storage.",
    "Implement a GET /health endpoint.",
    "Include automated tests.",
  ],
});

console.log("\n--- MOZART EXECUTION REPORT ---\n");
console.log(JSON.stringify(result, null, 2));
