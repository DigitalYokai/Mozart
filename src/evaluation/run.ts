import { evaluate } from "./evaluate.js";

if (!process.argv.includes("--real-model")) {
  console.error("Opt in with --real-model; this makes real Codex calls and consumes API usage.");
  process.exitCode = 2;
} else {
  try {
    await evaluate();
  } catch (error) {
    // No valid classification can be inferred from a setup or response failure.
    console.error(JSON.stringify({ type: "evaluation_error", error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  }
}
