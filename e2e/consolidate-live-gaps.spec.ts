/**
 * Live browser checks for wizard CSV import and label empty state (mask template).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, startServer } from "./server-helpers.ts";

async function run() {
  const { admin, stop, baseUrl } = await startServer();
  let failed = false;
  try {
    await admin.goto(`${baseUrl}/#/projects`, { waitUntil: "networkidle" });
    await admin.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    await admin.getByRole("button", { name: "New project" }).first().click();
    await admin.getByRole("button", { name: /highlight/i }).first().click();
    await admin.getByLabel("Load sample dataset (10 rows)").uncheck();
    await admin.getByLabel("Project name").fill("Wizard CSV");
    await admin.getByRole("button", { name: "Create project" }).click();
    await admin.getByRole("heading", { name: /source/i }).waitFor();

    const csvPath = join(tmpdir(), `wizard-${Date.now()}.csv`);
    writeFileSync(csvPath, "text\nalpha\nbeta\ngamma\n", "utf8");
    await admin.locator('input[type="file"]').setInputFiles(csvPath);
    await admin.getByRole("heading", { name: /invite/i }).waitFor({ timeout: 30_000 });
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Open the project" }).click();
    await admin.getByRole("heading", { name: "Data" }).waitFor();
    const pageUrl = admin.url();
    const pid = /#\/projects\/([^/]+)/.exec(pageUrl)?.[1];
    const totals = await admin.evaluate(async (projectId) => {
      const res = await fetch(`/api/store/projects/${projectId}/item-page?limit=5`, { credentials: "include" });
      return res.ok ? ((await res.json()) as { total: number; items: Array<{ content: { text?: string } }> }) : null;
    }, pid);
    expect(pid, `No project id in ${pageUrl}`);
    expect(totals && totals.total === 3, `Expected 3 rows for ${pid}, got ${JSON.stringify(totals)}`);
    await admin.getByText("alpha").waitFor();

    await admin.goto(`${baseUrl}/#/projects`, { waitUntil: "networkidle" });
    await admin.getByRole("button", { name: "New project" }).first().click();
    await admin.getByRole("button", { name: /segmentation mask/i }).click();
    await admin.getByLabel("Load sample dataset (10 rows)").uncheck();
    await admin.getByLabel("Project name").fill("Mask empty");
    await admin.getByRole("button", { name: "Create project" }).click();
    await admin.getByRole("button", { name: "Skip for now" }).click();
    await admin.getByRole("button", { name: "Next" }).click();
    await admin.getByRole("button", { name: "Open the project" }).click();
    await admin.getByRole("button", { name: "Label" }).click();
    await admin.getByRole("heading", { name: /no data yet/i }).waitFor();
    const labelMain = await admin.locator("main").textContent();
    expect(labelMain && !labelMain.includes("finished every item"), "Empty mask project must not show finished queue");
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    await stop(failed);
  }
  console.log("consolidate-live-gaps: ok");
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});