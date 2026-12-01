import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type { InterventionProvider, InterventionRequest } from "../domain/intervention.js";
import { safeDiagnostic } from "../domain/diagnostics.js";

export function formatIntervention(request: InterventionRequest): string {
  const b = request.blocker;
  return [
    `--- OPERATOR INTERVENTION REQUIRED: ${request.taskId} ---`,
    `Required operation: ${b.requiredOperation}`, `Why needed: ${b.necessity}`,
    `Developer-reported evidence: ${b.evidence}`, `Suspected limitation: ${b.limitation}`,
    `Alternatives investigated: ${b.alternatives}`, `Why insufficient: ${b.alternativesInsufficient}`,
    `Proposed intervention: ${b.intervention}`, `Working directory: ${b.workingDirectory}`,
    `Suggested commands (untrusted; never executed by Mozart): ${b.suggestedCommands.length ? b.suggestedCommands.join("\n  ") : "none"}`,
    `Developer's resolution check: ${b.verification}`,
    `Recorded command event metadata: ${request.commandEvents.length ? JSON.stringify(request.commandEvents) : "none matched; developer evidence is unverified"}`,
    `Unmatched reported event IDs: ${b.commandEventIds.filter(id => !request.commandEvents.some(event => event.id === id)).join(", ") || "none"}`,
  ].map(safeDiagnostic).join("\n");
}

export class ConsoleIntervention implements InterventionProvider {
  async request(request: InterventionRequest): Promise<{ action: "continue"; description: string } | { action: "abort" }> {
    console.log(formatIntervention(request));
    if (!stdin.isTTY || !stdout.isTTY) {
      console.log("Non-interactive session: stopping with task blocked.");
      return { action: "abort" };
    }
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      const answer = await rl.question("After intervention, describe what was done; leave blank to abort: ");
      return answer.trim() ? { action: "continue", description: answer.trim() } : { action: "abort" };
    } catch {
      return { action: "abort" };
    } finally { rl.close(); }
  }
}
