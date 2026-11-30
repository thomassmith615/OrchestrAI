import { describe, expect, it } from "vitest";
import { nodeProcessHost } from "../../src/core/hosts.js";

/**
 * The real process host, which every other test replaces with a fake. These
 * spawn actual processes, so they are kept to what the host itself decides.
 */
describe("nodeProcessHost", () => {
  it("runs an executable directly and reports its exit code", () => {
    const result = nodeProcessHost.run(process.execPath, ["-e", "process.exit(3)"], process.cwd());

    expect(result.ok).toBe(false);
    expect(result.code).toBe(3);
  });

  // npm is a `.cmd` shim on Windows. Before the cmd.exe retry, every npm-based
  // gate failed there without running, with no exit code at all.
  it.runIf(process.platform === "win32")("runs npm on Windows", () => {
    const result = nodeProcessHost.run("npm", ["--version"], process.cwd());

    expect(result.ok).toBe(true);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
