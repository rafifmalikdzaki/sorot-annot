import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { WIDTHS, fits, problems } from "./layout.ts";
import { PASSWORD, dragOver, expect, inventedRow, shot, startVerification } from "./verify-helpers.ts";

/** Every verification control, and every screen at phone, tablet and desktop widths. */

const TYPO = "Pesanan ZX-77 blm tiba, kata Sari.";
const FIXED = "Pesanan ZX-77 belum tiba, kata Sari.";
const JSON_TEXT = `{"order":{"invoice_number":"INVKRM20230704512345678901234567890","email":"sari.contoh+uji@pos.example"},"pesan":"Mohon periksa"}`;

async function run() {
  const rows = [
    inventedRow(1, TYPO, [["ZX-77", "ORDER_ID"], ["Sari", "PERSON"]]),
    inventedRow(2, JSON_TEXT, [["INVKRM20230704512345678901234567890", "INVOICE_NUMBER"], ["sari.contoh+uji@pos.example", "EMAIL"]]),
    inventedRow(3, "Layanan 1500-123 dihubungi Budi.", [["1500-123", "PHONE_NUMBER"], ["Budi", "PERSON"]])
  ];
  rows[2]!.hard_negatives = [{ start: 0, end: 7, kind: "hotline", value: "Layanan" }];
  const { admin, browser, baseUrl, invite, nav, stop } = await startVerification(rows, 0);
  let failed = true;
  try {
    // Signed out, every address shows the introduction and the sign-in form, and nothing else.
    const visitor = await (await browser.newContext({ locale: "en-US" })).newPage();
    for (const path of ["/", "/settings", "/masuk"]) {
      await visitor.goto(baseUrl + path, { waitUntil: "networkidle" });
      await visitor.getByRole("heading", { name: "Label data together" }).waitFor();
      expect((await visitor.getByRole("navigation").count()) === 0, `${path} shows the app without signing in`);
    }
    await fits(visitor, "welcome");
    await visitor.getByLabel("Email").fill("nobody@uji.test");
    await visitor.getByLabel("Password").fill("salah sekali ini 123");
    await visitor.keyboard.press("Enter");
    await visitor.getByText("Email or password is wrong.").waitFor();

    // Each role starts on its own page.
    const dzaki = await invite("Dzaki", "organizer");
    await dzaki.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    await dzaki.getByRole("button", { name: /Uji PII/ }).click();
    await dzaki.getByRole("heading", { name: "Progress" }).waitFor();
    await dzaki.goBack();
    await dzaki.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    await fits(dzaki, "projects");
    await dzaki.goForward();
    await dzaki.getByRole("heading", { name: "Progress" }).waitFor();
    await dzaki.reload();
    await dzaki.getByRole("heading", { name: "Progress" }).waitFor();
    await dzaki.getByRole("button", { name: "My account" }).click();
    await dzaki.getByRole("heading", { name: "Dzaki", exact: true }).waitFor();
    await fits(dzaki, "organizer-account");
    await dzaki.getByRole("button", { name: "Sign out", exact: true }).click();
    await dzaki.getByLabel("Email").fill("dzaki@uji.test");
    await dzaki.getByLabel("Password").fill(PASSWORD);
    await dzaki.getByRole("button", { name: "Sign in" }).click();
    await dzaki.getByRole("heading", { name: "Projects", exact: true }).waitFor();

    const bima = await invite("bima");
    await bima.getByText("Ready for your first batch?").waitFor();
    await fits(bima, "batch-start");
    await bima.getByRole("button", { name: "My account" }).click();
    const sentence = (page: Page) => page.getByTestId("pii-sentence");
    const preview = (page: Page) => page.getByTestId("pii-preview");
    const saved = (page: Page) => page.getByTestId("save-state").getByText("Saved", { exact: true }).waitFor();
    const answer = (page: Page, question: string, value: "Yes" | "No") =>
      page.getByRole("group", { name: question }).getByRole("button", { name: value }).click();

    await fits(bima, "account");
    await nav(bima, "Overview");
    await bima.getByText("How it works").waitFor();
    await fits(bima, "home");
    await nav(bima, "Label");
    await bima.getByRole("button", { name: "Get my first 20 rows" }).click();

    // On a phone the submit button sits below the sentence; the next sentence must still open in view.
    const inView = async (page: Page) => {
      const y = await sentence(page).evaluate((el) => el.getBoundingClientRect().top);
      return y >= 0 && y < 700;
    };

    // Each row exercises different controls, in whatever order the queue gives them.
    for (let i = 0; i < 3; i += 1) {
      const text = (await sentence(bima).textContent())!;
      await bima.setViewportSize({ width: 390, height: 800 });
      expect(await inView(bima), `Row ${i + 1} opened with its sentence out of view`);
      if (text === TYPO) {
        // Refused until the complaint is explained.
        await answer(bima, "Were the original marks correct?", "Yes");
        await answer(bima, "Is the sentence correct?", "No");
        await bima.getByRole("button", { name: "Submit and next" }).click();
        await bima.getByText(/Say what is wrong first/).waitFor();
        expect((await bima.getByRole("button", { name: /All correct/ }).count()) === 0, "All correct is offered after a complaint");
        await bima.keyboard.press("Escape");
        await bima.locator("h1").click();
        await bima.keyboard.press("y");
        expect((await sentence(bima).textContent()) === TYPO, "The Y key discarded a complaint");
        await bima.getByLabel("Proposed correct sentence").fill(FIXED);
        await bima.getByText(/Say what is wrong first/).waitFor({ state: "detached" });
        await saved(bima);
        await fits(bima, "sentence-fix");
        await bima.keyboard.press("Control+Enter");
      } else if (text === JSON_TEXT) {
        const marks = bima.getByRole("group", { name: "Marks in this sentence" });
        await marks.getByRole("button", { name: /INVOICE_NUMBER/ }).click();
        await fits(bima, "editor-long-text");
        await bima.getByRole("button", { name: "End: one character left" }).click();
        await preview(bima).getByText("[INVOICE_NUMBER]0").waitFor();
        await bima.getByRole("button", { name: "End: one character right" }).click();
        await marks.getByRole("button", { name: /EMAIL/ }).click();
        await bima.getByRole("button", { name: "Remove mark" }).click();
        await preview(bima).getByText("sari.contoh+uji@pos.example").waitFor();
        await bima.getByRole("button", { name: "Restore original marks" }).click();
        await preview(bima).getByText("[EMAIL]").waitFor();
        await bima.getByRole("button", { name: /All correct/ }).click();
      } else {
        await bima.getByText("Layanan (hotline)").waitFor();
        await sentence(bima).locator("mark", { hasText: "1500-123" }).click();
        await bima.getByRole("button", { name: "Keep visible" }).click();
        await preview(bima).getByText("Layanan 1500-123 dihubungi [PERSON].").waitFor();
        // Letting go past the end of the sentence, outside its card, still marks the text.
        await dragOver(bima, "dihubungi", (end) => ({ x: end.x, y: end.y + 160 }));
        await bima.getByRole("button", { name: "Close" }).waitFor();
        await bima.getByRole("button", { name: "Restore original marks" }).click();
        await sentence(bima).locator("mark", { hasText: "1500-123" }).click();
        await bima.getByRole("button", { name: "Not personal data (BENIGN)" }).click();
        await bima.getByRole("button", { name: "1500-123 · BENIGN · Keep visible" }).waitFor();
        await fits(bima, "benign");
        await sentence(bima).locator("mark", { hasText: "Budi" }).click();
        await bima.getByRole("textbox", { name: /Search labels/ }).fill("invoice");
        await bima.getByRole("textbox", { name: /Search labels/ }).press("Enter");
        await preview(bima).getByText("[INVOICE_NUMBER]").waitFor();
        await answer(bima, "Is the sentence correct?", "Yes");
        await bima.getByRole("button", { name: "Submit and next" }).click();
      }
      await bima.waitForFunction((old) => document.querySelector('[data-testid="pii-sentence"]')?.textContent !== old, text);
    }
    await bima.getByText("Batch finished. Thank you!").waitFor();
    await bima.getByRole("button", { name: "Get 20 more rows" }).click();
    await bima.getByText("No rows are waiting for you right now.").waitFor();

    // A mistake can be corrected until someone decides.
    const go = (name: string) => bima.getByRole("group", { name: "Move between rows" }).getByRole("button", { name, exact: true });
    const at = (n: number) => bima.getByText(`Item ${n} of 3`).waitFor();
    await go("First").click();
    await at(1);
    expect(await go("Previous").isDisabled(), "Previous works on the first row");
    await go("Next").click();
    await at(2);
    await go("Last seen").click();
    await at(3);
    // Typing then moving at once must not lose the comment.
    await bima.getByRole("textbox", { name: "Comment" }).fill("cek lagi");
    await go("Previous").click();
    await at(2);
    await go("Next").click();
    await at(3);
    expect((await bima.getByRole("textbox", { name: "Comment" }).inputValue()) === "cek lagi", "Moving lost the comment");
    await bima.getByRole("textbox", { name: "Comment" }).fill("");
    await go("First").click();
    while ((await sentence(bima).textContent()) !== TYPO) {
      const text = await sentence(bima).textContent();
      await go("Next").click();
      await bima.waitForFunction((old) => ![old, undefined].includes(document.querySelector('[data-testid="pii-sentence"]')?.textContent as string), text);
    }
    expect((await bima.getByLabel("Proposed correct sentence").inputValue()) === FIXED, "Earlier proposal was not restored");

    // The admin sends one row back and approves another.
    await nav(admin, "Review");
    await admin.getByText("Changed the marks").first().waitFor();
    await fits(admin, "feed");
    await admin.getByRole("button", { name: /Needs a decision/ }).click();
    const open = async (text: string) => {
      await sentence(admin).waitFor();
      const picks = admin.locator("main button[aria-pressed]").filter({ hasText: /^i-\d+$/ });
      for (let i = 0; i < (await picks.count()); i += 1) {
        await picks.nth(i).click();
        if ((await sentence(admin).textContent()) === text) return;
      }
      throw new Error(`Row not in the decision queue: ${text}`);
    };
    await open(TYPO);
    await admin.getByText(`Proposed sentence: ${FIXED}`).waitFor();
    await fits(admin, "decision");
    await admin.getByRole("button", { name: "Approve this result" }).click();
    await sentence(admin).getByText("Layanan").waitFor();
    await admin.getByRole("button", { name: "Send back to reviewer" }).click();
    await admin.getByText(/Say what is wrong first/).waitFor();
    await admin.getByRole("textbox", { name: /Comment/ }).fill("Budi itu nama orang.");
    await admin.getByRole("button", { name: "Send back to reviewer" }).click();
    await admin.getByText("No rows need your decision.").waitFor();

    // On a touch screen, marking waits for a button so the handles can be adjusted.
    const cookies = await bima.context().cookies();
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, locale: "en-US" });
    await phoneContext.addCookies(cookies);
    const phone = await phoneContext.newPage();
    phone.setDefaultTimeout(10_000);
    await phone.goto(new URL("/", bima.url()).href, { waitUntil: "networkidle" });
    await phone.getByRole("button", { name: "Open menu" }).tap();
    await phone.getByRole("navigation").getByRole("button", { name: "Label" }).tap();
    await phone.getByText("Sent back for another look: Budi itu nama orang.").waitFor();
    await phone.evaluate(() => {
      const mark = [...document.querySelectorAll("mark")].find((m) => m.textContent === "Budi")!;
      getSelection()!.setBaseAndExtent(mark.firstChild!, 0, mark.firstChild!, 3);
    });
    await phone.getByRole("button", { name: "Mark “Bud”" }).tap();
    await preview(phone).getByText("[INVOICE_NUMBER]i.").waitFor();
    await shot(phone, "touch-phone");
    await phone.getByRole("button", { name: "End: one character right" }).tap();
    await phone.getByRole("button", { name: "PERSON", exact: true }).tap();
    await preview(phone).getByText("dihubungi [PERSON].").waitFor();
    await phone.getByRole("button", { name: "Submit and next" }).tap();
    await phone.getByText("Batch finished. Thank you!").waitFor();
    await phoneContext.close();

    await nav(admin, "Overview");
    await nav(admin, "Review");
    await admin.getByRole("button", { name: "Approve this result" }).click();

    // The reviewer's own start page shows what they caught, and what was decided about it.
    await nav(bima, "Overview");
    await bima.getByText("What you caught").waitFor();
    await bima.getByText("Final decisions on your rows").waitFor();
    await fits(bima, "my-home");
    await admin.getByText("No rows need your decision.").waitFor();

    await admin.getByRole("button", { name: "Disagreement map" }).click();
    await admin.getByText("Nothing to compare yet").waitFor();
    await nav(admin, "Setup");
    await admin.getByRole("button", { name: "Sign-off" }).click();
    expect((await admin.getByLabel("Reviewers per row").inputValue()) === "1", "The minimum does not start at 1");
    await admin.getByLabel("Reviewers per row").selectOption("2");
    await admin.getByRole("button", { name: "Save", exact: true }).click();
    await admin.getByText("Saved.", { exact: true }).waitFor();
    await fits(admin, "sign-off");
    await admin.getByLabel("Reviewers per row").selectOption("1");
    await admin.getByRole("button", { name: "Save", exact: true }).click();
    await admin.getByText("Saved.", { exact: true }).waitFor();
    // The bottom of the menu stays in view however far a long page is scrolled.
    await admin.evaluate(() => {
      document.querySelector("main")!.style.minHeight = "4000px";
      window.scrollTo(0, 2000);
    });
    const account = await admin.getByRole("button", { name: "My account" }).boundingBox();
    expect(account && account.y > 0 && account.y < 860, "The bottom of the menu scrolls away");
    await admin.reload({ waitUntil: "networkidle" });
    await nav(admin, "Data");
    const table = admin.getByRole("table");
    await table.getByText(TYPO).waitFor();
    await fits(admin, "data");
    await admin.getByRole("textbox", { name: /Search text or ID/ }).fill("1500-123");
    await table.getByText(TYPO).waitFor({ state: "detached" });
    await admin.getByRole("combobox", { name: "Status" }).selectOption("open");
    await table.getByText("Layanan").waitFor({ state: "detached" });

    await admin.getByRole("button", { name: "Clear filters" }).click();
    await table.getByText(TYPO).click();
    await admin.getByRole("heading", { name: "Row details" }).waitFor();
    await fits(admin, "data-row");
    await nav(admin, "Overview");
    await admin.getByRole("heading", { name: "Reviewers", exact: true }).or(admin.getByRole("columnheader", { name: "Last check" })).first().waitFor();
    await fits(admin, "admin-home");
    await nav(admin, "Results");
    await admin.getByText(/Only 0 of at least 20/).waitFor();
    await fits(admin, "results");
    const [download] = await Promise.all([admin.waitForEvent("download"), admin.getByRole("link", { name: "Download JSONL" }).click()]);
    const lines = readFileSync(await download.path(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const typo = lines.find((l) => l.text === TYPO);
    expect(typo?.verification.suggested_text === FIXED && typo.verification.sentence_ok === false, "Proposed sentence missing from export");
    const hotline = lines.find((l) => l.text.startsWith("Layanan"));
    expect(hotline?.masked_text === "Layanan 1500-123 dihubungi [PERSON].", `Wrong result: ${hotline?.masked_text}`);
    expect(hotline.entities[0].action === "retain", "Keep visible was not exported");

    await nav(admin, "Team");
    await fits(admin, "team");
    await nav(admin, "Setup");
    const tabs = admin.locator("main button");
    for (const tab of ["Labels", "Guideline", "Project", "Connections"]) {
      const found = tabs.filter({ hasText: tab }).first();
      if (await found.count()) await found.click();
      await fits(admin, `setup-${tab.toLowerCase()}`);
    }
    await nav(admin, "Settings");
    await admin.getByRole("main").getByRole("button", { name: "Dark", exact: true }).click();
    await fits(admin, "settings-dark");
    await admin.getByRole("main").getByRole("button", { name: "Light", exact: true }).click();
    await nav(admin, "Overview");
    await admin.getByRole("button", { name: "ID", exact: true }).click();
    await admin.getByRole("heading", { name: "Baris dicek per hari" }).waitFor();
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log(`Verification features E2E passed at ${WIDTHS.join(", ")}px.`);
    failed = false;
  } catch (err) {
    if (problems.length > 0) console.error(`Layout problems so far:\n${problems.join("\n")}`);
    throw err;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
