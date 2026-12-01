# Orchestraᵢ

[![CI](https://github.com/thomassmith615/OrchestrAI/actions/workflows/ci.yml/badge.svg)](https://github.com/thomassmith615/OrchestrAI/actions/workflows/ci.yml)

A command-line workflow engine for AI-assisted changes to a code repository. A
model proposes a change; Orchestraᵢ stages it without touching the working
tree, shows the diff, and on the developer's approval writes it and runs the
project's own checks. Nothing is ever committed for you.

It is not a model, an IDE, or a coding assistant, and it does not read personal
data. The always-on, personal-data direction that was explored on the `homeOS`
branch continued as a separate project, Harbor; this repository is the CLI.

**Status.** Version 1: the twelve milestones in [docs/ROADMAP.md](docs/ROADMAP.md)
are implemented, with a CI workflow on Ubuntu. Providers: Anthropic, any
OpenAI-compatible endpoint, and a deterministic offline mock.

## A real session with a local model

`examples/record-local-session.mjs` runs OrchestrAI for real against a model on
this machine (qwen3.5:4b through Ollama: no key, nothing leaves localhost) on a
throwaway copy of `examples/invoice/`, and records every command, its output,
exit code and time. Abridged, from the session the portfolio replays:

```
$ orch provider add openai --model qwen3.5:4b --base-url http://localhost:11434/v1
Credential:  PASS  none needed (local endpoint)

$ orch propose "Add an optional discount code to total(). SAVE10 takes 10% off
  the subtotal before tax; an unknown code throws a RangeError. Add tests for both."
Changes:   2 files, +44 -32                               [exit 0, 7.9 s]
$ git status --short                       # staged, not written: nothing to show
$ orch propose apply
lint:      PASS  npm run lint
test:      FAIL  npm test                  # the model used assert.rejects on a sync call
1 gates failed. The tree was clean before this, so `git checkout .` reverts it.
$ git checkout .

$ orch propose "... Assert the error with assert.throws(fn, RangeError)."
$ orch propose apply
test:      FAIL  npm test                  # ReferenceError: it shadowed subtotal()
$ git checkout .

$ orch propose "... and compute expected totals in integer cents."
$ orch propose apply
lint:      PASS  npm run lint
test:      PASS  npm test                  # 5 of 5
$ git commit -qam 'invoice: SAVE10 discount code'

$ orch history
Spend:     3 calls, 6682 tokens, $0.00 (3 unpriced)
```

A small local model is a fair test of the approval boundary: it is often
wrong, and nothing it wrote reached a commit until the project's own tests
passed. It is also nondeterministic. This is the sixth of six recordings: the
first two surfaced defects now fixed (below), and three made after the fixes
ended without a passing change in four attempts.

## A real feature in a large repository

`examples/actual/record.mjs` records OrchestrAI with `claude-fable-5-2` on
[Actual](https://github.com/actualbudget/actual), the open source budgeting app
(4,465 files, about 327,000 lines of TypeScript), checked out at the commit
before its maintainers added a Quarterly interval to custom reports
(`7caedc7c4`). The request is plain English, with no file names or search terms:

```
orch propose --max-tokens 96000 "In custom reports the Interval dropdown has Daily, Weekly, Monthly and Yearly. Add Quarterly, ..."
```

- `orch context` ranks every file by the request's rarest words and packs 56
  into a 300,000-token budget, leaving about 3,300 out.
- The model's first reply names 10 files it has not seen and declines to guess.
  OrchestrAI fetches them and asks once more; the second reply changes 9 files
  and adds 2 test files.
- `apply` runs typecheck, lint and the web app's tests. Lint fails on 8 style
  and data files the change never touched; narrowed to TypeScript, `orch test`
  passes everything.
- The maintainers' version changed 12 files, 7 of them the same.

`examples/actual/finish.mjs` runs the local steps after `apply`. Both read
`ANTHROPIC_API_KEY` and `ORCH_CLI` from the environment and scrub the key and
local paths from the recording.
## Example: propose, review, decide (offline)

`examples/offline-loop.sh` runs the whole loop in a throwaway repository with the
mock provider: no key, no network, no cost.

```
$ orch propose "add a marker file"
Proposal:  26113000025
Status:    open
Changes:   1 files, +3 -0
create  MOCK.md  +3 -0
[exit 0]                       # the working tree is unchanged

$ orch propose show
+++ b/MOCK.md
@@ -0,0 +1,3 @@
+# Mock proposal
...

$ orch propose reject          # declined: status rejected, nothing written
[exit 0]

$ orch propose "add a marker file"
$ orch propose apply           # approved: written, then the project's checks run
Written:    1 files
typecheck:  INFO  no command configured
lint:       INFO  no command configured
test:       PASS  npm test (779ms)
[exit 0]
```

With `--failing`, the sample project's test breaks once the file exists:

```
test:       FAIL  npm test
1 gates failed. The tree was clean before this, so `git checkout .` reverts it.
[exit 3]
```

A further `apply` while that change is uncommitted is refused with exit 4.

## Quick start

Node.js 20.11 or newer.

```bash
npm ci
npm run build
bash examples/offline-loop.sh             # the loop above
bash examples/offline-loop.sh --failing   # the failing-check variant
```

To use it on a repository of your own:

```bash
npm link                      # puts `orch` on PATH
cd /path/to/your/repo
orch init && orch doctor
orch provider add mock        # or anthropic, with ANTHROPIC_API_KEY set
orch propose "<task>"
```

With a local model instead, and no key:

```bash
ollama pull qwen3.5:4b
orch provider add openai --model qwen3.5:4b --base-url http://localhost:11434/v1
node examples/record-local-session.mjs session.json   # the recorded session above
```

## How it works

```mermaid
flowchart TD
  task["orch propose &lt;task&gt;"] --> ctx["Context pack<br/>repo scan, memory, token budget"]
  ctx --> model["Provider<br/>mock, Anthropic, OpenAI-compatible"]
  model --> staged["Proposal staged in .orchestrai/proposals/<br/>working tree untouched"]
  staged --> review["Developer: orch propose show"]
  review -->|reject| rejected["Marked rejected<br/>nothing written, exit 0"]
  review -->|apply| clean{"Working tree clean?"}
  clean -->|no| refuse["Refused, exit 4"]
  clean -->|yes| write["Files written"]
  write --> gates{"typecheck, lint, test<br/>from the project's toolchain"}
  gates -->|pass| ok["exit 0<br/>developer commits"]
  gates -->|fail| fail["exit 3<br/>files left; git checkout . undoes"]
```

The approval boundary is the gap between `propose` and `apply`: the model's
output is data in `.orchestrai/` until a person runs `apply`, and the clean-tree
precondition is what makes `git checkout .` a complete undo afterwards. The
engine is surface agnostic: commands are neutral definitions in `src/engine`,
and the CLI, the read-only dashboard, and any future surface share one
registry. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the layer map,
[docs/CLI.md](docs/CLI.md) the command contract and exit codes, and
[docs/CHARTER.md](docs/CHARTER.md) the principles the rest follows.

## Verification

On Windows 10, Node 22, branch `rc/portfolio-prep`:

| Check | Result |
| --- | --- |
| `npm run verify` (typecheck, lint, test, build) | passes; 393 tests |
| `node examples/record-local-session.mjs` against qwen3.5:4b in Ollama | a real propose, two failing gates, revert, a passing apply; recording above |
| `examples/actual/record.mjs` with claude-fable-5-2 on Actual | a 9-file feature from a plain request; typecheck, lint (TypeScript) and 1,420 web tests pass |
| `bash examples/offline-loop.sh` | exit codes 0, 0, 0, 0, 0, 2, 0, 0, 0, 4 as described above |
| `bash examples/offline-loop.sh --failing` | the same, with exit 3 from the failing test gate |

Before this branch the suite had 78 failures on Windows, and three Windows
defects in the product: local plugins could not load, every npm-based gate
failed without running, and `apply` refused to run straight after `propose`
on any platform. All three are fixed with regression tests. CI covers Ubuntu
only.

Recording real sessions against a local model found five more defects, each
fixed with a regression test:

- The OpenAI-compatible provider demanded `OPENAI_API_KEY` even at a local
  endpoint, and the documented `orch config --set baseUrl=...` changed nothing
  past that one command, so the next request went to api.openai.com.
  `provider add --base-url` now saves the endpoint, and a local one needs no key.
- The context sent to the model included `.orchestrai/`: earlier proposals,
  rejected and failed ones too, packed as if they were project source. Every
  retry showed the model its own wrong code, and prompts grew until a small
  context window overflowed.
- `apply` counted the untracked `orchestrai.config.json` that `init` creates
  as uncommitted work, so the first apply on a fresh setup exited 4.
- A reply that broke the change format was discarded. It is now kept under
  `.orchestrai/unparsed/` and the error says where.
- Closing markers written as `<<<FILE` (a common small-model slip) and CRLF
  line endings failed the whole proposal; both are accepted.

Not verified here: the Anthropic and OpenAI providers against live endpoints,
which need keys.

## Limitations

- The change protocol replaces whole files. Line counts in a proposal summary
  are the old and new file lengths, not a diff stat.
- Gates run whatever the detected toolchain offers. A project with no
  typecheck or lint script gets those reported as not configured, not as
  passing.
- A failing gate leaves the applied files in place; undoing is `git checkout .`
  by design rather than an automatic rollback.
- The npm name `orchestrai` belongs to an unrelated package, so `orch update`,
  which looks that name up, cannot say anything true about this project, and
  `npm publish` would collide. On this machine it reports that the registry
  could not be reached. A scoped name would resolve both.

## Command reference

The `orch` CLI is interface number one. The engine underneath it is surface
agnostic: commands are neutral definitions in `src/engine`, and a dashboard,
REST API, MCP server, or editor extension consumes the same registry without
touching command code. See [docs/CLI.md](docs/CLI.md).

Available today:

| Command | Description |
| --- | --- |
| `orch build` | Execute the configured build pipeline |
| `orch config` | Show the resolved configuration and the source of each value |
| `orch context [focus]` | Show what would be sent to a provider, and what would be dropped |
| `orch dashboard` | Serve a read-only local dashboard |
| `orch doctor` | Run diagnostic checks on the repository configuration |
| `orch history` | Display engineering history and completed milestones |
| `orch info` | Show the current Orchestrai environment |
| `orch init` | Initialize Orchestrai inside an existing repository |
| `orch memory [query]` | Inspect project memory |
| `orch memory add <title>` | Record a decision, constraint, or note |
| `orch memory compact` | Rewrite memory, dropping damaged and duplicated records |
| `orch memory verify` | Check project memory for damaged or duplicated records |
| `orch milestone` | Execute the workflow for the current milestone |
| `orch next` | Determine the next milestone and prepare the engineering workflow |
| `orch plugins` | List configured plugins and the permissions they request |
| `orch propose <task>` | Ask the provider for a change, staged for review. Writes nothing. |
| `orch propose apply [id]` | Write a proposal to the working tree and run the gates |
| `orch propose list` | List change proposals, newest first |
| `orch propose reject [id]` | Mark a proposal rejected without applying it |
| `orch propose show [id]` | Show a proposal's full diff |
| `orch provider add <name>` | Select and configure an AI provider |
| `orch providers` | Display available AI providers and whether they are usable |
| `orch review [focus]` | Generate an engineering summary for human review |
| `orch roadmap` | Display the roadmap and milestone progression |
| `orch status` | Show repository health, toolchain, and configured provider |
| `orch test` | Execute all configured validation (typecheck, lint, test) |
| `orch update` | Report whether a newer Orchestrai has been published |
| `orch --version` | Print the version |
| `orch --help` | List available commands |

Every command is implemented; see [docs/CLI.md](docs/CLI.md) for the contract.

Every command accepts `--json`, `--verbose`, `--quiet`, `--cwd <path>`, and
`--set key=value`, and returns a documented exit code.

## Getting a repository ready

```bash
cd /path/to/your/repo
orch init      # writes orchestrai.config.json and .orchestrai/
orch doctor    # verifies the setup
orch config    # shows what resolved and from where
```

Settings resolve through defaults, then `orchestrai.config.json`, then
`ORCH_*` environment variables, then `--set`. Credentials are read from the
environment and never written to the config file.

```bash
export ANTHROPIC_API_KEY=...
orch provider add anthropic
orch providers --verify        # opt in, makes one small live request
```

The `mock` provider is deterministic and offline: `orch provider add mock`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run build` | Compile `src` to `dist` |
| `npm run typecheck` | Type check sources and tests without emitting |
| `npm run lint` | ESLint with type aware rules |
| `npm test` | Vitest suite |
| `npm run verify` | Full Definition of Done gate |

`./scripts/dump-context.sh > context.md` writes a ~27 kB summary of the
repository (roadmap, architecture, decisions, command surface, core contracts)
for handing to someone who has not seen it.

## Layout

```
src/core/     errors and exit codes, logging, injectable hosts, config, workspace
src/providers/  one file per provider behind a single interface, plus registry
src/repo/     scanner, gitignore evaluation, toolchain detection, git state
src/gates/    gate execution against the detected toolchain, result persistence
src/context/  relevance ranking, token budgeting, context assembly
src/prompts/  versioned .md templates, typed interpolation, registry
src/proposals/ change parsing, staging, diffing, application. The write path.
src/workflow/ roadmap parsing, step contract, execution, run log
src/memory/   append-only records, ranked retrieval, usage ledger
src/plugins/  plugin contract, loading, granted capabilities
src/dashboard/ read-only snapshot and renderer
src/engine/   command contract and registry, the interface every surface uses
src/cli/      commander adaptation, rendering, context building. No logic.
tests/        vitest suite, mirrors src structure
docs/         charter, CLI contract, architecture, roadmap, decision records
```

## Adding a command

Write a `CommandDefinition` in `src/engine/commands/`, register it in
`src/engine/index.ts`. Return a `CommandResult` with a `data` payload and a
`report`. Declare what the command needs via `requires` and the surface enforces
it. Rendering, `--json`, preconditions, and exit codes are already handled.

## Contributing rules

1. One milestone per commit.
2. `npm run verify` must pass before a milestone is considered complete.
3. Architectural decisions are recorded in `docs/adr`.
