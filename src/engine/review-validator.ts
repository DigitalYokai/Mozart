import type { Task } from "../domain/task.js";
import type {
  ReviewerResult,
} from "../domain/reviewer-result.js";

export class ReviewValidator {
  validate(task: Task, review: ReviewerResult): void {
    const expected = new Set(task.acceptanceCriteria);
    const reviewed = new Set<string>();

    if (expected.size === 0) {
      throw new Error("Task has no acceptance criteria");
    }

    if (expected.size !== task.acceptanceCriteria.length) {
      throw new Error("Task contains duplicate criteria");
    }

    for (const criterion of review.criteria) {
      if (!expected.has(criterion.criterion)) {
        throw new Error(
          `Unknown criterion: ${criterion.criterion}`
        );
      }

      if (reviewed.has(criterion.criterion)) {
        throw new Error(
          `Duplicate criterion: ${criterion.criterion}`
        );
      }

      if (!criterion.evidence.trim()) {
        throw new Error(
          `Missing evidence: ${criterion.criterion}`
        );
      }

      reviewed.add(criterion.criterion);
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
  }
}
