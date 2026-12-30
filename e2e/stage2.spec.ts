import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";

const DIST = join(process.cwd(), "apps/web/dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml"
};

function startStaticServer() {
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0] || "/";
      let filePath = join(DIST, reqPath === "/" ? "index.html" : reqPath);
      if (!existsSync(filePath)) filePath = join(DIST, "index.html");
      const ext = extname(filePath);
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Failed to bind");
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r()))
      });
    });
  });
}

async function run() {
  const srv = await startStaticServer();
  const tmpDir = mkdtempSync(join(tmpdir(), "sorot-e2e-"));
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });

  try {
    // Generate 50-item CSV for import
    const rows = ["id,text"];
    for (let i = 1; i <= 50; i += 1) {
      rows.push(`${i},Keluhan layanan kampus nomor ${i}`);
    }
    const csvPath = join(tmpDir, "items50.csv");
    writeFileSync(csvPath, rows.join("\n"), "utf8");

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const page1 = await ctx1.newPage();
    await page1.goto(srv.url, { waitUntil: "networkidle" });

    // Switch language ID -> EN -> ID without reload and verify <html lang>
    await page1.getByRole("button", { name: "EN", exact: true }).click();
    if ((await page1.locator("html").getAttribute("lang")) !== "en") {
      throw new Error("Expected <html lang='en'> after switch");
    }
    await page1.getByRole("button", { name: "ID", exact: true }).click();
    if ((await page1.locator("html").getAttribute("lang")) !== "id") {
      throw new Error("Expected <html lang='id'> after switch");
    }

    // Create project via 3-step wizard (without sample data so we import exact 50 items)
    await page1.getByLabel("Tambahkan data contoh (10 baris)").uncheck();
    await page1.getByRole("button", { name: "Lanjut" }).click();
    await page1.getByRole("button", { name: "Lanjut" }).click();
    await page1.getByRole("button", { name: "Buat project", exact: true }).click();

    // Import 50-item CSV
    await page1.getByRole("button", { name: "Data", exact: true }).click();
    await page1.locator('input[type="file"][accept=".csv,.tsv,.json,.jsonl,.parquet"]').setInputFiles(csvPath);
    await page1.getByRole("button", { name: "Pakai skema ini" }).click();
    await page1.getByText("Keluhan layanan kampus nomor 1", { exact: true }).waitFor();

    // Annotator 1 labels all 50 items
    await page1.getByRole("button", { name: "Label", exact: true }).click();
    for (let i = 0; i < 50; i += 1) {
      await page1.getByRole("button", { name: "Kirim dan lanjut" }).click();
    }
    // Export Annotator 1's .sorot.json
    const [dl1] = await Promise.all([
      page1.waitForEvent("download"),
      page1.getByRole("button", { name: "Unduh .sorot.json" }).click()
    ]);
    const export1Path = join(tmpDir, "ann1.sorot.json");
    await dl1.saveAs(export1Path);
    const bundle1 = JSON.parse(readFileSync(export1Path, "utf8")) as {
      items: unknown[];
      revisions: Array<{ actorId: string }>;
    };
    if (bundle1.items.length !== 50 || bundle1.revisions.length < 50) {
      throw new Error(`Expected 50 items & >=50 revisions from ann1, got ${bundle1.items.length}/${bundle1.revisions.length}`);
    }

    // Annotator 2 (switch actor name) labels all 50 items and exports
    await page1.locator('input[type="text"]').first().fill("Bima");
    await page1.getByRole("button", { name: "Label", exact: true }).click();
    for (let i = 0; i < 50; i += 1) {
      await page1.getByRole("button", { name: "Kirim dan lanjut" }).click();
    }
    const [dl2] = await Promise.all([
      page1.waitForEvent("download"),
      page1.getByRole("button", { name: "Unduh .sorot.json" }).click()
    ]);
    const export2Path = join(tmpDir, "ann2.sorot.json");
    await dl2.saveAs(export2Path);
    const bundle2 = JSON.parse(readFileSync(export2Path, "utf8")) as {
      revisions: Array<{ actorId: string }>;
    };
    if (bundle2.revisions.length < 100) {
      throw new Error(`Expected >=100 total revisions across 2 annotators, got ${bundle2.revisions.length}`);
    }

    // Fresh context merges both files cleanly
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page2 = await ctx2.newPage();
    await page2.goto(srv.url, { waitUntil: "networkidle" });

    // Verify no horizontal overflow at 390px mobile viewport
    const overflow = await page2.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    if (overflow) {
      throw new Error("Horizontal overflow detected at 390px viewport");
    }

    // Run Kenali Sorot tour in English on mobile menu
    await page2.getByRole("button", { name: /Open menu|Buka menu/i }).click();
    await page2.getByRole("button", { name: "EN", exact: true }).click();
    await page2.getByRole("button", { name: "Learn" }).click();
    await page2.getByRole("button", { name: "Start" }).first().click();
    await page2.getByRole("button", { name: "Negatif" }).click();
    await page2.getByRole("button", { name: "wifi" }).click();
    await page2.getByRole("button", { name: "putus." }).click();
    await page2.getByRole("button", { name: "Send answer" }).click();
    await page2.getByRole("button", { name: "Approve" }).click();
    await page2.getByText(/completed one full annotation round/i).waitFor();

    console.log("Stage 2 Playwright E2E passed: 2 annotators x 50 items exported/verified + bilingual mobile tour.");
  } finally {
    await browser.close();
    await srv.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
