import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { register } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";

/** Two reviewers and an admin check invented rows on a real server, through to the export. */

const PASSWORD = "kopi malang pagi enak banget 2026";
const ROWS = 21; // One more than the 20 pairs needed for an agreement score.
const CODE = "ZX81QPT";
const ODD_TEXT = `Halo 👋 {"id": "${CODE}"}, saya Sari.`;
const shots = process.env.SOROT_E2E_SHOTS;

function expect(ok: unknown, message: string): asserts ok {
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

function totp(secretHex: string): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", Buffer.from(secretHex, "hex")).update(buf).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The odd row's mark misses the last two characters of the code. */
function invented() {
  const rows = [{ text: ODD_TEXT, mark: CODE.slice(0, -2) }];
  for (let i = 1; i < ROWS; i += 1) {
    const mark = `CUST-${1000 + i}`;
    rows.push({ text: `Pelanggan ${mark} menanyakan jadwal.`, mark });
  }
  return rows.map(({ text, mark }, i) => {
    const start = [...text.slice(0, text.indexOf(mark))].length;
    return {
      record_id: `uji-${String(i).padStart(4, "0")}`,
      text,
      masked_text: text.replace(mark, "[CUSTOMER_ID]"),
      entities: [{ start, end: start + mark.length, label: "CUSTOMER_ID", text: mark, action: "mask" }],
      hard_negatives: []
    };
  });
}

async function seed(dataDir: string) {
  register(new URL("../apps/server/bin/ts-loader.mjs", import.meta.url));
  const { openSqliteDb } = await import("../apps/server/src/db/sqlite.ts");
  const { runMigrations } = await import("../apps/server/src/db/migrations.ts");
  const { importPii } = await import("../apps/server/src/verify/import.ts");
  const db = openSqliteDb(join(dataDir, "sorot.db"));
  await runMigrations(db);
  await importPii(db, [{ split: "test", rows: invented() }], {
    projectName: "Uji PII",
    dataset: "uji/invented",
    revision: "1",
    overlap: 1
  });
  await db.close();
}

/** Selects text with a real mouse drag. */
async function dragOver(page: Page, needle: string) {
  const box = await page.getByTestId("pii-sentence").evaluate((root, text) => {
    const points: Array<{ node: Text; i: number }> = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let all = "";
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (let i = 0; i < node.data.length; i += 1) points.push({ node, i });
      all += node.data;
    }
    const at = all.indexOf(text);
    const rect = (p: { node: Text; i: number }) => {
      const r = document.createRange();
      r.setStart(p.node, p.i);
      r.setEnd(p.node, p.i + 1);
      return r.getBoundingClientRect();
    };
    const a = rect(points[at]!);
    const b = rect(points[at + text.length - 1]!);
    return { x1: a.left + 1, y1: a.top + a.height / 2, x2: b.right - 1, y2: b.top + b.height / 2 };
  }, needle);
  await page.mouse.move(box.x1, box.y1);
  await page.mouse.down();
  await page.mouse.move(box.x2, box.y2, { steps: 8 });
  await page.mouse.up();
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
}

async function run() {
  const dataDir = mkdtempSync(join(tmpdir(), "sorot-e2e-verify-"));
  await seed(dataDir);
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const { DATABASE_URL: _unused, ...env } = process.env;
  const child = spawn(process.execPath, ["--experimental-strip-types", "apps/server/bin/sorot.mjs", "start"], {
    env: { ...env, SOROT_DATA: dataDir, HOST: "127.0.0.1", PORT: String(port), SOROT_URL: baseUrl },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let out = "";
  child.stdout.on("data", (c: Buffer) => (out += c));
  child.stderr.on("data", (c: Buffer) => (out += c));
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });

  try {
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
    const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("button", { name, exact: true }).click();

    const admin = await newPage();
    await admin.goto(setupUrl, { waitUntil: "networkidle" });
    await admin.getByLabel("Username").fill("labadmin");
    await admin.getByLabel("Password").fill(PASSWORD);
    await admin.getByRole("button", { name: "Confirm" }).click();
    await admin.getByRole("button", { name: "Enable authenticator (TOTP)" }).click();
    const secret = (await admin.getByTestId("totp-secret").textContent())!.trim();
    await admin.getByLabel("Authenticator code (TOTP)").fill(totp(secret));
    await admin.getByRole("button", { name: "Confirm" }).click();
    await admin.getByText("Signed in").waitFor();

    const invite = async (username: string) => {
      await nav(admin, "Settings");
      await admin.getByRole("button", { name: "Team & Invites" }).click();
      await admin.getByTestId("invite-role").selectOption("reviewer");
      await admin.getByRole("button", { name: "Create 7-day invite link" }).click();
      const url = (await admin.getByTestId("invite-url").textContent())!.trim();
      await nav(admin, "Home");
      const page = await newPage();
      await page.goto(url, { waitUntil: "networkidle" });
      await page.getByLabel("Display name").fill(username);
      await page.getByLabel("Username").fill(username);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Confirm" }).click();
      await page.getByText("Signed in").waitFor();
      return page;
    };
    const first = await invite("bima");
    const second = await invite("sari");

    const checkAll = async (page: Page, fixOddRow: boolean) => {
      await nav(page, "Label");
      for (let i = 0; i < ROWS; i += 1) {
        const sentence = page.getByTestId("pii-sentence");
        const text = (await sentence.textContent())!;
        if (fixOddRow && text === ODD_TEXT) {
          await dragOver(page, CODE);
          await page.getByTestId("pii-preview").getByText('{"id": "[CUSTOMER_ID]"}').waitFor();
          await page.getByTestId("save-state").getByText("Saved", { exact: true }).waitFor();
          await dragOver(page, "Sari");
          await page.getByRole("textbox", { name: /Search labels/ }).fill("nama panggilan");
          await page.getByRole("button", { name: "Add label NAMA_PANGGILAN" }).click();
          await page.getByTestId("pii-preview").getByText("saya [NAMA_PANGGILAN].").waitFor();
          await page.getByTestId("save-state").getByText("Saved", { exact: true }).waitFor();
          await shot(page, "work");
          // The draft must survive a reload.
          await page.reload({ waitUntil: "networkidle" });
          await nav(page, "Label");
          await page.getByTestId("pii-preview").getByText('{"id": "[CUSTOMER_ID]"}').waitFor();
          await page.getByRole("group", { name: "Is the sentence correct?" }).getByRole("button", { name: "Yes" }).click();
          await page.getByRole("button", { name: "Submit and next" }).click();
        } else {
          await page.keyboard.press("y");
        }
        await page.waitForFunction(
          (old) => document.querySelector('[data-testid="pii-sentence"]')?.textContent !== old,
          text
        );
      }
      await page.getByText("No rows are waiting for you right now.").waitFor();
    };
    await checkAll(first, true);
    await checkAll(second, false);

    // Reviewers who answered a row cannot settle it themselves.
    await nav(first, "Review");
    await first.getByText("No rows need your decision.").waitFor();

    await nav(admin, "Review");
    await admin.getByRole("button", { name: /R1/ }).waitFor();
    await shot(admin, "decision");
    const fixed = admin.getByRole("button", { name: new RegExp(`\\+ ${CODE}: CUSTOMER_ID`) });
    await fixed.click();
    await admin.getByTestId("pii-preview").getByText('{"id": "[CUSTOMER_ID]"}').waitFor();
    await admin.getByRole("button", { name: "Approve this result" }).click();
    await admin.getByText("No rows need your decision.").waitFor();

    await nav(admin, "Home");
    await admin.getByText("0 rows left").waitFor();
    await shot(admin, "home");
    await nav(admin, "Results");
    // 20 of 21 pairs marked identical spans.
    await admin.getByText("0.95").first().waitFor();
    await shot(admin, "results");
    const [download] = await Promise.all([
      admin.waitForEvent("download"),
      admin.getByRole("link", { name: "Download JSONL" }).click()
    ]);
    const lines = readFileSync(await download.path(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length === ROWS, `Expected ${ROWS} exported rows, got ${lines.length}`);
    const odd = lines.find((l) => l.text === ODD_TEXT);
    expect(odd?.masked_text === 'Halo 👋 {"id": "[CUSTOMER_ID]"}, saya [NAMA_PANGGILAN].', `Wrong masked text: ${odd?.masked_text}`);
    expect(!/bima|labadmin/.test(JSON.stringify(lines)), "Export contains a reviewer's name");

    await nav(admin, "Data");
    await admin.getByRole("cell", { name: /uji-/ }).first().waitFor();
    await shot(admin, "data");
    await first.setViewportSize({ width: 390, height: 800 });
    await nav(first, "Label").catch(() => undefined);
    await shot(first, "phone");
    console.log("PII verification E2E passed.");
  } catch (err) {
    for (const [i, ctx] of browser.contexts().entries()) {
      for (const page of ctx.pages()) await shot(page, `failed-${i}`);
    }
    throw err;
  } finally {
    await browser.close();
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
    rmSync(dataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
