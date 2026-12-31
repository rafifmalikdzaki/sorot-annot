import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { register } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

/** Shared by browser tests that need a real server, seeded with an invented project. */

export const PASSWORD = "kopi malang pagi enak banget 2026";
const shots = process.env.SOROT_E2E_SHOTS;

export function expect(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer().listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

/** Reads the key the way an authenticator app does. */
function base32(key: string): Buffer {
  const bits = [...key].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

function totp(secretHex: string): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", base32(secretHex)).update(buf).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function seed(dataDir: string, texts?: string[]) {
  register(new URL("../apps/server/bin/ts-loader.mjs", import.meta.url));
  const { openSqliteDb } = await import("../apps/server/src/db/sqlite.ts");
  const { runMigrations } = await import("../apps/server/src/db/migrations.ts");
  const { seedProject } = await import("../apps/server/test/seed.ts");
  const db = openSqliteDb(join(dataDir, "sorot.db"));
  await runMigrations(db);
  await seedProject(db, "Uji", texts);
  await db.close();
}

export async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
}

export async function startServer(extraEnv: Record<string, string> = {}, texts?: string[]) {
  const dataDir = mkdtempSync(join(tmpdir(), "sorot-e2e-"));
  await seed(dataDir, texts);
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const { DATABASE_URL: _unused, SOROT_SECRET: _secret, DATABASE_CA_CERT: _ca, ...env } = process.env;
  const child = spawn(process.execPath, ["--experimental-strip-types", "apps/server/bin/sorot.mjs", "start"], {
  env: { ...env, SOROT_DATA: dataDir, HOST: "127.0.0.1", PORT: String(port), SOROT_URL: baseUrl, ...extraEnv },
  stdio: ["ignore", "pipe", "pipe"]
  });
  let out = "";
  child.stdout.on("data", (c: Buffer) => (out += c));
  child.stderr.on("data", (c: Buffer) => (out += c));
  const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"]
  });

  let setupUrl: string | undefined;
  for (let i = 0; i < 150 && !(setupUrl && out.includes("listening")); i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    setupUrl = /http:\S+\/setup-admin#token=\S+/.exec(out)?.[0];
  }
  expect(setupUrl, `Server did not start:\n${out}`);

  const newPage = async () => {
    const page = await (await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 860 } })).newPage();
    page.setDefaultTimeout(10_000);
    page.on("pageerror", (err) => console.error("page error:", err.message));
    return page;
  };
  // Overview carries a badge while someone waits for a new password, so its name can be longer.
  const nav = (page: Page, name: string) => page.getByRole("complementary").getByRole("button", { name: new RegExp(`^${name}`) }).click();

  const admin = await newPage();
  await admin.goto(setupUrl, { waitUntil: "networkidle" });
  await admin.getByLabel("Email").fill("labadmin@uji.test");
  await admin.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await admin.getByLabel("Repeat password").fill(PASSWORD);
  await admin.getByRole("button", { name: "Confirm" }).click();
  await admin.getByRole("button", { name: "Enable authenticator (TOTP)" }).click();
  const secret = (await admin.getByTestId("totp-secret").textContent())!.trim();
  await admin.getByLabel("Authenticator code (TOTP)").fill(totp(secret));
  await admin.getByRole("button", { name: "Confirm" }).click();
  await admin.getByRole("button", { name: /Uji/ }).click();
  await admin.getByRole("heading", { name: "Uji" }).waitFor();

  const invite = async (username: string, role = "reviewer") => {
    await nav(admin, "Team");
    await admin.getByTestId("invite-role").selectOption(role);
    await admin.getByRole("button", { name: "Create 7-day invite link" }).click();
    const url = (await admin.getByTestId("invite-url").textContent())!.trim();
    await nav(admin, "Overview");
    const page = await newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    await page.getByLabel("Name").fill(username);
    await page.getByLabel("Email").fill(`${username}@uji.test`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Repeat password").fill(PASSWORD);
    await page.getByRole("button", { name: "Confirm" }).click();
    await page.getByRole("complementary").waitFor();
    return page;
  };
  const stop = async (failed: boolean) => {
    if (failed) {
      for (const [i, ctx] of browser.contexts().entries()) for (const page of ctx.pages()) await shot(page, `failed-${i}`);
    }
    await browser.close();
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
    rmSync(dataDir, { recursive: true, force: true });
  };
  return { admin, browser, baseUrl, invite, nav, stop };
}
