import { readFileSync } from "node:fs";
import { parseCommand, UsageError } from "./args.js";
import { runCommand } from "./run.js";
import { PrerequisiteError } from "./preflight.js";
import { listProfiles } from "../verifiers/registry.js";

const help = `Usage: mozart <command> [options]

Commands:
  run       Plan and execute a workflow with human approval
  profiles  List available verification profiles

Options:
  --help, -h  Show this help
  --version   Show the installed version

Run options:
  --objective <text>   Objective to implement (required)
  --profile <name>     Verification profile (required)
  --workspace <path>   Project directory (default: current directory)
  --constraint <text>  Global constraint (repeatable)
  --skip-verification   Skip independent verification (reviewer approval still required)
`;

export async function main(args: string[]): Promise<number> {
  try {
    const command = parseCommand(args);
    switch (command.kind) {
      case "help": console.log(help); return 0;
      case "version": {
        const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
        console.log(pkg.version); return 0;
      }
      case "profiles": for (const profile of listProfiles()) console.log(`${profile.id}  ${profile.checks.map(check => check.id).join(", ")}  ${profile.image}`); return 0;
      case "run": return await runCommand(command);
    }
  } catch (error) {
    if (error instanceof UsageError) { console.error(`Error: ${error.message}\nRun 'mozart --help' for usage.`); return 2; }
    if (error instanceof PrerequisiteError) { console.error(`Preflight failed: ${error.message}`); return 4; }
    console.error("Mozart failed:", error instanceof Error ? error.message : String(error)); return 4;
  }
}
