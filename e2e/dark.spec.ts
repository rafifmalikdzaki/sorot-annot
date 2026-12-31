import type { Page } from "playwright";
import { PASSWORD, expect, inventedRow, shot, startVerification } from "./verify-helpers.ts";

/** Every visible text on every screen must stay readable in dark mode (WCAG AA). */

async function lowContrast(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = css;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255] as const;
    };
    const lum = (c: readonly number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const bad = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement!;
      const text = walker.currentNode.textContent!.trim();
      if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest(":disabled, option, script, style")) continue;
      const layers: Array<readonly [number, number, number, number]> = [];
      let gradient = false;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.backgroundImage !== "none") gradient = true;
        const c = rgba(style.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      if (gradient) continue;
      const bg = layers.reverse().reduce<number[]>((under, c) => [0, 1, 2].map((i) => c[i]! * c[3] + under[i]! * (1 - c[3])), [0, 0, 0]);
      const style = getComputedStyle(el);
      const [hi, lo] = [lum(rgba(style.color)), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      const size = parseFloat(style.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio < need) bad.add(`${ratio.toFixed(2)} "${text.slice(0, 40)}" <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
    return [...bad];
  });
}

async function run() {
  const rows = [
    inventedRow(1, "Pesanan ZX-1042 belum tiba, kata Sari.", [["ZX-1042", "ORDER_ID"], ["Sari", "PERSON"]]),
    inventedRow(2, "Hubungi Budi di 0812-0000-1111.", [["Budi", "PERSON"], ["0812-0000-1111", "PHONE"]]),
    inventedRow(3, "Toko buka jam sembilan pagi.", [])
  ];
  const { admin, invite, nav, stop } = await startVerification(rows, 0);
  let failed = true;
  const problems: string[] = [];
  const look = async (page: Page, name: string) => {
    await page.waitForLoadState("networkidle");
    await page.locator(".sorot-wait").waitFor({ state: "detached" });
    await page.waitForTimeout(150);
    await shot(page, `dark-${name}`);
    problems.push(...(await lowContrast(page)).map((p) => `${name}: ${p}`));
  };
  const side = (page: Page, name: string) => page.getByRole("complementary").getByRole("button", { name, exact: true }).click();
  try {
    const bima = await invite("bima");
    for (const page of [admin, bima]) await page.getByRole("complementary").getByRole("button", { name: "Dark", exact: true }).click();
    expect((await admin.locator("html").getAttribute("data-theme")) === "dark", "Dark mode did not turn on");
    // The choice survives a reload, before the app itself has loaded.
    await admin.reload({ waitUntil: "networkidle" });
    expect((await admin.locator("html").getAttribute("data-theme")) === "dark", "Dark mode was lost on reload");

    await nav(bima, "Overview");
    await look(bima, "reviewer-home");
    await nav(bima, "Label");
    await look(bima, "workbench");
    for (const name of ["Overview", "Data", "Label", "Review", "Results", "Team", "Setup", "Settings", "Learn", "My account"]) {
      await side(admin, name);
      await look(admin, name.replace(" ", "-").toLowerCase());
    }
    await side(admin, "← All projects");
    await look(admin, "projects");
    await admin.getByRole("button", { name: "New project" }).click();
    await look(admin, "new-project");
    await side(admin, "Projects");
    await admin.getByRole("button", { name: /Uji PII/ }).click();
    await nav(admin, "Data");
    const row = admin.locator(".sorot-table tbody tr").first();
    if (await row.count()) {
      await row.click();
      await look(admin, "data-row");
    }
    await side(admin, "My account");
    await admin.getByRole("button", { name: "Sign out", exact: true }).click();
    await admin.getByRole("heading", { name: "Sign in to Sorot" }).waitFor();
    await look(admin, "welcome");

    // Signing in never shows the menu of another kind of project while the rows load.
    await bima.getByRole("button", { name: "My account", exact: true }).click();
    await bima.getByRole("button", { name: "Sign out", exact: true }).click();
    await bima.route("**/api/store/**", async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      await route.continue();
    });
    await bima.getByLabel("Email").fill("bima@uji.test");
    await bima.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await bima.getByRole("button", { name: "Sign in", exact: true }).click();
    await bima.getByRole("navigation").waitFor();
    const menu = await bima.getByRole("navigation").getByRole("button").allTextContents();
    expect(menu.join() === "Overview,Label,Review,Results", `Wrong menu right after signing in: ${menu.join()}`);

    // A failed load after signing in says so instead of loading forever.
    await bima.unroute("**/api/store/**");
    await bima.route("**/api/store/projects*", (route) => route.fulfill({ status: 503, json: { error: "down" } }));
    await bima.reload();
    await bima.getByRole("alert").waitFor();
    await bima.unroute("**/api/store/projects*");
    await bima.getByRole("button", { name: "Retry", exact: true }).click();
    await bima.getByRole("navigation").waitFor();
    expect(problems.length === 0, `Hard to read in dark mode:\n${problems.join("\n")}`);
    console.log("Dark mode E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
