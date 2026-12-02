// @vitest-environment node
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PRISMA_CLI, TSX_CLI } from "../../support/cli";

// The integration and browser suites start these tools before anything else; this catches a launch that only works on one platform.
describe("test command-line tools", () => {
  it.each([["prisma", PRISMA_CLI, /prisma/i], ["tsx", TSX_CLI, /tsx v\d/]])("%s starts through Node without a shell", (_name, script, expected) => {
    expect(execFileSync(process.execPath, [script, "--version"], { encoding: "utf8", timeout: 60_000 })).toMatch(expected);
  }, 70_000);
});
