import { dragOver, expect, inventedRow, shot, startVerification } from "./verify-helpers.ts";

/** The Advanced labeling screen: same answers as Simple, with a row list, labels kept ready, keys and undo. */
const rows = [
  inventedRow(1, "Pak Budi Santoso tinggal di Malang dan bekerja di Kopi Senja.", [["Budi Santoso", "PERSON"]]),
  inventedRow(2, "Hubungi Rina Wati lewat 0812-0000-1111 sebelum jam lima sore.", [["Rina Wati", "PERSON"]]),
  inventedRow(3, "Rapat dipindah ke hari Senin di ruang dua.", []),
  inventedRow(4, "Surel saya sinta@uji.test untuk pertanyaan.", [["sinta@uji.test", "EMAIL"]])
];

const app = await startVerification(rows, 0);
let failed = true;
try {
  const page = await app.invite("sari");
  await page.getByRole("button", { name: "Get my first 20 rows" }).click();
  await page.getByTestId("pii-sentence").waitFor();

  // Simple is what people start with.
  const mode = page.getByRole("group", { name: "Labeling screen" });
  expect((await mode.getByRole("button", { name: "Simple" }).getAttribute("aria-pressed")) === "true", "Simple should be the default");
  expect((await page.getByRole("navigation", { name: "Rows" }).count()) === 0, "Simple has no row list");
  await shot(page, "adv-0-simple");

  // A comment that is half typed survives the switch.
  await page.getByRole("button", { name: "Discuss this row" }).click();
  await page.locator("#row-comment").fill("setengah jadi");
  await mode.getByRole("button", { name: "Advanced" }).click();
  const rail = page.getByRole("navigation", { name: "Rows" });
  await rail.waitFor();
  expect((await page.locator("#row-comment").inputValue()) === "setengah jadi", "The unsent comment was lost");
  await page.locator("#row-comment").fill("");
  await page.locator("h1").click();
  const railRows = rail.locator(".sorot-rail-row");
  expect((await railRows.count()) === 4, "The row list should show all four rows");
  await rail.getByText(/Pak Budi/).waitFor();

  const marks = () => page.locator(".sorot-mark-list li").allTextContents();
  const sentence = page.getByTestId("pii-sentence");
  const goToRow = async (words: RegExp) => {
    await rail.locator(".sorot-rail-row", { hasText: words }).click();
    await sentence.filter({ hasText: words }).waitFor();
  };
  await goToRow(/Pak Budi/);

  // Pin a label: it gets key 1. Arm it, then drag: the mark appears at once.
  const labels = page.locator(".sorot-palette");
  const name = (await labels.locator(".sorot-palette-name").nth(1).textContent())!;
  await labels.getByRole("button", { name: `Pin ${name} to the top` }).click();
  expect((await labels.locator(".sorot-palette-name").first().textContent()) === name, "A pinned label goes first");
  await page.locator("h1").click();
  await page.keyboard.press("1");
  expect((await page.getByTestId("armed-label").textContent())!.includes(name), "Key 1 should pick the pinned label");
  await dragOver(page, "Malang");
  expect((await marks()).some((m) => m.includes("Malang") && m.includes(name)), "Dragging with a label ready should mark at once");
  expect((await page.getByTestId("pii-preview").textContent())!.includes(`[${name}]`), "The preview should follow");
  await shot(page, "adv-1-marked");

  // Keys on the picked mark: move its end, keep it visible, undo each step, redo.
  await page.keyboard.press("BracketLeft");
  expect((await marks()).some((m) => m.startsWith("Malan") && !m.startsWith("Malang")), "[ should pull the end back");
  await page.keyboard.press("m");
  expect((await marks()).some((m) => m.startsWith("Malan") && m.includes("Keep visible")), "M should keep it visible");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect((await marks()).some((m) => m.startsWith("Malang") && m.includes("Mask")), "Undo should bring both steps back");
  await page.keyboard.press("Control+z");
  expect((await marks()).length === 1, "Undo should take the mark away");
  await page.keyboard.press("Control+Shift+z");
  expect((await marks()).length === 2, "Redo should bring the mark back");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  expect((await marks()).length === 1, "Delete should remove the picked mark");
  await page.keyboard.press("Control+z");

  // The other rows: J moves on and the work is saved; the label stays ready.
  const before = await sentence.textContent();
  await page.keyboard.press("j");
  await page.waitForFunction((old) => document.querySelector('[data-testid="pii-sentence"]')?.textContent !== old, before);
  expect((await page.getByTestId("armed-label").textContent())!.includes(name), "The label should stay ready on the next row");
  await goToRow(/Pak Budi/);
  expect((await marks()).length === 2, "Marks should be saved when moving between rows");

  // Search a label with /, then Enter picks it.
  await page.keyboard.press("/");
  await page.keyboard.type("email");
  await page.keyboard.press("Enter");
  expect((await page.getByTestId("armed-label").textContent())!.includes("EMAIL"), "Enter should pick the found label");

  // Typing letters in a text box must not trigger anything.
  await page.getByLabel(/^Comment/).last().fill("");
  await page.getByLabel(/^Comment/).last().pressSequentially("jym1");
  expect((await sentence.textContent())!.includes("Pak Budi"), "Typing should not move rows");
  await page.getByLabel(/^Comment/).last().fill("");

  // Help lists the keys, and keys rest while it is open.
  await page.locator("h1").click();
  await page.keyboard.press("?");
  await page.getByRole("dialog", { name: "Shortcuts" }).waitFor();
  await page.keyboard.press("j");
  await shot(page, "adv-2-help");
  await page.keyboard.press("Escape");
  expect((await sentence.textContent())!.includes("Pak Budi"), "Keys should rest while help is open");

  // Submit by key; the row list shows it as done and can hide it.
  await page.getByRole("group", { name: /sentence correct/i }).getByRole("button", { name: "Yes" }).click();
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => document.querySelectorAll('.sorot-rail-state[data-done="true"]').length === 1);
  await rail.getByRole("button", { name: "Open", exact: true }).click();
  expect((await railRows.count()) === 3, "The open filter should hide finished rows");
  await rail.getByRole("button", { name: "All", exact: true }).click();

  // An untouched row: Y means all correct.
  await goToRow(/Rapat/);
  await page.keyboard.press("y");
  await page.waitForFunction(() => document.querySelectorAll('.sorot-rail-state[data-done="true"]').length === 2);

  // The choice is remembered, and the answer reads the same in Simple.
  await page.reload({ waitUntil: "networkidle" });
  await rail.waitFor();
  await goToRow(/Pak Budi/);
  await mode.getByRole("button", { name: "Simple" }).click();
  expect((await page.getByRole("group", { name: "Marks in this sentence" }).getByRole("button").count()) === 2, "Simple should show the same marks");
  await mode.getByRole("button", { name: "Advanced" }).click();

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await shot(page, "adv-3-dark");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  for (const width of [360, 820, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over <= 0, `Advanced is ${over}px too wide at ${width}px`);
    await shot(page, `adv-4-${width}`);
  }
  failed = false;
  console.log("advanced: ok");
} finally {
  await app.stop(failed);
}
