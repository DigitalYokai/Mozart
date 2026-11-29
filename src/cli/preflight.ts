import { execFile } from "node:child_process";
import type { VerificationProfile } from "../domain/verification.js";

export class PrerequisiteError extends Error {}

type DockerCheck = (args: string[]) => Promise<void>;

const dockerCheck: DockerCheck = args => new Promise((resolve, reject) => {
  execFile("docker", args, { timeout: 15_000, windowsHide: true }, error => error ? reject(error) : resolve());
});

export async function checkPrerequisites(profile: VerificationProfile, check: DockerCheck = dockerCheck): Promise<void> {
  try {
    await check(["info", "--format", "{{.ServerVersion}}"]);
  } catch {
    throw new PrerequisiteError("Docker is unavailable. Install Docker, start its daemon, and ensure your account can access it; then run 'docker info'.");
  }
  try {
    await check(["image", "inspect", "--format", "{{.Id}}", profile.image]);
  } catch {
    throw new PrerequisiteError(`Required verification image is unavailable locally: ${profile.image}. Review its trust and digest, then run 'docker pull ${profile.image}'.`);
  }
}
