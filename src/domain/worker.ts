import { ExecutionContext } from "./execution-context.js";
import { ExecutionMetrics } from "./metrics.js";
import type { Task } from "./task.js";

export interface WorkerResult<T = unknown> {
  success: boolean;
  output: string;
  data?: T;
  commandEvents?: { id: string; status: string; exitCode: number | null }[];
  metrics?: ExecutionMetrics
}

export interface Worker<T = unknown> {
  execute(task: Task, context?: ExecutionContext): Promise<WorkerResult<T>>;
  release?(taskId: string): void;
}
