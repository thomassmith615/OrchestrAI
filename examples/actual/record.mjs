// Records a real OrchestrAI session on Actual Budget at the commit before its
// Quarterly custom-report interval was merged (7caedc7c4).
// usage: ANTHROPIC_API_KEY=... ORCH_CLI=.../dist/cli/main.js node record.mjs <repo dir> <out.json>
// The key is read from the environment and scrubbed from every recorded line.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const [, , repoArg, outPath] = process.argv;
const repo = realpathSync(repoArg);
const key = process.env.ANTHROPIC_API_KEY;
const cli = process.env.ORCH_CLI;
if (!key || !cli) throw new Error("ANTHROPIC_API_KEY and ORCH_CLI must be set");
const bin = join(repo, "..", "bin");
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "orch"), `#!/usr/bin/env bash\nexec node "${cli}" "$@"\n`, { mode: 0o755 });

const toPosix = (p) => p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/");
const env = { ...process.env, PATH: `${bin};${process.env.PATH}`, NO_COLOR: "1", FORCE_COLOR: "0",
  GIT_AUTHOR_NAME: "Demo", GIT_AUTHOR_EMAIL: "demo@example.invalid", GIT_COMMITTER_NAME: "Demo", GIT_COMMITTER_EMAIL: "demo@example.invalid" };
delete env.OPENAI_API_KEY;
const scrubs = [[key, "[key]"], [repo, "~/actual"], [toPosix(repo), "~/actual"], [repo.replace(/\\/g, "/"), "~/actual"], [repo.replace(/\\/g, "\\\\"), "~/actual"], [homedir(), "~"], [toPosix(homedir()), "~"], [homedir().replace(/\\/g, "/"), "~"]];
const scrub = (t) => scrubs.reduce((s, [a, b]) => s.split(a).join(b), t).replace(/\r\n/g, "\n").replace(/\x1b\[[0-9;]*m/g, "");

const steps = [];
function run(cmd, record = true) {
  const t0 = Date.now();
  const r = spawnSync("bash.exe", ["-c", `${cmd} 2>&1`], { cwd: repo, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const step = { cmd, out: scrub(r.stdout ?? "").replace(/\s+$/, ""), code: r.status ?? 1, ms: Date.now() - t0 };
  if (record) {
    steps.push(step);
    process.stdout.write(`$ ${cmd}\n${step.out.slice(-3000)}\n[exit ${step.code}, ${(step.ms / 1000).toFixed(1)} s]\n\n`);
    writeFileSync(outPath, `${JSON.stringify({ recordedAt: new Date().toISOString(), model: "claude-fable-5-2", repo: "Actual Budget at the commit before 7caedc7c4", steps }, null, 2)}\n`);
  }
  return step;
}

// Not recorded: start from the pristine checkout (ignored files such as node_modules stay).
for (const p of [".orchestrai", "orchestrai.config.json"]) rmSync(join(repo, p), { recursive: true, force: true });
run("git reset -q --hard 7caedc7c4~1 && git clean -qfd && git status --porcelain", false);

const TASK =
  "In custom reports the Interval dropdown has Daily, Weekly, Monthly and Yearly. Add Quarterly, so a report can show totals per quarter, labelled like Q3 '26. " +
  "The graph, the table, the start and end pickers and clicking through to the transactions should all work by quarter.";

run("git log --oneline -1");
run("git ls-files | wc -l && git ls-files '*.ts' '*.tsx' | xargs cat | wc -l");
run("orch init");
run(`sed -i -e 's/"contextBudget": 100000/"contextBudget": 300000/' -e 's/"requestTimeout": 120/"requestTimeout": 900/' -e 's|"testCommand": null|"testCommand": "yarn workspace @actual-app/web test"|' -e 's|"lintCommand": null|"lintCommand": "yarn oxfmt --check packages/desktop-client/src packages/loot-core/src"|' orchestrai.config.json && grep -E 'Budget|Timeout|Command' orchestrai.config.json`);
run("orch provider add anthropic --model claude-fable-5-2");
run("git add -A && git commit -qm 'orchestrai: init' && git log --oneline -1");
run(`orch context "${TASK}"`);
const proposed = run(`orch propose --max-tokens 96000 "${TASK}"`);
if (proposed.code !== 0) { console.log("propose failed; stopping"); process.exit(1); }
run("git status --short   # staged in .orchestrai/; the source is untouched");
run("orch propose show");
const applied = run("orch propose apply");
run("git diff --stat");
run(`git show --stat --format="The maintainers' version, %h (%ad): %s" --date=short 7caedc7c4 -- packages ':!*.test.ts'`);
if (applied.code === 0) run(`git commit -qam "Add a Quarterly interval to custom reports" && git log --oneline -2`);
run("orch history");
console.log(`wrote ${outPath} (${steps.length} steps, applied: ${applied.code === 0})`);
