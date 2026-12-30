import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("port bind failed")));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

function computeTotpCode(secretHex: string, step: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", Buffer.from(secretHex, "hex")).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(bin % 1_000_000).padStart(6, "0");
}

async function run() {
  const tmp = mkdtempSync(join(tmpdir(), "sorot-e2e-cli-"));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "apps/server/bin/sorot.mjs", "start"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SOROT_DATA: tmp,
        HOST: "127.0.0.1",
        PORT: String(port),
        SOROT_URL: baseUrl
      },
      stdio: ["ignore", "pipe", "pipe"]
    }
  );

  let stdoutBuf = "";
  let setupUrl = "";
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server boot timed out. Output:\n${stdoutBuf}`)), 15_000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const m = /(http:\/\/127\.0\.0\.1:\d+\/setup-admin#token=\S+)/.exec(stdoutBuf);
      if (m && m[1]) setupUrl = m[1];
      if (setupUrl && stdoutBuf.includes("Sorot server listening at")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}). Output:\n${stdoutBuf}`));
    });
  });

  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });

  try {
    // 1. Admin redeems real CLI-printed setup link in Chromium, enables TOTP, and verifies AAL2
    const adminCtx = await browser.newContext({ locale: "en-US" });
    const adminPage = await adminCtx.newPage();
    await adminPage.goto(setupUrl, { waitUntil: "networkidle" });
    await adminPage.getByLabel("Username").fill("labadmin");
    await adminPage.getByLabel("Password").fill("kopi malang pagi enak banget 2026");
    await adminPage.getByRole("button", { name: "Confirm" }).click();

    await adminPage.getByRole("button", { name: "Enable authenticator (TOTP)" }).click();
    const secretHex = (await adminPage.getByTestId("totp-secret").textContent())!.trim();
    const code = computeTotpCode(secretHex, Math.floor(Date.now() / 30_000));
    await adminPage.getByLabel("Authenticator code (TOTP)").fill(code);
    await adminPage.getByRole("button", { name: "Confirm" }).click();
    await adminPage.getByText("Signed in").waitFor();

    // 2. Admin creates a project (wizard opens automatically when no projects exist)
    await adminPage.getByRole("button", { name: "Home" }).click();
    await adminPage.getByRole("button", { name: "Next" }).click();
    await adminPage.getByRole("button", { name: "Next" }).click();
    await adminPage.getByRole("button", { name: "Create project", exact: true }).last().click();
    await adminPage.getByRole("heading", { name: "Data" }).waitFor();

    // 3. Admin creates a 7-day annotator invite link
    await adminPage.getByRole("button", { name: "Settings" }).click();
    await adminPage.getByRole("button", { name: "Team & Invites" }).click();
    await adminPage.getByRole("button", { name: "Create 7-day invite link" }).click();
    const inviteUrl = (await adminPage.getByTestId("invite-url").textContent())!.trim();
    if (!inviteUrl.includes("/undang#token=")) {
      throw new Error(`Unexpected invite URL: ${inviteUrl}`);
    }

    // 4. Annotator accepts invite in a separate browser context and accesses Label workbench
    const annCtx = await browser.newContext({ locale: "en-US" });
    const annPage = await annCtx.newPage();
    await annPage.goto(inviteUrl, { waitUntil: "networkidle" });
    await annPage.getByLabel("Display name").fill("Bima");
    await annPage.getByLabel("Username").fill("bima_ann");
    await annPage.getByLabel("Password").fill("teh hangat pagi malang 2026");
    await annPage.getByRole("button", { name: "Confirm" }).click();
    await annPage.getByText("Signed in").waitFor();

    await annPage.getByRole("button", { name: "Label" }).click();
    await annPage.getByRole("button", { name: /Submit/i }).first().waitFor();

    await adminCtx.close();
    await annCtx.close();
    console.log("Live CLI sorot start + Admin TOTP + Invite + RBAC Playwright E2E passed.");
  } finally {
    await browser.close();
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
    rmSync(tmp, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
