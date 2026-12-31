import type { Page } from "playwright";
import { fits, problems } from "./layout.ts";
import { createId } from "../packages/core/src/ids.ts";
import { expect, shot, startServer } from "./server-helpers.ts";

/** The dashboard, live results and Data page of a general project, on a real server. */

const texts = Array.from({ length: 120 }, (_, i) => `Kantin nomor ${i + 1} enak sekali.`);

async function run() {
  const { admin, baseUrl, invite, nav, stop } = await startServer({}, texts);
  let failed = true;
  try {
    const ani = await invite("ani", "annotator");
    const budi = await invite("budi", "annotator");
    const { id: projectId } = ((await (await admin.request.get(baseUrl + "/api/store/projects")).json()) as Array<{ id: string }>)[0]!;
    const items = (await (await admin.request.get(`${baseUrl}/api/store/projects/${projectId}/items`)).json()) as Array<{ id: string; content: { text: string } }>;
    const itemOf = (n: number) => items.find((it) => it.content.text === texts[n])!.id;
    /** One answer: the word "enak" highlighted. */
    const answer = async (page: Page, n: number, label: string, flags: string[] = []) => {
      const start = texts[n]!.indexOf("enak");
      const now = new Date().toISOString();
      const res = await page.request.post(`${baseUrl}/api/store/revisions`, {
        headers: { origin: baseUrl },
        data: {
          id: createId(), projectId, itemId: itemOf(n), actorId: "x", parentId: null, kind: "submit", labelSetVersion: 1, guidelineVersion: 1,
          seconds: 7, payload: [{ type: "span", id: createId(), start, end: start + 4, quote: "enak", label, origin: "human" }], flags,
          submittedAt: now, createdAt: now
        }
      });
      expect(res.ok(), `Answer refused: ${res.status()} ${await res.text()}`);
    };
    for (let n = 0; n < 6; n += 1) await answer(ani, n, "pos");
    for (let n = 0; n < 4; n += 1) await answer(budi, n, n === 3 ? "neg" : "pos");

    // The dashboard was already open: the answers arrive by themselves.
    const tile = (name: string) => admin.locator(".sorot-tile", { hasText: name }).locator("strong");
    await admin.locator(".sorot-tile", { hasText: "Answered" }).getByText("6", { exact: true }).waitFor({ timeout: 20_000 });
    expect((await tile("Rows in total").textContent()) === "120", "Wrong row total");
    expect((await tile("Done").textContent()) === "3", "Three rows have two equal answers");
    expect((await tile("Needs a decision").textContent()) === "1", "One row has different answers");
    await admin.getByText("Rows waiting for another person: 2").waitFor();
    await admin.getByRole("row", { name: /ani.*6.*7 s/ }).waitFor();
    await admin.getByRole("row", { name: /budi.*4.*7 s/ }).waitFor();
    await shot(admin, "g-home");
    await fits(admin, "g-home");

    // A new answer shows without reloading.
    await admin.getByRole("button", { name: "See all" }).click();
    await admin.getByRole("heading", { name: "Latest results" }).waitFor();
    await answer(budi, 10, "neg", ["unsure"]);
    await admin.locator(".sorot-feed").getByText("Unsure or skipped").waitFor({ timeout: 20_000 });
    await admin.getByRole("button", { name: "Unsure or skipped", exact: true }).click();
    expect((await admin.locator(".sorot-feed li").count()) === 1, "The filter should leave one answer");
    await admin.locator(".sorot-feed button").first().click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await shot(admin, "g-feed");
    await fits(admin, "g-feed");
    await admin.getByRole("button", { name: "Review this row" }).click();
    await admin.getByRole("button", { name: "Approve", exact: true }).click();
    await admin.getByRole("button", { name: "Latest results" }).click();
    await admin.locator(".sorot-feed").getByText("Approved").first().waitFor();

    await nav(admin, "Data");
    await admin.getByText("Rows: 120").waitFor();
    await admin.getByRole("button", { name: "Open row 1", exact: true }).click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await admin.locator(".sorot-row-panel").getByText("budi").first().waitFor();
    await shot(admin, "g-data");
    await admin.getByRole("button", { name: "Close" }).click();
    await admin.getByRole("button", { name: "3", exact: true }).click();
    await admin.getByRole("button", { name: "Open row 101", exact: true }).waitFor();
    await admin.getByLabel("Status").selectOption("done");
    await admin.getByText("Rows: 4").waitFor();
    await admin.getByRole("button", { name: "Clear filters" }).click();
    await admin.getByRole("button", { name: /^Negatif: / }).click();
    await admin.getByText("Rows: 2").waitFor();
    await admin.getByLabel("Asal", { exact: true }).fill("Survei");
    await admin.getByRole("button", { name: "Tag these rows (2)" }).click();
    await admin.getByRole("button", { name: "Open row 4", exact: true }).click();
    await admin.getByRole("paragraph").filter({ hasText: "Asal: Survei" }).waitFor();
    await fits(admin, "g-data");
    await admin.getByRole("button", { name: "Add data" }).click();
    await fits(admin, "g-add");

    // An annotator still gets their own simple start page, and nobody else's answers.
    await nav(ani, "Overview");
    expect((await ani.locator(".sorot-tile").count()) === 0, "Annotators should not see the team dashboard");
    // A reviewer in a blind project never sees names.
    const rini = await invite("rini", "reviewer");
    await nav(rini, "Review");
    await rini.getByRole("button", { name: "Latest results" }).click();
    await rini.locator(".sorot-feed").getByText(/^Person \d$/).first().waitFor();
    expect(!/\bani\b|\bbudi\b/.test((await rini.locator("main").textContent())!), "A reviewer in a blind project saw a name");
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log("Overview E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
