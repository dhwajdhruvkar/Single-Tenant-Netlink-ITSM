import { createRequire } from "node:module";
import { join } from "node:path";

// Command-line tools for tests to start as `process.execPath <script> ...args`. Spawning "npx" directly fails on Windows
// (it is npx.cmd, which needs a shell); running the tool's own script with Node works the same on every platform.
const resolve = createRequire(join(process.cwd(), "package.json")).resolve;
export const PRISMA_CLI = resolve("prisma/build/index.js");
export const TSX_CLI = resolve("tsx/cli");
