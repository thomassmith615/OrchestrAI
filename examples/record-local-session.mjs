#!/usr/bin/env node
/**
 * Records a real OrchestrAI session against a local model, for replay.
 *
 *   node examples/record-local-session.mjs <out.json> [model]
 *
 * Copies examples/invoice/ into a throwaway git repository, points OrchestrAI
 * at Ollama on this machine (no key, no network beyond localhost), asks for a
 * small feature, and reviews and applies it. When the project's own checks
 * fail, it reverts with `git checkout .` and proposes again with one line of
 * feedback, as a developer would, up to four attempts. Every command's
 * output, exit code and wall-clock time is written to <out.json> exactly as it
 * happened, except that local paths are replaced with ~/invoice.
 *
 * Needs Node 20.11+, git, bash, a built OrchestrAI (npm run build), and Ollama
 * serving the model (default qwen3.5:4b).
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [, , outPath, model = "qwen3.5:4b"] = process.argv;
if (!outPath) {
  console.error("usage: node examples/record-local-session.mjs <out.json> [model]");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, "..", "dist", "cli", "main.js");
const repo = realpathSync(mkdtempSync(join(tmpdir(), "orch-session-")));
cpSync(join(here, "invoice"), repo, { recursive: true });

// `orch` on PATH for the session, as `npm link` would put it.
const bin = join(repo, "..", `${repo.split(/[\\/]/).pop()}-bin`);
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "orch"), `#!/usr/bin/env bash\nexec node "${cli.replace(/\\/g, "/")}" "$@"\n`, { mode: 0o755 });

const bash = process.platform === "win32" ? "bash.exe" : "bash";
const toPosix = (p) => (process.platform === "win32" ? p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/") : p);
const env = {
  ...process.env,
  PATH: `${bin}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
  GIT_AUTHOR_NAME: "Demo",
  GIT_AUTHOR_EMAIL: "demo@example.invalid",
  GIT_COMMITTER_NAME: "Demo",
  GIT_COMMITTER_EMAIL: "demo@example.invalid",
  NO_COLOR: "1",
};
// No cloud keys in the session: the point is that none is needed.
delete env.OPENAI_API_KEY;
delete env.ANTHROPIC_API_KEY;

/** Replaces this machine's paths, in any spelling, with ~/invoice or ~. */
const scrubs = [repo, toPosix(repo), repo.replace(/\\/g, "\\\\"), repo.replace(/\\/g, "/")]
  .map((p) => [p, "~/invoice"])
  .concat([[homedir(), "~"], [toPosix(homedir()), "~"], [homedir().replace(/\\/g, "\\\\"), "~"]]);
const scrub = (text) => scrubs.reduce((t, [from, to]) => t.split(from).join(to), text).replace(/\r\n/g, "\n");

const steps = [];
function run(cmd, { record = true } = {}) {
  const started = Date.now();
  const result = spawnSync(bash, ["-c", `${cmd} 2>&1`], { cwd: repo, env, encoding: "utf8" });
  const step = {
    cmd,
    out: scrub(result.stdout ?? "").replace(/\s+$/, ""),
    code: result.status ?? 1,
    ms: Date.now() - started,
  };
  if (record) {
    steps.push(step);
    process.stdout.write(`$ ${cmd}\n${step.out}\n[exit ${step.code}, ${(step.ms / 1000).toFixed(1)} s]\n\n`);
  }
  return step;
}

// Setup, not recorded: a repository with one commit.
run("git init -q -b main && git add -A && git commit -qm 'invoice: subtotal and total'", { record: false });

const TASK =
  "Add an optional discount code to total(). SAVE10 takes 10% off the subtotal before tax; an unknown code throws a RangeError. Add tests for both.";
const FEEDBACK = [
  "Assert the error with assert.throws(fn, RangeError).",
  "Assert the error with assert.throws(fn, RangeError), and compute expected totals in integer cents.",
];

run("git log --oneline");
run("orch init");
run(`orch provider add openai --model ${model} --base-url http://localhost:11434/v1`);
run("git add -A && git commit -qm 'orchestrai: init' && git log --oneline -1");

let applied = false;
for (let attempt = 0; attempt < 4 && !applied; attempt++) {
  const task = attempt === 0 ? TASK : `${TASK} ${FEEDBACK[Math.min(attempt, FEEDBACK.length) - 1]}`;
  const proposed = run(`orch propose "${task}"`);
  if (proposed.code !== 0) continue; // refused (unparsable): ask again
  run("git status --short   # the proposal is staged; the tree is untouched");
  run("orch propose show");
  const result = run("orch propose apply");
  if (result.code === 0) {
    applied = true;
  } else if (result.code === 3) {
    run("git checkout .   # a failed check: undo, then ask again");
  }
}

if (applied) {
  run("npm test --silent 2>&1 | grep -E '^# (tests|pass|fail)'");
  run("git commit -qam 'invoice: SAVE10 discount code' && git log --oneline");
}
run("orch history");

writeFileSync(
  outPath,
  `${JSON.stringify({ recordedAt: new Date().toISOString(), model, endpoint: "http://localhost:11434/v1", applied, steps }, null, 2)}\n`,
);
console.log(`wrote ${outPath} (${steps.length} commands, applied: ${applied})`);
// Replies the model got wrong are worth reading: keep them beside the recording.
const unparsed = join(repo, ".orchestrai", "unparsed");
if (existsSync(unparsed)) cpSync(unparsed, `${outPath}.unparsed`, { recursive: true });
rmSync(repo, { recursive: true, force: true });
rmSync(bin, { recursive: true, force: true });
