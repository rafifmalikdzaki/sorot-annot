import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium, type Page } from "playwright";
import { createId } from "../packages/core/src/ids.ts";
import { fits, problems } from "./layout.ts";
import { expect, shot, startServer } from "./server-helpers.ts";

/** Comments, sample tags and own formulas: first in the browser-only demo, then with several people on a server. */

const DIST = join(process.cwd(), "dist-pages");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();
const go = (page: Page, name: string) => page.getByRole("complementary").getByRole("button", { name: new RegExp(`^${name}`) }).click();

async function addTag(page: Page, name: string, choices: string[], required: boolean) {
  await go(page, "Setup");
  await press(page, "Sample tags");
  await press(page, "Add tag");
  await page.getByLabel("Name", { exact: true }).fill(name);
  for (const c of choices) {
    await page.getByLabel("Write a new choice").fill(c);
    await press(page, "Add");
  }
  if (required) await page.getByRole("checkbox", { name: /Must be filled in/ }).check();
  await press(page, "Save tag");
  await page.getByText("Saved.").waitFor();
}

const words = (page: Page) => page.locator("main .sorot-card button").filter({ hasText: /^\S+$/ });

async function withoutServer() {
  const server = createServer((req, res) => {
    let file = join(DIST, (req.url ?? "/").split("?")[0]!);
    if (!extname(file)) file = join(file, "index.html");
    const found = existsSync(file);
    res.writeHead(found ? 200 : 404, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(found ? readFileSync(file) : "");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/app/`;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(url, { waitUntil: "networkidle" });
    await press(page, "EN");
    await page.getByRole("heading", { name: "New project" }).waitFor();
    await page.getByRole("button", { name: "Create project", exact: true }).last().click();
    await go(page, "Label");
    await addTag(page, "Difficulty", ["Easy", "Hard"], true);
    await shot(page, "x-tags");
    await fits(page, "x-tags");

    await go(page, "Label");
    await words(page).nth(2).waitFor();
    // Dragging from one word to another marks the whole stretch.
    const [a, b] = [await words(page).nth(0).boundingBox(), await words(page).nth(2).boundingBox()];
    await page.mouse.move(a!.x + 5, a!.y + 5);
    await page.mouse.down();
    await page.mouse.move(b!.x + 5, b!.y + 5, { steps: 4 });
    await page.mouse.up();
    const chip = page.getByRole("button", { name: /^\S+: \S+ \S+ \S+$/ });
    await chip.click();
    await page.getByPlaceholder("What are you unsure about").fill("Names of buildings stay together");
    await press(page, "Submit and next");
    await page.getByText("You wrote a message but haven't sent it").waitFor();
    await press(page, "Rule proposal");
    await page.locator(".sorot-thread .sorot-quote").waitFor();
    await press(page, "Submit and next");
    await page.getByRole("alert").filter({ hasText: /tag/i }).waitFor();
    await press(page, "Hard");
    await shot(page, "x-work");
    await fits(page, "x-work");
    await page.setViewportSize({ width: 390, height: 860 });
    expect((await page.locator("main .sorot-two-columns > *").first().boundingBox())!.width > 300, "On a phone the text must get the full width");
    await page.setViewportSize({ width: 1280, height: 860 });
    await press(page, "Submit and next");
    await page.getByText(/\b2 \D*10/).first().waitFor();

    await go(page, "Review");
    await press(page, "Discussion");
    await press(page, "Make it a rule");
    await page.getByLabel("Rule text").fill("Keep building names together.");
    await shot(page, "x-discuss");
    await fits(page, "x-discuss");
    await press(page, "Publish new guideline");
    await page.getByText("Published.").waitFor();
    await press(page, "Mark as done");

    await go(page, "Results");
    await press(page, "Own formula");
    await page.locator(".sorot-range-row").first().waitFor();
    await page.locator(".sorot-code").fill("AVG([nothing])");
    await page.getByText("This formula doesn't work yet:").waitFor();
    await page.locator(".sorot-code").fill("KAPPA([A], [B])");
    await page.getByLabel("Name of this measure").fill("My kappa");
    await press(page, "Save");
    await press(page, "My kappa");
    await shot(page, "x-studio");
    await fits(page, "x-studio");

    // Everything is still there after closing the page.
    await page.reload({ waitUntil: "networkidle" });
    await go(page, "Results");
    await press(page, "Own formula");
    await page.getByRole("button", { name: "My kappa", exact: true }).waitFor();
    await go(page, "Label");
    await page.getByText("Keep building names together.").waitFor();
    await page.getByRole("button", { name: "Hard", exact: true, pressed: true }).waitFor();
    await go(page, "Review");
    await press(page, "Discussion");
    await press(page, "Done");
    await page.getByText("In the guideline").waitFor();
    await go(page, "Data");
    await page.getByLabel("Sample tags").selectOption("Difficulty|Hard");
    await page.getByText("Rows: 1", { exact: true }).waitFor();
    // A teammate's file: 24 rows two people answered, with a tag this project doesn't have. 6 rows differ, all in round 1,
    // and only after an equal first highlight.
    await go(page, "Label");
    const [download] = await Promise.all([page.waitForEvent("download"), press(page, "Download .sorot.json")]);
    const file = JSON.parse(readFileSync(await download.path(), "utf8"));
    const template = file.items[0];
    const labelId = file.labelSetVersions.at(-1).labels[0].id;
    file.labelSetVersions.at(-1).sampleFields.push({ ...file.labelSetVersions.at(-1).sampleFields[0], id: "round", name: "Round", kind: "text", options: [], filledBy: "annotator" });
    const now = new Date().toISOString();
    file.items = Array.from({ length: 24 }, (_, i) => ({ ...template, id: createId(), externalId: `t${i}`, hash: `t${i}`, content: { text: "satu dua tiga" }, datasetTags: {} }));
    const mark = (start: number, end: number, quote: string) => ({ type: "span", id: createId(), start, end, quote, label: labelId, origin: "human" });
    file.revisions = file.items.flatMap((item: { id: string }, i: number) =>
      ["p1", "p2"].map((actorId) => ({
        id: createId(), projectId: template.projectId, itemId: item.id, actorId, parentId: null, kind: "submit", labelSetVersion: 1, guidelineVersion: 1, seconds: 10, flags: [], skipReason: null,
        payload: [mark(0, 4, "satu"), ...(i < 6 && actorId === "p2" ? [mark(5, 8, "dua")] : []), { type: "sample_tags", values: { round: i < 12 ? "one" : "two" } }],
        submittedAt: now, createdAt: now
      }))
    );
    file.threads = [];
    file.decisions = [];
    file.sampleFieldRevisions = [];
    await go(page, "Data");
    await press(page, "Add data");
    await page.locator('input[type="file"][accept=".json"]').setInputFiles({ name: "teman.sorot.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await page.getByText(/48/).first().waitFor();
    await go(page, "Results");
    await press(page, "Own formula");
    await page.getByText("Rows two people have answered: 24").waitFor();
    await press(page, "Share of rows that differ");
    const values = page.locator(".sorot-range-value");
    await press(page, "All");
    await values.filter({ hasText: "0.25" }).waitFor();
    await press(page, "Round");
    await values.filter({ hasText: "0.50" }).waitFor();
    expect((await values.allTextContents()).join() === "0.50,0.00", `Wrong split: ${(await values.allTextContents()).join()}`);
    expect(errors.length === 0, `Page errors: ${errors.join("; ")}`);
  } catch (err) {
    await shot(page, "x-failed");
    throw err;
  } finally {
    await browser.close();
    server.close();
  }
}

async function withServer() {
  const { admin, invite, nav, stop } = await startServer({}, ["Kantin baru enak sekali.", "Wifi lambat."]);
  let failed = true;
  try {
    await addTag(admin, "Topik", ["Makanan"], true);
    const ani = await invite("ani", "annotator");
    const budi = await invite("budi", "annotator");
    const mark = async (page: Page) => {
      await words(page).nth(2).click();
      await words(page).nth(2).click();
      await press(page, "Makanan");
    };
    await nav(ani, "Label");
    await press(ani, "Discuss this row");
    await ani.getByPlaceholder("What are you unsure about").fill("Enak itu positif?");
    await press(ani, "Question");
    await ani.getByText("Enak itu positif?").waitFor();
    await ani.reload({ waitUntil: "networkidle" });
    await nav(ani, "Label");
    await ani.getByText("Enak itu positif?").waitFor(); // Her own message stays readable before she answers.
    await mark(ani);
    await press(ani, "Submit and next");
    await ani.getByText("Wifi", { exact: true }).waitFor();

    await nav(budi, "Label");
    await budi.getByRole("button", { name: "Discuss this row" }).waitFor();
    expect(!(await budi.locator("main").textContent())!.includes("Enak itu positif?"), "Budi read a message before answering");
    await mark(budi);
    await press(budi, "Submit and next");
    await budi.getByText("Wifi", { exact: true }).waitFor();
    await press(budi, "Previous");
    await budi.getByText("Enak itu positif?").waitFor();
    expect(!/\bani\b/.test((await budi.locator("main").textContent())!), "A labeller in a blind project saw a name");
    expect((await budi.getByRole("button", { name: "Make it a rule" }).count()) === 0, "Only organizers may pick rules");
    await budi.getByLabel("Write a reply").fill("Ya, positif.");
    await press(budi, "Reply");
    await budi.getByText("Ya, positif.").waitFor();

    await ani.reload({ waitUntil: "networkidle" });
    await nav(ani, "Overview");
    await ani.getByRole("heading", { name: "Your discussions" }).waitFor();
    await ani.getByText("Ya, positif.").waitFor();
    await shot(ani, "x-home");
    await fits(ani, "x-home");
    await nav(admin, "Review");
    await press(admin, "Discussion");
    await admin.getByText("Ya, positif.").waitFor({ timeout: 20_000 });
    failed = false;
  } finally {
    await stop(failed);
  }
}

// Both parts always finish, so a failure in one never leaves the other's server running.
Promise.allSettled([withoutServer(), withServer()])
  .then((parts) => {
    for (const p of parts) if (p.status === "rejected") throw p.reason;
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log("Comments, tags and formulas E2E passed.");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
