import type {
  ReviewerResult,
} from "../domain/reviewer-result.js";

export function buildReviewFeedback(
  review: ReviewerResult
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
      .map(c => `- ${c.criterion}\n  Evidence: ${c.evidence}`)
      .join("\n") || "None"}

REPORTED ISSUES:
${review.issues
      .map(issue => `- ${issue}`)
      .join("\n") || "None"}

Address the reported defects while preserving
correct parts of the implementation.
`.trim();
}
