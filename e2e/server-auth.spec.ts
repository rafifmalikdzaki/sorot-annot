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

/** Reads the key the way an authenticator app does. */
function base32(key: string): Buffer {
  const bits = [...key].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

function computeTotpCode(secretHex: string, step: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32(secretHex)).update(buf).digest();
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

  // Never let a database from the shell in: this test starts from an empty one.
  const { DATABASE_URL: _db, DATABASE_CA_CERT: _ca, SOROT_SECRET: _secret, SMTP_URL: _smtp, ...localEnv } = process.env;
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "apps/server/bin/sorot.mjs", "start"],
    {
      cwd: process.cwd(),
      env: {
        ...localEnv,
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
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`Server boot timed out. Output:\n${stdoutBuf}`));
    }, 15_000);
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
    await adminPage.getByLabel("Email").fill("labadmin@uji.test");
    await adminPage.getByLabel("Password", { exact: true }).fill("kopi malang pagi enak banget 2026");
    await adminPage.getByLabel("Repeat password").fill("kopi malang pagi enak banget 2026");
    await adminPage.getByRole("button", { name: "Confirm" }).click();

    await adminPage.getByRole("button", { name: "Enable authenticator (TOTP)" }).click();
    const secretHex = (await adminPage.getByTestId("totp-secret").textContent())!.trim();
    const code = computeTotpCode(secretHex, Math.floor(Date.now() / 30_000));
    await adminPage.getByLabel("Authenticator code (TOTP)").fill(code);
    await adminPage.getByRole("button", { name: "Confirm" }).click();
    await adminPage.getByRole("navigation").waitFor();

    // 2. Admin creates a project from the empty Projects page
    await adminPage.getByRole("button", { name: "New project" }).first().click();
    await adminPage.getByLabel("Load sample dataset (10 rows)").check();
    await adminPage.getByRole("button", { name: "Create project", exact: true }).last().click();
    await adminPage.getByRole("button", { name: "Skip for now" }).click();
    await adminPage.getByRole("button", { name: "Next" }).click();
    await adminPage.getByRole("button", { name: "Open the project" }).click();
    await adminPage.getByRole("heading", { name: "Data" }).waitFor();

    // 3. Admin creates a 7-day annotator invite link
    await adminPage.getByRole("button", { name: "Team" }).click();
    await adminPage.getByRole("button", { name: "Create 7-day invite link" }).click();
    const inviteUrl = (await adminPage.getByTestId("invite-url").textContent())!.trim();
    if (!inviteUrl.includes("/undang#token=")) {
      throw new Error(`Unexpected invite URL: ${inviteUrl}`);
    }

    // 4. Annotator accepts invite in a separate browser context and accesses Label workbench
    const annCtx = await browser.newContext({ locale: "en-US" });
    const annPage = await annCtx.newPage();
    await annPage.goto(inviteUrl, { waitUntil: "networkidle" });
    await annPage.getByLabel("Name").fill("Bima");
    await annPage.getByLabel("Email").fill("bima@uji.test");
    await annPage.getByLabel("Password", { exact: true }).fill("teh hangat pagi malang 2026");
    await annPage.getByLabel("Repeat password").fill("teh hangat pagi malang 2026");
    await annPage.getByRole("button", { name: "Confirm" }).click();
    await annPage.getByRole("navigation").waitFor();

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
