#!/usr/bin/env node
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve as resolvePath } from "node:path";

register(new URL("./ts-loader.mjs", import.meta.url));

// Keep process.argv[1] pointing to cli.ts so cli.ts's entrypoint check triggers cleanly
const cliPath = resolvePath(fileURLToPath(new URL("../src/cli.ts", import.meta.url)));
process.argv[1] = cliPath;
await import(pathToFileURL(cliPath).href);
