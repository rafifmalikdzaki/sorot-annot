import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { fits, problems } from "./layout.ts";
import { dragOver, expect, inventedRow, shot, startVerification } from "./verify-helpers.ts";

/** Comment threads, sample tags and own formulas, with two reviewers and an organizer on the same rows. */

const text = (i: number) => `Pelanggan CUST-${1000 + i} menanyakan jadwal ke Budi.`;

async function run() {
  const rows = [0, 1, 2].map((i) => ({ ...inventedRow(i, text(i), [[`CUST-${1000 + i}`, "CUSTOMER_ID"]]), domain: i === 0 ? "bank" : "toko" }));
  const { admin, invite, nav, stop } = await startVerification(rows, 1);
  let failed = true;
  try {
    // The organizer sets up one tag for reviewers and one from the dataset.
    await nav(admin, "Data");
    await admin.getByRole("button", { name: "Sample tags" }).click();
    await admin.getByRole("button", { name: "Add tag" }).click();
    await admin.getByLabel("Name", { exact: true }).fill("Kesulitan");
    for (const name of ["Mudah", "Sulit"]) {
      await admin.getByLabel("Write a new choice").fill(name);
      await admin.keyboard.press("Enter");
    }
    await admin.getByLabel("Must be filled in").check();
    await admin.getByRole("button", { name: "Save tag" }).click();
    await admin.getByText("Saved.", { exact: true }).waitFor();
    await shot(admin, "x-tags");
    await fits(admin, "x-tags");
    await admin.getByRole("button", { name: "Add tag" }).click();
    await admin.getByRole("button", { name: "From the dataset" }).click();
    await admin.getByLabel("Dataset column").selectOption("dataset:domain");
    await admin.getByRole("button", { name: "Save tag" }).click();
    await admin.getByText("Saved.", { exact: true }).waitFor();

    const ani = await invite("ani");
    const budi = await invite("budi");
    const sentence = (p: Page) => p.getByTestId("pii-sentence");
    const start = (p: Page) => p.getByRole("button", { name: /^Get my first/ }).click();
    await start(ani);
    const opened = (await sentence(ani).textContent())!;
    const code = /CUST-\d+/.exec(opened)![0];

    // A required tag holds back every way of submitting.
    await ani.getByRole("button", { name: "Sulit" }).waitFor();
    await ani.keyboard.press("y");
    await ani.getByText("Fill in the required tags first.").waitFor();

    // Comment on a mark; its number must not shift what is selected after it.
    await sentence(ani).locator("mark").click();
    await ani.getByRole("button", { name: "Discuss this part" }).click();
    await ani.getByLabel(/^About/).fill("Apakah kode ini PII?");
    await ani.keyboard.press("Control+Enter");
    await sentence(ani).locator('.sorot-note[data-n="1"]').waitFor();
    expect((await sentence(ani).textContent()) === opened, "Sending a comment changed or submitted the row");
    await dragOver(ani, "Budi");
    await ani.getByRole("textbox", { name: /Search labels/ }).fill("orang");
    await ani.getByRole("button", { name: "Add label ORANG" }).click();
    await ani.getByTestId("pii-preview").getByText("menanyakan jadwal ke [ORANG].").waitFor();
    await dragOver(ani, "jadwal");
    await ani.getByRole("button", { name: "Discuss this part" }).click();
    await ani.getByLabel(/^About/).fill("Jadwal bukan PII.");
    await ani.getByRole("button", { name: "Submit and next" }).click();
    await ani.getByText(/haven't sent it/).waitFor();
    await ani.getByRole("button", { name: "Rule proposal" }).click();
    await sentence(ani).locator('.sorot-note[data-n="2"]').waitFor();
    await ani.getByRole("button", { name: "Sulit" }).click();
    await shot(ani, "x-work");
    await fits(ani, "x-work");
    await ani.getByRole("group", { name: "Is the sentence correct?" }).getByRole("button", { name: "Yes" }).click();
    await ani.getByRole("button", { name: "Submit and next" }).click();
    await ani.waitForFunction((old) => document.querySelector('[data-testid="pii-sentence"]')?.textContent !== old, opened);

    // The second reviewer sees nothing until they have answered, then everything but the name.
    await start(budi);
    for (let i = 0; i < 3 && (await sentence(budi).textContent()) !== opened; i += 1) {
      await budi.getByRole("button", { name: "Next", exact: true }).click();
      await budi.waitForTimeout(300);
    }
    expect((await sentence(budi).textContent()) === opened, "Could not find the shared row");
    await budi.getByRole("button", { name: "Discuss this row" }).click();
    await budi.getByText("You'll see what others wrote after you submit this row.").waitFor();
    expect((await budi.locator(".sorot-note").count()) === 0, "A comment showed before answering");
    await budi.getByRole("button", { name: "Mudah" }).click();
    await budi.getByRole("button", { name: "All correct" }).click();
    await budi.waitForFunction((old) => document.querySelector('[data-testid="pii-sentence"]')?.textContent !== old, opened);
    await nav(budi, "Review");
    await budi.getByRole("button", { name: /^Discussion/ }).click();
    const thread = budi.locator(".sorot-thread", { hasText: "Apakah kode ini PII?" });
    await thread.getByText("Reviewer 1").waitFor();
    expect(!/\bani\b/.test((await budi.locator("main").textContent())!), "A reviewer saw another reviewer's name");
    await thread.getByLabel("Write a reply").fill("Ya, itu kode pelanggan.");
    await budi.keyboard.press("Enter");
    await thread.getByText("Ya, itu kode pelanggan.").waitFor();
    await shot(budi, "x-discussion");
    await fits(budi, "x-discussion");

    // The organizer turns a proposal into a rule, and only publishing changes the guideline.
    await nav(admin, "Review");
    await admin.getByRole("button", { name: /^Discussion/ }).click();
    const proposal = admin.locator(".sorot-thread", { hasText: "Jadwal bukan PII." });
    await proposal.getByText("ani", { exact: true }).waitFor();
    await proposal.getByRole("button", { name: "Make it a rule" }).click();
    await admin.getByLabel("Rule text").fill("Kata jadwal bukan PII.");
    await shot(admin, "x-rules");
    await fits(admin, "x-rules");
    await admin.getByRole("button", { name: "Publish new guideline" }).click();
    await admin.getByText(/^Published\./).waitFor();
    await budi.reload({ waitUntil: "networkidle" });
    await nav(budi, "Label");
    await budi.getByText("Kata jadwal bukan PII.").waitFor({ state: "attached" });

    // Tags filter rows and show with each answer.
    await nav(admin, "Data");
    await admin.getByLabel("Sample tags").last().selectOption({ label: "bank" });
    await admin.getByText(/^1 /).first().waitFor();
    await admin.getByRole("button", { name: "Clear filters" }).click();
    await admin.getByLabel("Sample tags").last().selectOption({ label: "Sulit" });
    await admin.locator(".sorot-table tbody tr").first().getByRole("button").click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await admin.locator(".sorot-row-answer", { hasText: "ani" }).getByText("Sulit").waitFor();
    await admin.locator(".sorot-row-panel").getByText("Apakah kode ini PII?").waitFor();
    await shot(admin, "x-row");
    await fits(admin, "x-row");

    // Own formulas: the design's example, a mistake, and saving.
    await nav(admin, "Results");
    await admin.getByRole("button", { name: "Own formula" }).click();
    await admin.getByText(/it shows invented rows/).waitFor();
    await admin.locator(".sorot-range-value", { hasText: "-0.14" }).waitFor();
    await admin.locator(".sorot-range-value", { hasText: /^0\.14/ }).waitFor();
    await admin.locator(".sorot-code").fill("KAPPA([A], [C])");
    await admin.getByText(/Unknown column "\[C\]"/).waitFor();
    expect(await admin.getByRole("button", { name: "Save", exact: true }).isDisabled(), "A broken formula could be saved");
    await admin.getByRole("button", { name: "Kappa for masks" }).click();
    await admin.getByRole("button", { name: "Save", exact: true }).click();
    await admin.getByRole("button", { name: "Remove Kappa for masks" }).waitFor();
    await admin.getByRole("button", { name: "LaTeX" }).click();
    await admin.locator(".sorot-range-value").first().waitFor();
    await admin.reload({ waitUntil: "networkidle" });
    await nav(admin, "Results");
    await admin.getByRole("button", { name: "Own formula" }).click();
    await admin.getByRole("button", { name: "Remove Kappa for masks" }).waitFor();
    await shot(admin, "x-studio");
    await fits(admin, "x-studio");

    await admin.getByRole("button", { name: "Agreement and download" }).click();
    const [download] = await Promise.all([admin.waitForEvent("download"), admin.getByRole("link", { name: "Download JSONL" }).click()]);
    const raw = readFileSync(await download.path(), "utf8");
    const lines = raw.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.filter((l) => l.tag_domain === "bank").length === 1, `Dataset tag missing from the export: ${JSON.stringify(lines[0])}`);
    expect(!/\bani\b|\bbudi\b/.test(raw), "Export contains a reviewer's name");
    expect(opened.includes(code) && problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log("Comments, tags and formulas E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
