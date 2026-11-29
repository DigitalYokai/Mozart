export type TaskStatus =
  | "pending"
  | "reviewing"
  | "running"
  | "completed"
  | "failed"
  | "blocked";

export interface AcceptanceCriterion {
  id: string;
  description: string;
}

export interface Task {
  id: string;
  objective: string;
  dependencies: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  attempts: number;
  maxAttempts: number;
  status: TaskStatus;
}
