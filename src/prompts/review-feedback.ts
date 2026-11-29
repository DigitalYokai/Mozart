import type { Task } from "../domain/task.js";
import type {
  ReviewerResult,
} from "../domain/reviewer-result.js";

export function buildReviewFeedback(
  review: ReviewerResult,
  task: Task
): string {
  const failedCriteria = review.criteria.filter(
    criterion => !criterion.satisfied
  );

  return `
The independent reviewer rejected your implementation.

SUMMARY:
${review.summary}

UNSATISFIED ACCEPTANCE CRITERIA:
${failedCriteria
      .map(c => `- ${c.criterionId}: ${task.acceptanceCriteria.find(criterion => criterion.id === c.criterionId)!.description}\n  Evidence: ${c.evidence}`)
      .join("\n") || "None"}

REPORTED ISSUES:
${review.issues
      .map(issue => `- ${issue}`)
      .join("\n") || "None"}

Address the reported defects while preserving
correct parts of the implementation.
`.trim();
}
