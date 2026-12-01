import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

import type {
  ApprovalProvider,
  ApprovalDecision,
} from "../domain/approval.js";

import type { Workflow } from "../domain/workflow.js";

export class ConsoleApproval implements ApprovalProvider {
  async approve(
    workflow: Workflow
  ): Promise<ApprovalDecision> {
    console.log("\n--- PROPOSED WORKFLOW ---\n");

    console.log(`Objective: ${workflow.objective}`);

    console.log(`Constraints: ${(workflow.constraints ?? []).join("; ") || "None"}`);

    for (const task of workflow.tasks) {
      console.log(`\n[${task.id}] ${task.objective}`);

      console.log(
        `Dependencies: ${task.dependencies.join(", ") || "None"}`
      );

      console.log("Acceptance criteria:");

      for (const criterion of task.acceptanceCriteria) {
        console.log(`  - ${criterion.id}: ${criterion.description}`);
      }
    }

    if (!stdin.isTTY || !stdout.isTTY) return { approved: false, reason: "Workflow approval requires an interactive terminal" };

    const readline = createInterface({
      input: stdin,
      output: stdout,
    });

    try {
      const answer = await readline.question(
        "\nApprove workflow? [y/N]: "
      );

      return {
        approved: answer.trim().toLowerCase() === "y",
      };
    } finally {
      readline.close();
    }
  }
}
