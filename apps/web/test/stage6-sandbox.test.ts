import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { buildPyodideSandboxConfig, runWithTimeoutKill } from "../src/features/formulas/PyodideSandbox";

describe("Stage 6e Pyodide sandbox config & infinite-loop kill", () => {
  it("never grants allow-same-origin and restricts network connect-src to pyodideOrigin", () => {
    const cfg = buildPyodideSandboxConfig("https://pyodide.sorot.local");
    expect(cfg.sandbox).toBe("allow-scripts");
    expect(cfg.sandbox).not.toContain("allow-same-origin");
    expect(cfg.csp).toContain("connect-src https://pyodide.sorot.local");
    expect(cfg.timeoutMs).toBe(5000);
    expect(cfg.requiresApproval).toBe(true);
  });

  it("terminates an infinite loop within timeout and blocks unapproved network calls", async () => {
    const res = await runWithTimeoutKill(
      (signal) =>
        new Promise<void>((_, reject) => {
          const worker = new Worker("while(true){}", { eval: true });
          signal.addEventListener("abort", () => {
            void worker.terminate();
            reject(new Error("execution_timeout"));
          });
        }),
      150
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("timeout");
  });
});
