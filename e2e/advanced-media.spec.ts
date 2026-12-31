import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";

/** Advanced labeling for text and pictures: same answers as Simple, with a row list and a canvas that can draw. */

const DIST = join(process.cwd(), "apps/web/dist");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

function expect(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

/** A small solid PNG, so the test does not need an image library. */
function png(width: number, height: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height, 180);
  for (let y = 0; y < height; y += 1) raw[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

async function run() {
  const server = createServer((req, res) => {
    let file = join(DIST, (req.url ?? "/").split("?")[0]!);
    if (!extname(file) || !existsSync(file)) file = join(DIST, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"]
  });
  const picture = join("/tmp", "sorot-uji.png");
  writeFileSync(picture, png(80, 60));
  try {
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(10000);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto(url, { waitUntil: "networkidle" });
    await button("EN").click();

    await button("Create project").last().click();
    await page.getByRole("button", { name: /Highlight|Sorot|Entities/ }).first().click().catch(() => undefined);
    await button("Label").click();
    await page.getByRole("button", { name: "Advanced" }).click();
    await page.getByRole("navigation", { name: "Rows" }).waitFor();
    const words = page.getByTestId("word-line").getByRole("button");
    const first = await words.nth(1).boundingBox();
    const last = await words.nth(3).boundingBox();
    expect(first && last, "The sentence should show words");
    await page.mouse.move(first.x + 2, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(last.x + last.width - 2, last.y + last.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.getByText(/Saved/).first().waitFor();
    expect((await page.locator("main").getByText("×").count()) >= 1, "Dragging across words should leave a mark");

    await page.getByRole("button", { name: "← All projects" }).click();
    await button("New project").click();
    await page.getByRole("button", { name: /Object Detection|Kotak Objek/ }).click();
    await page.getByLabel("Project name").fill("Kotak uji").catch(() => undefined);
    await button("Create project").last().click();
    await page.getByRole("heading", { name: /Data|Kotak uji/ }).first().waitFor();
    await page.locator('input[type="file"][accept*="image/png"]').setInputFiles(picture);
    await page.getByText(/Added 1 files/).waitFor();
    await button("Label").click();
    await page.getByRole("button", { name: "Advanced" }).click();
    const stage = page.getByTestId("image-stage");
    await stage.waitFor();
    await page.waitForFunction(() => {
      const img = document.querySelector("[data-testid=image-stage] img") as HTMLImageElement | null;
      return !!img && img.naturalWidth === 80;
    });
    const box = await stage.boundingBox();
    expect(box, "The picture stage should be on screen");
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 80, { steps: 5 });
    await page.mouse.up();
    await page.locator(".sorot-image-box").first().waitFor();
    await page.getByText(/Saved/).first().waitFor();
    console.log("advanced media: ok");
  } finally {
    await browser.close();
    server.close();
  }
}

await run();
