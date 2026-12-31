import { createServer } from "node:net";
import { PASSWORD, expect, inventedRow, startVerification } from "./verify-helpers.ts";
import { fits, problems } from "./layout.ts";

/** Forgotten passwords: a reset link from an organizer, then a code sent through a stand-in mail server. */

const mails: string[] = [];
const smtp = createServer((socket) => {
  let inData = false;
  let text = "";
  socket.write("220 uji ESMTP\r\n");
  socket.on("data", (chunk) => {
    text += chunk.toString("utf8");
    if (inData) {
      if (!text.includes("\r\n.\r\n")) return;
      mails.push(text);
      text = "";
      inData = false;
      socket.write("250 ok\r\n");
      return;
    }
    const lines = text.split("\r\n");
    text = lines.pop()!;
    for (const line of lines) {
      if (line === "DATA") inData = true;
      if (line === "QUIT") return void socket.end("221 bye\r\n");
      socket.write(line === "DATA" ? "354 go\r\n" : "250 ok\r\n");
    }
  });
  socket.on("error", () => {});
});

async function run() {
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  const { admin, browser, baseUrl, invite, nav, stop } = await startVerification(
    [inventedRow(1, "Pesanan ZX-77 tiba.", [["ZX-77", "ORDER_ID"]])],
    0,
    {
      SOROT_WELCOME: JSON.stringify({
        title: { id: "Periksa ulasan", en: "Check our reviews" },
        lead: { id: "Contoh.", en: "For the lab team." },
        example: "masks"
      }),
      SMTP_URL: `smtp://127.0.0.1:${(smtp.address() as { port: number }).port}`, MAIL_FROM: "sorot@uji.test" }
  );
  let failed = true;
  try {
    const bima = await invite("bima");
    // Someone who is locked out asks; the request waits on the admin's dashboard.
    const locked = await (await browser.newContext({ locale: "en-US" })).newPage();
    locked.setDefaultTimeout(10_000);
    await locked.goto(baseUrl, { waitUntil: "networkidle" });
    // This server sets its own first-screen text.
    await locked.getByRole("heading", { name: "Check our reviews" }).waitFor();
    await locked.getByRole("button", { name: "Forgot your password?" }).click();
    await locked.getByLabel("Email").fill("bima@uji.test");
    await locked.getByRole("button", { name: "Send reset request" }).click();
    await locked.getByRole("heading", { name: "Request sent" }).waitFor();
    await fits(locked, "reset-requested");
    await nav(admin, "Settings");
    await nav(admin, "Overview");
    await admin.getByRole("heading", { name: "Password reset requests" }).waitFor();
    await admin.getByRole("listitem").filter({ hasText: "bima@uji.test" }).getByRole("button", { name: "Create reset link" }).click();
    const url = (await admin.getByTestId("reset-url").textContent())!.trim();
    await admin.getByRole("button", { name: "Create reset link" }).first().click();
    await admin.getByText(/It works once, until/).waitFor();
    expect((await admin.getByTestId("reset-url").textContent())!.trim() === url, "Creating the link again changed it");
    await admin.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });
    await admin.getByRole("button", { name: "Copy link" }).click();
    await admin.getByText("Link copied.").waitFor();
    expect((await admin.evaluate(() => navigator.clipboard.readText())) === url, "The copied link differs from the shown one");
    await fits(admin, "reset-inbox");

    const phone = await (await browser.newContext({ locale: "en-US" })).newPage();
    phone.setDefaultTimeout(10_000);
    await phone.goto(url, { waitUntil: "networkidle" });
    expect(!phone.url().includes("token"), "Reset token stayed in the address bar");
    await fits(phone, "reset");
    await phone.getByLabel("New password").fill("sambal matah enak sekali 2026");
    // A slip in the second box is caught before the one-time link is used.
    await phone.getByLabel("Repeat password").fill("sambal matah enak sekali 2025");
    await phone.getByRole("button", { name: "Save new password" }).click();
    await phone.getByText("The passwords don't match.").first().waitFor();
    await phone.getByLabel("Repeat password").fill("sambal matah enak sekali 2026");
    await phone.getByRole("button", { name: "Save new password" }).click();
    await phone.getByText("Password changed. Sign in with the new one.").waitFor();
    await phone.getByLabel("Email").fill("bima@uji.test");
    await phone.getByLabel("Password").fill(PASSWORD);
    await phone.getByRole("button", { name: "Sign in", exact: true }).click();
    await phone.getByText("Email or password is wrong.").waitFor();
    await phone.getByLabel("Password").fill("sambal matah enak sekali 2026");
    await phone.getByRole("button", { name: "Sign in", exact: true }).click();
    await phone.getByText("Ready for your first batch?").waitFor();
    // Using the link closed the request.
    await nav(admin, "Settings");
    await nav(admin, "Overview");
    await admin.getByRole("heading", { name: "Password reset requests" }).waitFor({ state: "detached" });
    // The reset signed the old device out.
    await bima.reload({ waitUntil: "networkidle" });
    await bima.getByRole("heading", { name: "Sign in to Sorot" }).waitFor();

    await bima.getByRole("button", { name: "Forgot your password?" }).click();
    await fits(bima, "forgot");
    await bima.getByLabel("Email").fill("bima@uji.test");
    await bima.getByRole("button", { name: "Email me a sign-in code" }).click();
    await bima.getByLabel("8-digit code").waitFor();
    for (let i = 0; i < 50 && mails.length === 0; i += 1) await new Promise((r) => setTimeout(r, 100));
    const code = /Kode 8 angka: (\d{8})/.exec(mails[0] ?? "")?.[1];
    expect(code, `No code in the email: ${mails[0]}`);
    await bima.getByLabel("8-digit code").fill(code!);
    await bima.getByRole("button", { name: "Yes, sign in" }).click();
    await bima.getByRole("heading", { name: "Choose a new password" }).waitFor();
    await fits(bima, "own-account");
    await bima.getByLabel("New password").fill("gudeg jogja manis sekali 2026");
    await bima.getByLabel("Repeat password").fill("gudeg jogja manis sekali 2026");
    await bima.getByRole("button", { name: "Save new password" }).click();
    await bima.getByText(/Password saved/).waitFor();

    // Removing someone signs them out; the same email can be invited again.
    await nav(admin, "Team");
    const bimaRow = admin.getByRole("listitem").filter({ hasText: "bima@uji.test" });
    await bimaRow.getByRole("button", { name: "Remove", exact: true }).click();
    await admin.getByText(/Remove bima\?/).waitFor();
    await fits(admin, "team-remove");
    await bimaRow.getByRole("button", { name: "Cancel", exact: true }).click();
    await bimaRow.getByRole("button", { name: "Remove", exact: true }).click();
    await bimaRow.getByRole("button", { name: "Remove", exact: true }).click();
    await bimaRow.waitFor({ state: "detached" });
    await bima.reload({ waitUntil: "networkidle" });
    await bima.getByRole("heading", { name: "Sign in to Sorot" }).waitFor();
    await invite("bima");
    await nav(admin, "Team");
    await admin.getByRole("button", { name: "Create 7-day invite link" }).click();
    await admin.getByRole("button", { name: "Cancel invite" }).click();
    await admin.getByText("No unused invite links.").waitFor();
    expect(problems.length === 0, `Layout problems:\n${problems.join("\n")}`);
    console.log("Password reset and email code E2E passed.");
    failed = false;
  } finally {
    await stop(failed);
    smtp.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
