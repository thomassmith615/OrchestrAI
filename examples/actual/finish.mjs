// Continues the recorded Actual session from its post-apply state with local commands only.
// usage: ORCH_CLI=... node finish.mjs <repo> <in.json> <out.json>
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const [, , repoArg, inPath, outPath] = process.argv;
const repo = realpathSync(repoArg);
const session = JSON.parse(readFileSync(inPath, "utf8"));
const bin = join(repo, "..", "bin");
const toPosix = (p) => p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, "/");
const env = { ...process.env, PATH: `${bin};${process.env.PATH}`, NO_COLOR: "1", FORCE_COLOR: "0",
  GIT_AUTHOR_NAME: "Demo", GIT_AUTHOR_EMAIL: "demo@example.invalid", GIT_COMMITTER_NAME: "Demo", GIT_COMMITTER_EMAIL: "demo@example.invalid" };
delete env.ANTHROPIC_API_KEY;
const scrubs = [[repo, "~/actual"], [toPosix(repo), "~/actual"], [repo.replace(/\\/g, "/"), "~/actual"], [homedir(), "~"], [toPosix(homedir()), "~"], [homedir().replace(/\\/g, "/"), "~"]];
const scrub = (t) => scrubs.reduce((s, [a, b]) => s.split(a).join(b), t).replace(/\r\n/g, "\n").replace(/\x1b\[[0-9;]*m/g, "");
const run = (cmd) => {
  const t0 = Date.now();
  const r = spawnSync("bash.exe", ["-c", `${cmd} 2>&1`], { cwd: repo, env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const step = { cmd, out: scrub(r.stdout ?? "").replace(/\s+$/, ""), code: r.status ?? 1, ms: Date.now() - t0 };
  process.stdout.write(`$ ${cmd}\n${step.out.slice(-2500)}\n[exit ${step.code}, ${(step.ms / 1000).toFixed(1)} s]\n\n`);
  return step;
};
// Keep everything through `git diff --stat`; the rest is re-run here.
const cut = session.steps.findIndex((s) => s.cmd.startsWith("git show --stat"));
const steps = session.steps.slice(0, cut);
const flagged = [
  "packages/desktop-client/src/components/reports/overview.scss",
  "packages/desktop-client/src/data/customThemeCatalog.json",
  "packages/desktop-client/src/data/news.json",
  "packages/desktop-client/src/fonts.scss",
  "packages/loot-core/src/mocks/files/default-budget-template/metadata.json",
  "packages/loot-core/src/platform/client/connection/README.md",
  "packages/loot-core/src/platform/server/connection/README.md",
  "packages/loot-core/src/server/tests/mockData.json",
];
steps.push(run(`git status --short -- ${flagged.join(" ")}; echo "changed by this proposal: $(git status --short -- ${flagged.join(" ")} | wc -l) of ${flagged.length}"`));
steps.push(run(`sed -i 's|"lintCommand": ".*"|"lintCommand": "yarn oxfmt --check packages/*/src/**/*.ts packages/*/src/**/*.tsx"|' orchestrai.config.json && grep lintCommand orchestrai.config.json`));
steps.push(run("orch test"));
steps.push(run("yarn workspace @actual-app/core vitest run src/shared/months.quarterly.test.ts 2>&1 | grep -E 'Test Files|Tests |FAIL|✓|×' | head -12"));
steps.push(run(`git show --stat --format="The maintainers' version, %h (%ad): %s" --date=short 7caedc7c4 -- packages ':!*.test.ts'`));
steps.push(run(`git add -A packages && git commit -qm "Add a Quarterly interval to custom reports" && git log --oneline -2`));
steps.push(run("orch history"));
writeFileSync(outPath, `${JSON.stringify({ ...session, applied: true, steps }, null, 2)}\n`);
console.log(`wrote ${outPath}: ${steps.length} steps`);
