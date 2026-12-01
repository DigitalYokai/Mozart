import type { Task } from "../domain/task.js";
import type {
  ReviewerResult,
} from "../domain/reviewer-result.js";

export class ReviewValidator {
  validate(task: Task, review: ReviewerResult): void {
    const expected = new Set(task.acceptanceCriteria.map(c => c.id));
    const reviewed = new Set<string>();

    if (expected.size === 0) {
      throw new Error("Task has no acceptance criteria");
    }

    if (task.acceptanceCriteria.some(c => !c.id.trim())) {
      throw new Error("Task contains empty criterion ID");
    }

    if (expected.size !== task.acceptanceCriteria.length) {
      throw new Error("Task contains duplicate criteria");
    }

    for (const criterion of review.criteria) {
      if (!expected.has(criterion.criterionId)) {
        throw new Error(
          `Unknown criterion: ${criterion.criterionId}`
        );
      }

      if (reviewed.has(criterion.criterionId)) {
        throw new Error(
          `Duplicate criterion: ${criterion.criterionId}`
        );
      }

      if (!criterion.evidence.trim()) {
        throw new Error(
          `Missing evidence: ${criterion.criterionId}`
        );
      }

      reviewed.add(criterion.criterionId);
    }

    for (const criterion of expected) {
      if (!reviewed.has(criterion)) {
        throw new Error(
          `Missing criterion: ${criterion}`
        );
      }
    }

    if (
      review.approved &&
      review.criteria.some(c => !c.satisfied)
    ) {
      throw new Error(
        "Reviewer approved despite unsatisfied criteria"
      );
    }

    if (!review.approved && !review.criteria.some(c => !c.satisfied) &&
        (!review.summary.trim() || !review.issues.some(issue => issue.trim()))) {
      throw new Error("Rejection must identify an unmet requirement and supporting evidence");
    }
  }
}
