import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { fits, problems } from "./layout.ts";
import { dragOver, expect, inventedRow, shot, startVerification } from "./verify-helpers.ts";

/** Two reviewers and an admin check invented rows on a real server, through to the export. */

const ROWS = 21; // One more than the 20 pairs needed for an agreement score.
const CODE = "ZX81QPT";
const ODD_TEXT = `Halo 👋 {"id": "${CODE}"}, saya Sari.`;

/** The odd row's mark misses the last two characters of the code. */
function invented() {
  const rows = [inventedRow(0, ODD_TEXT, [[CODE.slice(0, -2), "CUSTOMER_ID"]])];
  for (let i = 1; i < ROWS; i += 1) {
    const mark = `CUST-${1000 + i}`;
    rows.push(inventedRow(i, `Pelanggan ${mark} menanyakan jadwal.`, [[mark, "CUSTOMER_ID"]]));
  }
  return rows;
}

async function run() {
  const { admin, invite, nav, stop } = await startVerification(invented(), 1);
  let failed = true;
  try {
    const first = await invite("bima");
    const second = await invite("sari");

    const checkAll = async (page: Page, fixOddRow: boolean) => {
      await page.getByRole("button", { name: "Get my first 20 rows" }).click();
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
        // 21 rows: a full batch of 20, then one more on request.
        if (i === 18) await page.getByText("19 of 20 checked in this batch").waitFor();
        if (i === 19 || i === 20) {
          await page.getByText("Batch finished. Thank you!").waitFor();
          await page.getByRole("button", { name: "Get 20 more rows" }).click();
        }
      }
      await page.getByText("No rows are waiting for you right now.").waitFor();
    };
    await checkAll(first, true);
    await checkAll(second, false);

    // Reviewers who answered a row cannot settle it themselves.
    await nav(first, "Review");
    await first.getByText("No rows need your decision.").waitFor();

    await nav(admin, "Review");
    // Results show as they come in; opening one shows both people's answers.
    await admin.getByText(ODD_TEXT.slice(0, 8)).first().waitFor();
    await admin.getByRole("button", { name: "Changed or questioned" }).click();
    await admin.locator(".sorot-feed button").first().click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await admin.getByText(`+ ${CODE}: CUSTOMER_ID (Mask)`).waitFor();
    await shot(admin, "feed");
    await admin.getByRole("button", { name: "Disagreement map" }).click();
    await admin.getByRole("heading", { name: "1 of 21 shared rows differ" }).waitFor();
    await shot(admin, "map");
    await admin.getByRole("button", { name: "See the ink" }).click();
    await admin.getByText("Marked by only some").waitFor();
    await admin.locator('.sorot-ink[data-kind="some"]').first().waitFor();
    await admin.getByRole("button", { name: /Version 1/ }).click();
    await shot(admin, "ink");
    await fits(admin, "ink");
    await admin.getByRole("button", { name: /Needs a decision/ }).click();
    await admin.getByRole("button", { name: /R1/ }).waitFor();
    await shot(admin, "decision");
    const fixed = admin.getByRole("button", { name: new RegExp(`\\+ ${CODE}: CUSTOMER_ID`) });
    await fixed.click();
    await admin.getByTestId("pii-preview").getByText('{"id": "[CUSTOMER_ID]"}').waitFor();
    await admin.getByRole("button", { name: "Approve this result" }).click();
    await admin.getByText("No rows need your decision.").waitFor();

    await nav(admin, "Overview");
    await admin.getByRole("button", { name: "21 Done" }).waitFor();
    await admin.getByRole("heading", { name: "Rows checked per day" }).waitFor();
    await shot(admin, "home");
    await nav(admin, "Results");
    // 20 of 21 pairs marked identical spans.
    await admin.getByText("0.95").first().waitFor();
    await shot(admin, "results");
    await admin.getByRole("button", { name: "Calculator" }).click();
    await admin.getByRole("columnheader", { name: "CUSTOMER_ID" }).waitFor();
    await shot(admin, "calculator-project");
    await admin.getByRole("button", { name: "Example: balanced" }).click();
    // Same numbers as the design: 88% and 0.81.
    await admin.getByText("88%").waitFor();
    await admin.getByText("0.81").first().waitFor();
    await shot(admin, "calculator");
    await fits(admin, "calculator");
    await admin.getByRole("button", { name: "Which metric?" }).click();
    await admin.getByRole("button", { name: "Category", exact: true }).click();
    await admin.locator(".sorot-answer .sorot-brand-mark", { hasText: "Cohen's kappa" }).waitFor();
    await shot(admin, "picker");
    await fits(admin, "picker");
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    await admin.getByRole("button", { name: "Agreement and download" }).click();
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
    await admin.getByRole("button", { name: "Open row 1", exact: true }).click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await admin.getByText("bima", { exact: true }).waitFor();
    await shot(admin, "data");
    console.log("PII verification E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
