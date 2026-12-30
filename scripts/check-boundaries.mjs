import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

const CORE_FORBIDDEN_IMPORTS = [
  /^react(\/|$)/,
  /^react-dom(\/|$)/,
  /^dexie(\/|$)/,
  /^pg(\/|$)/,
  /^hono(\/|$)/,
  /^node:(sqlite|http|https|net|fs|child_process)(\/|$)/,
  /^@sorot\/store-/
];

const CORE_FORBIDDEN_GLOBALS = [
  /\bwindow\./,
  /\bdocument\./,
  /\bnavigator\./,
  /\blocalStorage\b/,
  /\bsessionStorage\b/,
  /\bindexedDB\b/,
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/
];

const GLOBAL_FORBIDDEN_CODE = [
  /\beval\s*\(/,
  /\bnew\s+Function\s*\(/,
  /\bdangerouslySetInnerHTML\b/
];

const LAYER_RULES = {
  core: new Set(["core"]),
  template: new Set(["template", "core"]),
  format: new Set(["format", "core", "template"]),
  schema: new Set(["schema", "core", "template"]),
  quality: new Set(["quality", "core"]),
  i18n: new Set(["i18n", "core"]),
  metrics: new Set(["metrics", "core"]),
  sources: new Set(["sources", "core", "format", "schema"]),
  destinations: new Set(["destinations", "core", "format"]),
  "store-contract": new Set(["store-contract", "core", "format"]),
  "store-browser": new Set(["store-browser", "core", "store-contract"]),
  "store-server": new Set(["store-server", "core", "store-contract"])
};

function walkFiles(dir, exts) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "coverage") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

const IMPORT_RE = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;
const errors = [];

const packagesDir = join(ROOT, "packages");
if (existsSync(packagesDir)) {
  for (const pkgName of readdirSync(packagesDir)) {
    const pkgPath = join(packagesDir, pkgName);
    if (!statSync(pkgPath).isDirectory()) continue;

    const allowedLayers = LAYER_RULES[pkgName];
    const files = walkFiles(join(pkgPath, "src"), [".ts", ".tsx"]);

    for (const file of files) {
      const rel = relative(ROOT, file);
      const src = readFileSync(file, "utf8");

      for (const rx of GLOBAL_FORBIDDEN_CODE) {
        if (rx.test(src)) {
          errors.push(`${rel}: forbidden construct matching ${rx}`);
        }
      }

      if (pkgName === "core") {
        for (const rx of CORE_FORBIDDEN_GLOBALS) {
          if (rx.test(src)) {
            errors.push(`${rel}: forbidden DOM/network/eval usage matching ${rx}`);
          }
        }
      }

      let match;
      while ((match = IMPORT_RE.exec(src)) !== null) {
        const spec = match[1];
        if (!spec) continue;

        if (pkgName === "core") {
          for (const rx of CORE_FORBIDDEN_IMPORTS) {
            if (rx.test(spec)) {
              errors.push(`${rel}: packages/core cannot import "${spec}"`);
            }
          }
        }

        if (spec.startsWith("@sorot/") && allowedLayers) {
          const target = spec.slice("@sorot/".length).split("/")[0];
          if (!allowedLayers.has(target)) {
            errors.push(`${rel}: layer "${pkgName}" cannot import "@sorot/${target}"`);
          }
        }
      }
    }
  }
}

// Check apps/web/src for forbidden eval/innerHTML, architecture layering, and raw JSX prose strings
const webSrcDir = join(ROOT, "apps/web/src");
if (existsSync(webSrcDir)) {
  for (const file of walkFiles(webSrcDir, [".ts", ".tsx"])) {
    const rel = relative(ROOT, file);
    const src = readFileSync(file, "utf8");

    for (const rx of GLOBAL_FORBIDDEN_CODE) {
      if (rx.test(src)) {
        errors.push(`${rel}: forbidden construct matching ${rx}`);
      }
    }

    // Raw text check inside JSX tags: match >...letters...< avoiding code/types/comments
    if (file.endsWith(".tsx")) {
      const stripped = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "")
        .replace(/\{[\s\S]*?\}/g, "{}");
      const rawTextRe = />\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ,.!?'":;\-()]{2,})\s*</g;
      let m;
      while ((m = rawTextRe.exec(stripped)) !== null) {
        const candidate = m[1].trim();
        // Ignore pure punctuation or technical tokens like "Sorot", "ID", "EN", "CSV", "JSON", "OCR", "PDF", "3D"
        if (/^(Sorot|ID|EN|CSV|TSV|JSON|JSONL|OCR|PDF|3D|CER|WER|IoU|F1|OK|AI|A|B)$/.test(candidate)) {
          continue;
        }
        // Ignore TypeScript generics like Promise<void> or Record<string, unknown>
        if (/^(string|number|boolean|void|unknown|never|null|undefined|true|false)$/.test(candidate)) {
          continue;
        }
        errors.push(`${rel}: raw JSX text "${candidate}" must live in packages/i18n locales`);
      }
    }
  }
}

// Check apps/server/src for forbidden eval/dangerouslySetInnerHTML
const serverSrcDir = join(ROOT, "apps/server/src");
if (existsSync(serverSrcDir)) {
  for (const file of walkFiles(serverSrcDir, [".ts"])) {
    const rel = relative(ROOT, file);
    const src = readFileSync(file, "utf8");
    for (const rx of GLOBAL_FORBIDDEN_CODE) {
      if (rx.test(src)) {
        errors.push(`${rel}: forbidden construct matching ${rx}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error("Boundary/guard check failed:");
  for (const e of errors) console.error("  -", e);
  process.exit(1);
}
console.log("Boundary/guard check passed.");
