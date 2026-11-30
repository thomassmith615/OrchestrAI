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

## Example: propose, review, decide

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
| `npm run verify` (typecheck, lint, test, build) | passes; 381 tests |
| `bash examples/offline-loop.sh` | exit codes 0, 0, 0, 0, 0, 2, 0, 0, 0, 4 as described above |
| `bash examples/offline-loop.sh --failing` | the same, with exit 3 from the failing test gate |

Before this branch the suite had 78 failures on Windows, and three Windows
defects in the product: local plugins could not load, every npm-based gate
failed without running, and `apply` refused to run straight after `propose`
on any platform. All three are fixed with regression tests. CI covers Ubuntu
only.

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
