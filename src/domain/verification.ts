/** A command approved by the caller, including its exact arguments and directory. */
export interface AuthorizedCommand {
  executable: string;
  args: readonly string[];
  cwd: string;
}

export interface CommandRequest extends AuthorizedCommand {
  timeoutMs: number;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationMs: number;
  timedOut: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  error?: string;
}

export type VerificationStatus = "passed" | "test_failure" | "infrastructure_failure" | "unauthorized" | "timeout" | "inconclusive";

export interface VerificationEvidence {
  command: AuthorizedCommand;
  status: VerificationStatus;
  result?: CommandResult;
  detail?: string;
  profileId?: string;
  checkId?: string;
  /** True when this check was submitted for execution; cleanup commands are excluded. */
  commandExecuted?: boolean;
}

/** Classifiers are trusted application code, not project-supplied configuration. */
export interface ResultClassifier {
  classify(result: CommandResult): VerificationStatus;
}

/** Each listed check is required; commands are never selected by an AI agent. */
export interface VerificationCheck {
  id: string;
  executable: string;
  args: readonly string[];
  timeoutMs: number;
  classifier: ResultClassifier;
}

export interface VerificationProfile {
  id: string;
  image: string;
  environment?: Readonly<Record<string, string>>;
  checks: readonly VerificationCheck[];
}

/** The caller, never the reviewer or developer, supplies the verification policy. */
export interface Verifier {
  verify(): Promise<VerificationEvidence[]>;
}
