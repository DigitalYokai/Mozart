import { Codex, type Thread } from "@openai/codex-sdk";
import type { Worker, WorkerResult } from "../domain/worker.js";
import type { Task } from "../domain/task.js";
import { buildDeveloperPrompt } from "../prompts/developer.js";
import { developerOutputSchema, developerSchema } from "../schemas/developer.js";
import { DeveloperResult } from "../domain/developer-result.js";
import { handleCodexEvent } from "../events/codex.js";
import { TokenUsage } from "../domain/metrics.js";
import { ExecutionContext } from "../domain/execution-context.js";

export class CodexWorker implements Worker<DeveloperResult> {
  private readonly codex = new Codex();
  private readonly threads = new Map<string, Thread>();
  private readonly threadOptions;
  private readonly commandEvents = new Map<string, { id: string; status: string; exitCode: number | null }[]>();

  constructor(
    private readonly workingDirectory: string
  ) {
    this.threadOptions = { workingDirectory, sandboxMode: "workspace-write" as const, approvalPolicy: "never" as const };
  }

  async execute(task: Task, context?: ExecutionContext): Promise<WorkerResult<DeveloperResult>> {

    const startedAt = performance.now(); // Start of elapsed time

    let usage: TokenUsage | undefined;

    try {
      const thread = this.getOrCreateThread(task.id);
      const prompt = buildDeveloperPrompt(task, context, {
        sandboxMode: this.threadOptions.sandboxMode,
        approvalPolicy: this.threadOptions.approvalPolicy,
        workspace: this.threadOptions.workingDirectory,
        workspacePermissions: "workspace-write; exact effective writable roots are runtime-dependent",
        writableDirectories: "workspace and runtime temporary directories, subject to effective policy",
        networkAccess: "unknown: runtime configuration may restrict network",
        otherRestrictions: "effective runtime and filesystem restrictions may be more restrictive; no approval requests are available",
      });
      const { events } = await thread.runStreamed(prompt, {
        outputSchema: developerOutputSchema,
      });

      let finalResponse = "";
      let completed = false;

      // MARK: LOG CODEX EVENTS
      for await (const event of events) {
        handleCodexEvent(event)
        if (event.type === "item.completed" && event.item.type === "command_execution") {
          const items = this.commandEvents.get(task.id) ?? [];
          items.push({ id: event.item.id, status: event.item.status, exitCode: event.item.exit_code ?? null });
          this.commandEvents.set(task.id, items);
        }

        switch (event.type) {
          case "item.completed":
            if (event.item.type === "agent_message") {
              finalResponse = event.item.text;
            }
            break;

          case "turn.completed":
            completed = true;
            usage = { inputTokens: event.usage.input_tokens, cachedInputTokens: event.usage.cached_input_tokens, outputTokens: event.usage.output_tokens };

            break;

          case "turn.failed":
            throw new Error(event.error.message);
        }
      }

      if (!completed || !finalResponse) {
        throw new Error("Codex did not complete its response");
      }

      // MARK: PARSE TASK RESULT
      const response = developerSchema.parse(
        JSON.parse(finalResponse)
      );

      return {
        success: response.success,
        output: response.summary,
        data: response,
        commandEvents: [...(this.commandEvents.get(task.id) ?? [])],
        metrics: {
          durationMs: performance.now() - startedAt,
          usage,
        }
      };
    } catch (error) {
      return {
        success: false,
        output: String(error),
        metrics: {
          durationMs: performance.now() - startedAt,
          usage,
        }
      };
    }
  }

  private getOrCreateThread(taskId: string): Thread {
    const existing = this.threads.get(taskId)

    if (existing) {
      return existing;
    }

    const thread = this.codex.startThread(this.threadOptions);

    this.threads.set(taskId, thread);

    return thread;
  }

  release(taskId: string): void {
    this.threads.delete(taskId);
    this.commandEvents.delete(taskId);
  }
}
