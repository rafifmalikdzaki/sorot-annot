// Builds .vercel/output (Vercel Build Output API v3): static web app + one bundled Node function.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, ".vercel/output");
const fn = resolve(out, "functions/api.func");

execSync("pnpm --filter @sorot/web build", { cwd: root, stdio: "inherit" });

// What every visitor downloads before seeing anything. Heavy, rarely used screens belong in lazy().
const BUDGET_KB = 200;
const dist = resolve(root, "apps/web/dist");
const entry = /src="\.\/(assets\/[^"]+\.js)"/.exec(readFileSync(resolve(dist, "index.html"), "utf8"))?.[1];
const entryKb = gzipSync(readFileSync(resolve(dist, entry))).length / 1024;
if (entryKb > BUDGET_KB) throw new Error(`First-load JavaScript is ${entryKb.toFixed(0)} KB gzipped; the budget is ${BUDGET_KB} KB.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync(resolve(root, "apps/web/dist"), resolve(out, "static"), {
  recursive: true,
  filter: (src) => !src.endsWith(".map")
});

const requireFromWeb = createRequire(resolve(root, "apps/web/package.json"));
const { build } = await import(pathToFileURL(requireFromWeb.resolve("vite")).href);
await build({
  root: resolve(root, "apps/server"),
  configFile: false,
  logLevel: "warn",
  ssr: { noExternal: true, external: ["pg-native"] },
  build: {
    ssr: resolve(root, "apps/server/src/vercel.ts"),
    outDir: fn,
    emptyOutDir: false,
    target: "node22",
    rollupOptions: { output: { entryFileNames: "index.mjs", format: "es" } }
  }
});

writeFileSync(
  resolve(fn, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 300,
      // Run next to the database, for example lhr1 for a database in London.
      ...(process.env.SOROT_VERCEL_REGION ? { regions: [process.env.SOROT_VERCEL_REGION] } : {})
    },
    null,
    2
  )
);
writeFileSync(resolve(fn, "package.json"), JSON.stringify({ type: "module" }));

// Static files bypass the Hono app, so its security headers are repeated here.
const headers = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://huggingface.co https://datasets-server.huggingface.co https://*.hf.co; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
};
writeFileSync(
  resolve(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "/api(?:/.*)?", dest: "/api" },
        { src: "/.*", headers, continue: true },
        { src: "/assets/.*", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
        { handle: "filesystem" },
        { src: "/.*", dest: "/index.html" }
      ]
    },
    null,
    2
  )
);
console.log(`Vercel output ready at ${out}`);
