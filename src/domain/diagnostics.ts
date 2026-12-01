/** Best-effort redaction; never intentionally put secrets into diagnostics. */
export function safeDiagnostic(value: string): string {
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/(https?:\/\/|postgres(?:ql)?:\/\/)([^\s/@:]+):([^\s/@]+)@/gi, "$1[REDACTED]@")
    .replace(/\b(authorization\s*:\s*bearer\s+|bearer\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/\b(password|passwd|token|secret|api[_-]?key|credential)(["']?\s*[:=]\s*["']?)([^\s,;"']+)/gi, "$1$2[REDACTED]");
}
