import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright";

/** The labelling screen saves real drafts, and undo or drafts never count as answers. */

const DIST = join(process.cwd(), "apps/web/dist");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

interface Revision {
  itemId: string;
  kind: string;
  submittedAt: string | null;
  payload: Array<{ type: string }>;
}

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

async function run() {
  const server = createServer((req, res) => {
    let file = join(DIST, (req.url ?? "/").split("?")[0]!);
    if (!extname(file) || !existsSync(file)) file = join(DIST, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });
  try {
    const page = await browser.newPage({ locale: "en-US" });
    page.setDefaultTimeout(8000);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const revisions = async () => {
      const [download] = await Promise.all([page.waitForEvent("download"), button("Download .sorot.json").click()]);
      return (JSON.parse(readFileSync(await download.path(), "utf8")) as { revisions: Revision[] }).revisions;
    };
    await page.goto(url, { waitUntil: "networkidle" });
    await button("EN").click();
    await button("Next").click();
    await button("Next").click();
    await button("Create project").last().click();
    await button("Label").click();

    const words = page.locator("main .sorot-card button").filter({ hasText: /^\S+$/ });
    const spans = page.getByRole("button", { name: "Delete" });
    const mark = async (nth: number) => {
      await words.nth(nth).click();
      await words.nth(nth).click();
    };
    await mark(2);
    await page.getByText("Not saved yet").waitFor();
    await page.getByText(/· Saved/).waitFor();
    let revs = await revisions();
    expect(revs.length === 1 && revs[0]!.kind === "draft", `Expected one draft, got ${JSON.stringify(revs.map((r) => r.kind))}`);

    await page.reload({ waitUntil: "networkidle" });
    await button("Label").click();
    await spans.first().waitFor();

    await mark(3);
    await button("Undo (Ctrl+Z)").click();
    await page.getByText(/· Saved/).waitFor();
    revs = await revisions();
    expect(revs.every((r) => r.submittedAt === null), "Undo or draft was stored as submitted");

    await button("Submit and next").click();
    await spans.first().waitFor({ state: "detached" }); // Nothing carries over to the next item.
    await button("Previous").click();
    await spans.first().waitFor();
    await button("Submit and next").click();
    await spans.first().waitFor({ state: "detached" });
    await button("Previous").click();
    revs = await revisions();
    const sent = revs.filter((r) => r.kind === "submit");
    expect(sent.length === 2, `Expected two submissions, got ${sent.length}`);
    expect(sent[1]!.payload.length === 1 && sent[1]!.payload[0]!.type === "span", `Unexpected answer: ${JSON.stringify(sent[1]!.payload)}`);
    console.log("Labelling workbench E2E passed.");
  } catch (err) {
    const page = browser.contexts()[0]?.pages()[0];
    if (process.env.SOROT_E2E_SHOTS) await page?.screenshot({ path: join(process.env.SOROT_E2E_SHOTS, "workbench-failed.png") });
    throw err;
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
