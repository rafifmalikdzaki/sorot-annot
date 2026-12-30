import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright";

const DIST = existsSync(join(process.cwd(), "dist-pages"))
  ? join(process.cwd(), "dist-pages")
  : join(process.cwd(), "apps/site/dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8"
};

function startServer() {
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0] || "/";
      let fp = join(DIST, reqPath === "/" ? "index.html" : reqPath);
      if (reqPath.endsWith("/")) fp = join(DIST, reqPath, "index.html");
      if (!existsSync(fp)) fp = join(DIST, "index.html");
      res.writeHead(200, { "content-type": MIME[extname(fp)] || "application/octet-stream" });
      res.end(readFileSync(fp));
    });
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      if (!a || typeof a === "string") throw new Error("bind failed");
      resolve({
        url: `http://127.0.0.1:${a.port}`,
        close: () => new Promise<void>((r) => server.close(() => r()))
      });
    });
  });
}

async function run() {
  const srv = await startServer();
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });

  try {
    for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const page = await browser.newPage({ viewport: vp });
      await page.goto(srv.url, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      if (overflow) throw new Error(`Overflow at ${vp.width}px on /`);

      // Keyboard focus & toggle Bima comparison using @sorot/core segmentSpans
      await page.getByRole("button", { name: "Positif" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Lihat jawaban Bima" }).click();
      await page.getByText("Sembunyikan jawaban Bima").waitFor();

      // Switch install tab to Docker
      await page.getByRole("tab", { name: "Docker" }).click();
      const snippet = await page.locator("#install-code").textContent();
      if (!snippet?.includes("docker run")) throw new Error("Expected Docker install command");

      // Verify /en page loads with lang="en" and zero overflow
      await page.goto(`${srv.url}/en/`, { waitUntil: "networkidle" });
      if ((await page.locator("html").getAttribute("lang")) !== "en") {
        throw new Error("Expected lang=en on /en/");
      }
      const overflowEn = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      if (overflowEn) throw new Error(`Overflow at ${vp.width}px on /en/`);

      // Verify ./app/ live static web app link works when dist-pages is built
      if (existsSync(join(DIST, "app/index.html"))) {
        await page.goto(`${srv.url}/app/`, { waitUntil: "networkidle" });
        await page.locator("main").waitFor();
      }
      await page.close();
    }
    console.log("Stage 5 Playwright E2E passed at 390px and 1280px (ID + EN).");
  } finally {
    await browser.close();
    await srv.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
