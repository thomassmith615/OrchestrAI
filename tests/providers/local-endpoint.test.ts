import { describe, expect, it } from "vitest";
import { proposeCommand } from "../../src/engine/commands/propose.js";
import { providerAddCommand } from "../../src/engine/commands/provider-add.js";
import { resolveConfig } from "../../src/core/config/index.js";
import { openaiProvider, ProviderError } from "../../src/providers/index.js";
import { isLocalEndpoint, needsCredential } from "../../src/providers/types.js";
import { fakeContext, fakeFileSystem, fakeHosts, fakeHttp, fakeProcess } from "../support/fakes.js";

/**
 * A local runtime such as Ollama speaks the OpenAI chat format and needs no
 * key. Asking for one sent people inventing a value, and a configured key was
 * sent to localhost for nothing.
 */
const OK = JSON.stringify({
  model: "qwen3.5:4b",
  choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 3, completion_tokens: 1 },
});
const request = { system: "s", messages: [{ role: "user" as const, content: "hi" }], maxTokens: 8 };

describe("local endpoints", () => {
  it("recognises loopback hosts and nothing else", () => {
    expect(isLocalEndpoint("http://localhost:11434/v1")).toBe(true);
    expect(isLocalEndpoint("http://127.0.0.1:8080/v1")).toBe(true);
    expect(isLocalEndpoint("http://[::1]:11434/v1")).toBe(true);
    expect(isLocalEndpoint("https://api.openai.com/v1")).toBe(false);
    expect(isLocalEndpoint("http://localhost.example.com/v1")).toBe(false);
    expect(isLocalEndpoint("not a url")).toBe(false);
  });

  it("needs no key at a local endpoint, and still needs one elsewhere", () => {
    expect(needsCredential(openaiProvider, "http://localhost:11434/v1")).toBe(false);
    expect(needsCredential(openaiProvider, null)).toBe(true);
    expect(needsCredential(openaiProvider, "https://openrouter.ai/api/v1")).toBe(true);
  });

  it("calls a local endpoint without a key and without an authorization header", async () => {
    const http = fakeHttp({ body: OK });
    const provider = openaiProvider.create({ env: {}, http, model: "qwen3.5:4b", baseUrl: "http://localhost:11434/v1" });

    expect((await provider.complete(request)).text).toBe("ok");
    expect(http.requests[0]?.headers["authorization"]).toBeUndefined();
  });

  it("still refuses a remote endpoint without a key", async () => {
    const provider = openaiProvider.create({ env: {}, http: fakeHttp({ body: OK }), model: null, baseUrl: null });
    await expect(provider.complete(request)).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("provider add --base-url", () => {
  const CONFIG = "/repo/orchestrai.config.json";
  const setup = (
    options: Record<string, unknown>,
  ): { fs: ReturnType<typeof fakeFileSystem>; context: ReturnType<typeof fakeContext> } => {
    const fs = fakeFileSystem({ "/repo/.git/HEAD": "", [CONFIG]: JSON.stringify({ provider: "mock" }) });
    const context = fakeContext({
      workspace: { root: "/repo", stateDir: "/repo/.orchestrai", configPath: CONFIG, initialized: true },
      args: ["openai"],
      options,
      hosts: fakeHosts({ fs }),
      config: resolveConfig({ configPath: CONFIG, fs, env: {} }),
    });
    return { fs, context };
  };

  it("saves the endpoint, so later commands use it", async () => {
    const { fs, context } = setup({ model: "qwen3.5:4b", baseUrl: "http://localhost:11434/v1" });
    const result = await providerAddCommand.execute(context);

    expect(JSON.parse(fs.readFile(CONFIG))).toMatchObject({ provider: "openai", model: "qwen3.5:4b", baseUrl: "http://localhost:11434/v1" });
    expect(result.report?.notes).toEqual([]);
    expect(result.report?.fields).toContainEqual(expect.objectContaining({ label: "Credential", value: "none needed (local endpoint)", status: "pass" }));
  });

  it("rejects something that is not an http(s) URL", async () => {
    const { context } = setup({ baseUrl: "localhost:11434" });
    await expect(providerAddCommand.execute(context)).rejects.toMatchObject({ code: "provider.base_url" });
  });
});

describe("propose with a reply that is not in the change format", () => {
  it("keeps the reply and says where", async () => {
    const CONFIG = "/repo/orchestrai.config.json";
    const reply = "Here is the change:\n<<<FILE src/a.ts\nexport const a = 2;\n";
    const fs = fakeFileSystem({
      "/repo/.git/HEAD": "",
      "/repo/.orchestrai/.gitignore": "cache/",
      "/repo/package.json": JSON.stringify({ scripts: { test: "vitest run" } }),
      "/repo/src/a.ts": "export const a = 1;\n",
      [CONFIG]: JSON.stringify({ provider: "openai", model: "qwen3.5:4b", baseUrl: "http://localhost:11434/v1" }),
    });
    const http = fakeHttp({
      body: JSON.stringify({ model: "qwen3.5:4b", choices: [{ message: { content: reply }, finish_reason: "stop" }], usage: {} }),
    });
    const context = fakeContext({
      workspace: { root: "/repo", stateDir: "/repo/.orchestrai", configPath: CONFIG, initialized: true },
      args: ["change a"],
      options: {},
      hosts: fakeHosts({ fs, http, proc: fakeProcess({}, { "git status": { stdout: "# branch.head main" } }) }),
      config: resolveConfig({ configPath: CONFIG, fs, env: {} }),
    });

    const error = await proposeCommand.execute(context).then(
      () => null,
      (e: unknown) => e as { code: string; hint: string },
    );

    expect(error?.code).toBe("proposal.unparsable");
    expect(error?.hint).toMatch(/kept at \.orchestrai[\\/]unparsed[\\/]\d+\.txt/);
    const kept = [...fs.files.keys()].find((path) => path.includes("/unparsed/"));
    expect(kept && fs.readFile(kept)).toBe(reply);
  });
});
