import { expect, inventedRow, startVerification } from "./verify-helpers.ts";
import { fits, problems } from "./layout.ts";

/** The Projects page: landing, addresses, rename, archive, and leaving a project in the middle of an edit. */

async function run() {
  const rows = [
    inventedRow(1, "Pesanan ZX-1042 belum tiba, kata Sari.", [["ZX-1042", "ORDER_ID"], ["Sari", "PERSON"]]),
    inventedRow(2, "Toko buka jam sembilan pagi.", [])
  ];
  const { admin, invite, nav, stop, baseUrl } = await startVerification(rows, 0);
  let failed = true;
  try {
    // A reviewer with one project goes straight to the work and is never shown an empty choice.
    const bima = await invite("bima");
    await bima.getByRole("button", { name: "Get my first 20 rows" }).click();
    expect(/#\/projects\/[^/]+\/label$/.test(bima.url()), `Wrong address: ${bima.url()}`);
    expect((await bima.getByRole("button", { name: "← All projects" }).count()) === 0, "One project should need no project list");
    // Screens that belong to managers stay closed, even by address.
    await bima.goto(bima.url().replace(/label$/, "setup"));
    await bima.reload();
    await bima.getByRole("heading", { name: "Verify PII" }).or(bima.getByTestId("pii-sentence")).first().waitFor();
    expect((await bima.getByRole("heading", { name: "Setup" }).count()) === 0, "A reviewer opened Setup by address");

    // Leaving right after an edit keeps it, before the autosave would have run.
    await bima.getByRole("group", { name: "Is the sentence itself fine?" }).or(bima.getByTestId("pii-sentence")).first().waitFor();
    const text = await bima.getByTestId("pii-sentence").textContent();
    const no = bima.getByRole("button", { name: "No", exact: true }).first();
    await no.click();
    await Promise.all([bima.waitForResponse((r) => r.url().endsWith("/revisions") && r.ok()), nav(bima, "Overview")]);
    await nav(bima, "Label");
    await bima.getByTestId("pii-sentence").filter({ hasText: text!.slice(-12) }).waitFor();
    expect((await no.getAttribute("aria-pressed")) === "true", "The last edit was lost on leaving");

    await nav(admin, "Setup");
    await admin.getByRole("button", { name: "Project", exact: true }).click();
    await admin.getByLabel("Project name").fill("Uji PII baru");
    await admin.getByRole("button", { name: "Save", exact: true }).click();
    await admin.getByText("Saved.", { exact: true }).waitFor();
    await admin.getByRole("button", { name: "Archive project" }).click();
    await admin.getByText(/^Archived\. Find it/).waitFor();
    await nav(admin, "← All projects");
    await admin.getByText("Every project here is archived.").waitFor();
    await admin.getByRole("button", { name: "Archived", exact: true }).click();
    await fits(admin, "projects-archived");
    await admin.getByRole("button", { name: /Uji PII baru/ }).click();
    await nav(admin, "Setup");
    await admin.getByRole("button", { name: "Project", exact: true }).click();
    await admin.getByRole("button", { name: "Restore project" }).click();
    await admin.getByText("Restored.").waitFor();
    await nav(admin, "← All projects");
    await admin.getByRole("searchbox").fill("tidak ada");
    await admin.getByText("No project matches that search.").waitFor();
    await admin.getByRole("searchbox").fill("baru");
    await admin.getByRole("button", { name: /Uji PII baru/ }).waitFor();

    // An address that leads nowhere opens the list.
    await admin.goto(`${baseUrl}/#/projects/tidak-ada/data`);
    await admin.reload();
    await admin.getByRole("heading", { name: "Projects", exact: true }).waitFor();
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log("Projects E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
