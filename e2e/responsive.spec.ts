import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import { WIDTHS, fits, problems } from "./layout.ts";

/** The public pages and every screen of the browser-only app. Needs `pnpm build:pages`. */

const DIST = join(process.cwd(), "dist-pages");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

async function run() {
  const server = createServer((req, res) => {
    let file = join(DIST, (req.url ?? "/").split("?")[0]!);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });
  const site = async () => {
    const page = await browser.newPage();
    for (const [name, path] of [["site-id", "/"], ["site-en", "/en/"]] as const) {
      await page.goto(url + path);
      await fits(page, name);
    }
  };
  const app = async () => {
    const page = await browser.newPage({ locale: "en-US" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (err) => problems.push(`page error: ${err.message}`));
    const click = (name: string) => page.getByRole("button", { name, exact: true }).last().click();
    await page.goto(`${url}/app/`);
    await click("EN");
    await fits(page, "app-wizard");
    await click("Next");
    await click("Next");
    await click("Create project");
    for (const name of ["Home", "Data", "Label", "Review", "Results", "Settings", "Learn", "My account"]) {
      await page.getByRole("complementary").getByRole("button", { name, exact: true }).click();
      await fits(page, `app-${name.replace(" ", "-").toLowerCase()}`);
      if (name === "Results") {
        await click("Calculator");
        await click("Example: balanced");
        await page.getByText("88%").waitFor();
        await fits(page, "app-calculator");
        await click("Which metric?");
        await page.getByText("Pick a metric for your data").waitFor();
        await fits(page, "app-metric-picker");
      }
    }
  };
  try {
    await Promise.all([site(), app()]);
    if (problems.length > 0) throw new Error(`Layout problems:\n${problems.join("\n")}`);
    console.log(`Responsive E2E passed at ${WIDTHS.join(", ")}px.`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
