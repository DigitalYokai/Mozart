import { parseArgs } from "node:util";

export type Command =
  | { kind: "help" | "version" | "profiles" }
  | { kind: "run"; workspace: string; profile: string; objective: string; constraints: string[]; skipVerification?: boolean };

export class UsageError extends Error {}

export function parseCommand(args: string[]): Command {
  if (args.length === 0 || (args.length === 1 && ["--help", "-h"].includes(args[0]))) return { kind: "help" };
  if (args.length === 1 && args[0] === "--version") return { kind: "version" };
  if (args[0] === "profiles" && args.length === 1) return { kind: "profiles" };
  if (args[0] !== "run") throw new UsageError(`Unknown command or option: ${args[0]}`);

  try {
    const { values, tokens } = parseArgs({ args: args.slice(1), strict: true, tokens: true, options: {
      workspace: { type: "string" }, profile: { type: "string" }, objective: { type: "string" },
      constraint: { type: "string", multiple: true }, "skip-verification": { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    for (const name of ["workspace", "profile", "objective", "help", "skip-verification"]) {
      if (tokens.filter(token => token.kind === "option" && token.name === name).length > 1) throw new UsageError(`Option --${name} may only be specified once`);
    }
    if (values.help) {
      if (tokens.length !== 1) throw new UsageError("--help cannot be combined with run options");
      return { kind: "help" };
    }
    if (!values.objective?.trim()) throw new UsageError("--objective is required and must not be empty");
    if (!values.profile?.trim()) throw new UsageError("--profile is required and must not be empty");
    if (values.workspace !== undefined && !values.workspace.trim()) throw new UsageError("--workspace must not be empty");
    if (values.constraint?.some(value => !value.trim())) throw new UsageError("--constraint must not be empty");
    return { kind: "run", objective: values.objective, profile: values.profile, workspace: values.workspace ?? process.cwd(), constraints: values.constraint ?? [], ...(values["skip-verification"] ? { skipVerification: true } : {}) };
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}
