import type { VerificationProfile } from "../domain/verification.js";
import { goVerificationProfile } from "./go.js";
import { reactVerificationProfile } from "./react.js";

// Profiles are trusted application configuration, never loaded from a workspace.
const profiles: readonly VerificationProfile[] = [goVerificationProfile, reactVerificationProfile];

export function listProfiles(): readonly VerificationProfile[] {
  return [...profiles];
}

export function resolveProfile(id: string): VerificationProfile | undefined {
  return profiles.find(profile => profile.id === id);
}
