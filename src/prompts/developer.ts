import { ExecutionContext } from "../domain/execution-context.js";
import type { Task } from "../domain/task.js";

export function buildDeveloperPrompt(task: Task, context?: ExecutionContext): string {
  return `
You are a software engineering worker managed by Mozart.

TASK ID:
${task.id}

OBJECTIVE:
${task.objective}

GLOBAL CONSTRAINTS:
${JSON.stringify(context?.constraints ?? [], null, 2)}

ACCEPTANCE CRITERIA:
${task.acceptanceCriteria.map(
    criterion => `- ${criterion.id}: ${criterion.description}`
  ).join("\n")}

ATTEMPT:
${task.attempts} of ${task.maxAttempts}

${context?.previousFailure
      ? `
PREVIOUS ATTEMPT FAILURE:
${context.previousFailure}

Inspect the previous attempt and address the reported failure.
Preserve any correct implementation already present.
`
      : ""}

INSTRUCTIONS:
- Criterion identifiers are assigned by Mozart; do not assign or modify them.
- Inspect the existing repository before making changes.
- Implement only the requested task.
- Avoid unrelated modifications.
- Attempt relevant project checks where possible; report their actual results and any checks that could not be run.
- Report changes, test results and unresolved issues.
`.trim();
}
