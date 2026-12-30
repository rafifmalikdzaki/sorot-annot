import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "dist-pages");

console.log("Building @sorot/site and @sorot/web for GitHub Pages...");
execSync("pnpm --filter @sorot/site build", { cwd: root, stdio: "inherit" });
execSync("pnpm --filter @sorot/web build", { cwd: root, stdio: "inherit" });

if (existsSync(outDir)) {
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

// Copy static landing page (/, /en/) to dist-pages/
cpSync(resolve(root, "apps/site/dist"), outDir, { recursive: true });
// Copy static browser-only Sorot app to dist-pages/app/
cpSync(resolve(root, "apps/web/dist"), resolve(outDir, "app"), { recursive: true });
// Disable Jekyll so _assets and .well-known are served verbatim on GitHub Pages
writeFileSync(resolve(outDir, ".nojekyll"), "");

console.log(`GitHub Pages bundle ready at ${outDir}`);
console.log("  /      -> Landing page (ID)");
console.log("  /en/   -> Landing page (EN)");
console.log("  /app/  -> Live browser-only Sorot web app");
