export interface SandboxIframeConfig {
  sandbox: string;
  csp: string;
  timeoutMs: number;
  requiresApproval: boolean;
}

/**
 * Generates strict sandbox configuration for running Python/Pyodide formulas:
 * - sandbox="allow-scripts" strictly WITHOUT allow-same-origin
 * - connect-src allows ONLY the self-hosted Pyodide origin (blocks arbitrary network access)
 * - imported code must be approved by the user before execution
 * - worker killed after timeoutMs (default 5,000ms) and recreated on next run
 */
export function buildPyodideSandboxConfig(pyodideOrigin: string): SandboxIframeConfig {
  const safeOrigin = pyodideOrigin.replace(/\/$/, "");
  return {
    sandbox: "allow-scripts",
    csp: `default-src 'none'; script-src ${safeOrigin} 'unsafe-eval'; connect-src ${safeOrigin};`,
    timeoutMs: 5000,
    requiresApproval: true
  };
}

/**
 * Runs an isolated compute step with a hard timeout kill signal.
 * Used for both browser Worker termination and Node worker_threads isolation tests.
 */
export async function runWithTimeoutKill<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 5000
): Promise<{ ok: true; value: T } | { ok: false; reason: "timeout" | "error"; message: string }> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      work(ctrl.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          ctrl.abort();
          reject(new Error("execution_timeout"));
        }, timeoutMs);
      })
    ]);
    return { ok: true, value };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: msg === "execution_timeout" ? "timeout" : "error", message: msg };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
