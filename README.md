# Codebase Guardian

Semantic code index + automated validation hooks for **TypeScript and Python** codebases. Install once, works on any project you open in Claude Code.

Guardian indexes your codebase's functions, types, documentation, and call graph into a searchable SQLite database backed by FTS5 keyword search and vector embeddings. A PreToolUse hook validates every edit for code quality — DRY enforcement, documentation completeness (JSDoc for TypeScript, docstrings for Python), pattern consistency, and README compliance — using headless Claude with the full semantic index as context. Python is a fully supported second language, not TypeScript-with-a-different-extension: it has its own extractor, deterministic checks (`ruff` + `pydoclint`), and prompt, and never touches JSDoc or the TS tag convention.

## Why

Claude Code is exceptionally good at writing code — but it has no memory of what already exists in your codebase. Without enforcement, this leads to predictable problems:

- **Duplicate code everywhere.** Claude writes a new `formatCurrency()` function because it doesn't know you already have one in `utils/formatting.ts`. Multiply this across hundreds of edits and your codebase fills with redundant implementations that diverge over time.
- **Documentation rot.** Claude modifies a function's behavior but doesn't update the JSDoc. Or it creates new functions with no documentation at all. The codebase becomes progressively harder to understand — for both humans and AI.
- **Pattern drift.** Your `controllers/` directory follows a specific pattern, documented in its README. Claude doesn't read the README before writing a new controller, so it invents its own approach. Now you have two patterns where you should have one.
- **Invisible blast radius.** Claude changes a utility function's signature without knowing that 15 other functions depend on it. The change compiles but breaks assumptions downstream.

These aren't hypothetical — they're the actual failure modes observed during months of daily Claude Code usage on a production codebase. Traditional code review catches them, but only after the code is already written and committed. By then, the duplicate has callers, the undocumented function has dependents, and cleaning up is 10x harder than preventing the problem.

Codebase Guardian solves this by **validating every edit at write-time**, before it lands. A semantic index gives the validator full context about what already exists, and headless Claude applies judgment about whether the edit is a legitimate new capability or a quality violation. Bad edits get blocked with specific, actionable feedback — and Claude sees that feedback and fixes the issues automatically.

## How It Works

```
┌─────────────────────────────────────────────────────────────┐
│  Claude Code Session                                        │
│                                                             │
│  Developer asks Claude to edit code                         │
│       │                                                     │
│       ▼                                                     │
│  Edit/Write tool call                                       │
│       │                                                     │
│       ▼                                                     │
│  ┌─────────────────────────────────────────┐                │
│  │  PreToolUse Hook (pre-edit-validation)  │                │
│  │                                         │                │
│  │  1. Extract functions from edit         │                │
│  │  2. Check JSDoc locally (fast)          │                │
│  │  3. Query code index for context:       │                │
│  │     - Similar existing functions (DRY)  │                │
│  │     - Directory patterns & README       │                │
│  │     - Callers (blast radius)            │                │
│  │     - Relevant project documentation    │                │
│  │     - Similar inline comments           │                │
│  │  4. Validate via headless Claude        │                │
│  │  5. Allow, deny, or allow with          │                │
│  │     non-blocking suggestions            │                │
│  └─────────────────────────────────────────┘                │
│       │                                                     │
│       ▼                                                     │
│  ┌──────────┐     ┌──────────────────────┐                  │
│  │ MCP Tools │────▶│  code-quality.db     │                  │
│  │ (search,  │     │  (SQLite + FTS5 +    │                  │
│  │  callers, │     │   vector embeddings) │                  │
│  │  impact)  │     └──────────────────────┘                  │
│  └──────────┘                                               │
└─────────────────────────────────────────────────────────────┘
```

## Installation

Codebase Guardian is a **Claude Code plugin**, installed from its self-hosted marketplace.

### Prerequisites

- **Node.js >= 18** on your `PATH` (the plugin builds its native engine on first use)
- **A C/C++ build toolchain** to compile `better-sqlite3`: Xcode Command Line Tools on macOS (`xcode-select --install`), or `build-essential` + `python3` on Linux
- **macOS or Linux** — the first-run bootstrap is a bash script; on Windows, run under WSL
- **Claude Code**

### Install

In Claude Code:

```
/plugin marketplace add armueller/codebase-guardian
/plugin install codebase-guardian@codebase-guardian
```

On the **first session after install**, the plugin builds its engine in the background: it installs ~550MB of native dependencies (`onnxruntime`, `better-sqlite3`) and compiles TypeScript into the plugin's data directory. This takes a few minutes and happens only once (and again after an update that changes dependencies). **Until it finishes, edits are allowed through unvalidated** — validation and the MCP tools activate automatically once the build completes.

After that, the guardian is active on **every project** you open in Claude Code. No per-project setup needed. Skills are available as `/codebase-guardian:audit`, `/codebase-guardian:hook-audit`, `/codebase-guardian:review-suggestions`, `/codebase-guardian:pr-audit`, `/codebase-guardian:pr-walkthrough`, and `/codebase-guardian:pr-tour`.

### Update

```
/plugin update codebase-guardian@codebase-guardian
```

### Uninstall

```
/plugin uninstall codebase-guardian@codebase-guardian
```

This removes the plugin, its hook, and its MCP server, along with the plugin's data directory (indexes, logs, built engine). Pass `--keep-data` to preserve it.

### Migrating from the old shell install

Earlier versions installed via `install.sh` — a user-level hook in `~/.claude/settings.json`, an MCP server registered with `claude mcp add`, skills copied into `~/.claude/skills/`, and data under `~/.codebase-guardian/`. If you're coming from that, do this once:

1. **Remove the shell install** so it doesn't double-register with the plugin (two hooks validating every edit, two MCP servers):
   ```bash
   # remove the guardian PreToolUse hook from ~/.claude/settings.json (back it up first)
   jq 'if .hooks.PreToolUse then .hooks.PreToolUse |= map(select(.hooks | all(.command | contains("codebase-guardian") | not))) else . end' \
     ~/.claude/settings.json > /tmp/s.json && mv /tmp/s.json ~/.claude/settings.json
   claude mcp remove codebase-guardian --scope user
   rm -rf ~/.claude/skills/audit ~/.claude/skills/hook-audit ~/.claude/skills/review-suggestions
   ```
2. **Install the plugin** (see [Install](#install) above).
3. **Re-index each project.** The plugin keeps its data in the plugin data directory (`${CLAUDE_PLUGIN_DATA}`), **not** `~/.codebase-guardian/`, so your old indexes are orphaned. Until a project is re-indexed there, the hook finds no index and **fails open (no validation)**. In each project you want guarded, ask Claude to run the **`rebuild_index`** MCP tool (or `npm run build-index`). Once you're satisfied, `~/.codebase-guardian/` can be deleted.

## Getting Started

### 1. Build the Index

Open any TypeScript or Python project in Claude Code and use the MCP tool:

```
Use the rebuild_index tool to build the code index
```

The index also rebuilds automatically as you edit, and can be rebuilt any time by asking Claude to run the `rebuild_index` MCP tool (useful after a git merge or branch switch, which can leave the index stale).

The index scans your source files and documentation in two phases:

- **Phase 1:** Scans TypeScript files for JSDoc-annotated functions (Tier 1), and documentation files for structured docs (Tier 3). Generates vector embeddings for semantic search.
- **Phase 2:** Uses the TypeScript compiler API to discover exported functions not covered by JSDoc (Tier 2) and extracts the call graph (who calls what).

Python files are indexed alongside TypeScript via a stdlib-`ast` extractor (`guardian_py`): module/class/function definitions with docstrings and `Domain:`/`Tags:`/`Layer:` metadata, plus cross-file call edges (Jedi). Source and call-graph queries are language-scoped, so a TypeScript function never surfaces as "similar" to a Python edit and vice versa.

### 2. Make Edits

Once the index is built, every `Edit` and `Write` operation is automatically validated by the hook. The hook:

- **Allows** edits that pass all quality checks
- **Denies** edits with specific, actionable violation messages (Claude will see the feedback and fix the issues)
- **Allows with suggestions** when there are non-blocking improvement opportunities (logged to `.guardian/suggestions.md` in your project for later review)
- **Fails open** if the hook encounters an error or times out — your edits are never permanently blocked

### 3. Review Suggestions

Non-blocking suggestions accumulate in your project at `.guardian/suggestions.md`. Review them with:

```
/review-suggestions
```

## File Locations

### User-Level (shared across all projects)

Guardian stores its data in the plugin's persistent data dir, `${CLAUDE_PLUGIN_DATA}` — on disk, `~/.claude/plugins/data/codebase-guardian-codebase-guardian/`:

```
~/.claude/plugins/data/codebase-guardian-codebase-guardian/
├── app/                             # Built engine (dist/ + node_modules), rebuilt by the SessionStart bootstrap
├── indexes/{project-hash}/          # Per-project SQLite databases
│   └── code-quality.db             #   FTS5 + vector embeddings + call graph
├── logs/{project-hash}/             # Per-project validation logs
│   └── validation-debug.log        #   Every hook invocation with timing
├── metrics.db                       # Durable cross-project decision metrics
├── .build-stamp                     # Marks a successful engine build
└── projects.json                    # Maps project hashes to names/paths
```

The plugin's own files (manifest, `hooks/`, `skills/`, `scripts/`) install read-only under `~/.claude/plugins/cache/{marketplace}/codebase-guardian/{version}/`. Hooks and the MCP server are registered by the plugin itself (`hooks/hooks.json`, `.mcp.json`) — not in `~/.claude/settings.json` or `~/.claude.json`.

### Per-Project (in your repo)

```
your-project/
├── .guardian/
│   └── suggestions.md               # Non-blocking suggestions from the validation hook
└── guardian.config.json              # Optional per-project configuration overrides
```

## MCP Tools

| Tool | Description |
|------|-------------|
| `search` | Hybrid keyword (40%) + semantic (60%) search across functions, types, and documentation |
| `callers` | Find all direct callers of a function (reverse call graph) |
| `callees` | Find all direct dependencies of a function (forward call graph) |
| `impact` | Analyze blast radius — BFS traversal up the caller graph to find all affected functions |
| `index_status` | Index health: function counts by tier, domain/tag/layer counts, stale file count |
| `rebuild_index` | Full re-scan of source files, documentation, call graph, and embeddings |
| `list_domains` | List all business domains with function counts |
| `list_tags` | List tags with usage counts, optionally filtered by domain |
| `list_systemlayers` | List architectural layers (Business Logic, UI Helper, Data Layer, etc.) |
| `search_comments` | FTS5 search over inline comments within function bodies |
| `search_doc_sections` | FTS5 search over documentation sections by heading |
| `metrics` | Report the guardian's durable allow/deny metrics (rates, outcomes, deny categories, per-project, timing) over an optional window/project |

### The Three Index Tiers

1. **Tier 1 (JSDoc)** — Functions with complete JSDoc annotations. Highest quality: name, description, domains, tags, system layers, side effects, call signatures. This is what the validation hook enforces.
2. **Tier 2 (Exports)** — Exported functions discovered by the TypeScript compiler but lacking JSDoc. Minimal metadata (name + file path). The `/audit` skill identifies these as coverage gaps.
3. **Tier 3 (Documentation)** — Markdown files (READMEs, architecture docs, pattern guides) parsed into heading-level sections for granular search.

## Skills (Slash Commands)

| Command | Description |
|---------|-------------|
| `/audit` | Scan the codebase for JSDoc coverage — reports coverage %, per-directory breakdown, top gaps. Offers to generate JSDoc stubs. |
| `/hook-audit` | Analyze validation hook performance — allow/deny/error rates, timing distributions, false positive detection. |
| `/review-suggestions` | Review and apply accumulated non-blocking suggestions from `.guardian/suggestions.md`. |
| `/pr-audit <PR#>` | Comprehensive pre-merge PR audit — Guardian-driven duplicate/impact/doc/pattern analysis plus your project's own checklists, run by a fresh subagent and posted as a marker comment. Language-agnostic (TypeScript + Python). Tailor it per project — see [PR Audit Setup](#pr-audit-setup). |
| `/pr-walkthrough <PR#>` | A reviewer's companion (not a second audit): pins the true before-state, separates mechanical churn from real behavior change, slices the diff into vertical behaviors, and walks you through each one — then drafts and posts your review. Ask "walk me through this function" or "line by line" at any point for a plain explanation of one function. See [PR Walkthrough Setup](#pr-walkthrough-setup). |
| `/pr-tour <PR#>` | Same analysis as /pr-walkthrough, delivered inside your own Neovim: each behavior as a tour along its execution path, from the entry point to the result, in real files (full LSP), with before/after side by side where the code changed, short notes pinned to lines and a plain explanation on every stop. You navigate and ask questions in the Claude pane. Put the cursor in a function and ask "walk me through this function" (explained in sections) or "line by line"; "put that in the tour" pins it as notes, and "make that a PR comment" drafts it as inline comments for the next reviewer, posted only if you approve. `/pr-tour step` tours one step of work in progress against a snapshot from before that step; `/pr-tour feature <what>` tours existing code. See [PR Tour Setup](#pr-tour-setup). |

## Validation Hook

The PreToolUse hook fires on every `Edit` and `Write` operation. It skips non-source files (markdown, JSON, config, test files, etc.) and validates TypeScript and Python source changes — dispatching `.py` edits to a self-contained Python path (its own extractor, `ruff`/`pydoclint` checks, and prompt) and everything else to the TypeScript path.

### What It Checks (in priority order)

#### 1. DRY — Don't Repeat Yourself (PRIMARY)

The most important check. The semantic code index exists specifically to prevent duplicate code.

- Searches FTS5 for functions with similar names/descriptions
- Compares inline comments against the comment index for step-level duplication
- If an existing function does the same thing → **hard deny** with a specific recommendation ("Use `existingFunc()` from `path/to/file.ts` instead")

#### 2. JSDoc Completeness (CRITICAL)

Every function must have complete JSDoc. See [JSDoc Standards](#jsdoc-standards) below for the full tag specification.

- Functions missing JSDoc entirely → **hard deny**
- Functions with incomplete JSDoc (missing required tags) → **hard deny**
- Types/interfaces/enums missing at least `@what` → **hard deny**

#### 3. JSDoc Accuracy (CRITICAL for modified functions)

Stale documentation is worse than no documentation. When a function is modified:

- `@what` must describe what the code does now, not what it used to do
- `@param` tags must match current parameter names and types
- `@returns` must match the current return type
- `@sideeffects` must reflect current side effects

#### 4. Inline Comment Quality (IMPORTANT)

Inline comments are indexed for sub-function-level DRY detection. They must be descriptive enough for search:

- Comments under 20 characters describing nothing useful → **deny** (e.g., `// Parse JSON`, `// Update`)
- Good: `// Parse decompressed string as typed JSON object`
- Section headers and end-of-line clarifications are more lenient

#### 5. Pattern Consistency (IMPORTANT)

New code should follow conventions established in its directory:

- Naming conventions (camelCase functions in a camelCase directory)
- Domain coherence (a trading helper shouldn't have `@domain "authentication"`)
- System layer alignment (a UI helper in a data layer directory)
- Side effect profile (introducing side effects in a pure-function directory)

#### 6. README Compliance (IMPORTANT)

If the directory has a README indexed in Tier 3, edits must follow its documented rules. Additionally, project-wide documentation (best practices, pattern guides) matched by domain/tag overlap is surfaced to the validator.

#### 7. Blast Radius Awareness (INFORMATIONAL)

For modified functions, the hook surfaces callers from the call graph. This is informational — it only denies if the change clearly breaks callers (signature changes, removed exports).

### Session Continuity

When the hook denies an edit, it stores the headless Claude session ID. On the next attempt for the same file, it resumes the session with `--resume` — the validator already has full context from the previous attempt and only needs the updated code. This makes retries faster and more accurate.

### Fail-Open Design

The hook is designed to never permanently block work:

- If the code index database doesn't exist → **allow** (fail-open)
- If headless Claude times out (120s) → **allow** (fail-open)
- If any error occurs during validation → **allow** (fail-open)
- If the edit is a duplicate resubmission after denial → **deny** instantly (cached, no AI call)

## Search Hint

A second, non-blocking `PreToolUse` hook nudges Claude toward the semantic `search` MCP tool when it searches the codebase with grep-family tools — the `Grep`/`Glob` tools **and** `rg`/`grep -r`/`git grep`/`find -name`/`fd`/etc. run through `Bash`. grep finds exact strings; `search` (hybrid FTS5 + embeddings) finds code by concept, which is what you want before writing something new (DRY).

It never blocks or slows a search — it injects a one-line reminder via `additionalContext` and gets out of the way. To keep it from nagging:

- **Throttled per session:** nudges on the first grep, then stays quiet until ~10 grep searches happen *without* a semantic search in between (keyed by session id, so it survives context compaction). Using `search` resets the counter.
- **Intelligent Bash matching:** it fires on real codebase searches but skips pipe filters (`ps aux | grep node`), single-file greps, and non-search `find` (`find -delete`).
- **Gated:** no nudge unless the project actually has an index for `search` to query.
- **Rebuild reminder:** when many files have landed since the index was last built, the nudge also suggests `rebuild_index`.

Tune or disable it per project via the `searchHint` block in `guardian.config.json` (`enabled`, `rearmAfter`, `stalenessThreshold`).

## JSDoc Standards

Every exported function must have complete JSDoc with ALL of these tags:

```typescript
/**
 * @what Brief description of what the function does
 * @how Technical details of how it accomplishes the task
 * @why Business/architectural reason why this function exists
 *
 * @param {type} name Description of each parameter
 * @returns {type} Description of return value (required even for void)
 *
 * @sideeffects "None" if pure, or list side effects (API calls, state mutations, DB writes, file I/O)
 * @systemlayer One of: UI Helper, Business Logic, Data Layer, API, Validation, Utility, Controller, Model, etc.
 * @domain Business domain(s), comma-separated (e.g., "options-trading, calculations")
 * @tags Minimum 3 comma-separated searchable keywords (5 preferred for discoverability)
 */
```

### Example

```typescript
/**
 * @what Calculates the weighted average cost basis across all tax lots
 * @how Divides total invested capital by total shares, applying wash sale adjustments
 *   for lots flagged by the wash sale detection algorithm
 * @why Required for accurate P&L reporting and tax lot accounting — the cost basis
 *   determines realized gain/loss when positions are closed
 *
 * @param {TaxLot[]} lots Array of tax lots to average
 * @param {boolean} includeWashSales Whether to include wash sale adjustments
 * @returns {number} Weighted average cost basis per share
 *
 * @sideeffects None
 * @systemlayer Business Logic
 * @domain portfolio, cost-basis, tax-lots
 * @tags cost-basis, weighted-average, wash-sale, tax-lots, portfolio-calculation
 */
export function calculateWeightedCostBasis(
  lots: TaxLot[],
  includeWashSales: boolean
): number {
  // ...
}
```

### Types, Interfaces, and Enums

Types have relaxed requirements compared to functions:

- `@what` — **Required.** Brief description of what the type represents.
- `@domain` — Recommended for discoverability.
- `@tags` — Minimum 2 searchable keywords recommended.
- `@how`, `@why`, `@param`, `@returns`, `@sideeffects` — Not required for types.

### Inline Comments Best Practices

Inline comments within function bodies are indexed for step-level DRY detection. Write them so someone searching the comment index for a concept would find relevant matches:

- **Good:** `// Calculate fee-adjusted net proceeds by subtracting platform and exchange fees from gross`
- **Good:** `// Group options contracts by underlying ticker for consolidated P&L display`
- **Bad:** `// Calculate` (too short, not searchable)
- **Bad:** `// Loop through items` (describes syntax, not intent)
- **OK:** `// --- Revenue Calculations ---` (section headers are organizational, treated leniently)
- **OK:** `const rate = 0.005; // 0.5% per transaction` (end-of-line clarifications are fine)

## Configuration

### Per-Project Config (optional)

Create `guardian.config.json` at your project root to override auto-detection:

```json
{
  "sourceDirectories": ["src", "lib"],
  "docsDirectories": ["docs"],
  "excludeDirectories": ["web/data", "generated"],
  "fileExtensions": [".ts", ".tsx", ".py"],
  "tsconfig": "web/tsconfig.json",
  "jsdoc": {
    "requiredTags": ["what", "how", "why", "sideeffects", "systemlayer", "domain", "tags"],
    "minTags": 3,
    "minCommentLength": 5
  }
}
```

All fields are optional. The config is re-read on every `rebuild_index`, so changes take effect without restarting anything.

**`tsconfig`** — path to your tsconfig, relative to the project root. Set it when the TypeScript app lives in a sub-folder and there is no `tsconfig.json` at the root. One tsconfig per project is supported.

| Situation | What the TypeScript call graph does |
|---|---|
| `tsconfig` set to a file inside the project | Uses it |
| `tsconfig` not set, `<root>/tsconfig.json` exists | Uses the root one |
| No tsconfig at all | Builds with compiler defaults and reports `degraded`: calls through path aliases (`~/…`, `@/…`) cannot be resolved, so those call edges are missing from `callers`/`callees`/`impact` |
| The tsconfig loads with errors (for example it `extends` a file that is missing) | Builds, and reports `degraded` with the error |
| The tsconfig is solution-style (`references`, and no `paths` of its own) | Builds, and reports `degraded`: point `tsconfig` at the referenced file that holds the settings, such as `tsconfig.app.json` |
| `tsconfig` is set but wrong (missing, a folder, outside the project, not a string, or it cannot be parsed) | The rebuild does not start. Guardian never falls back to a different file |

**`excludeDirectories`** — extra folders to leave out of the index. They apply to the indexer and to both call graphs. Your entries are **added to** the default list, which always applies: `node_modules`, `dist`, `.claude`, `cdk.out`, `build`, `__snapshots__`, `.next`, `.turbo`, `coverage`, `.venv`, `__pycache__`, `.pytest_cache`, `site-packages`, `.mypy_cache`, `.ruff_cache`. You only list what is specific to your project, and a default cannot be removed.

- An entry with no slash (`generated`) matches a folder of that name at any depth.
- An entry with a slash (`web/data`, or `./data` for a top-level folder only) matches that one path, relative to the project root.
- Patterns are not supported: an entry containing `*` or `?` is a configuration error.
- A folder you name in `sourceDirectories` is always walked, even if its own name is on the list.
- Other dot-folders are not excluded by default. If a generated folder such as `.svelte-kit`, `.nuxt` or `.react-router` sits under a source directory, add it here.

> **Upgrading from 0.8.2 or earlier:** `excludeDirectories` used to be read and ignored. From 0.8.3 your entries are honoured, on top of the defaults that already applied, so an upgrade can only skip more folders, never fewer.

**Configuration errors stop the rebuild.** `rebuild_index` checks the configuration before it clears anything. If `guardian.config.json` is not valid JSON, a field has the wrong shape (a list field that is not a list of strings, a `fileExtensions` entry without its dot, a `jsdoc` or `searchHint` setting of the wrong type), or `tsconfig` is wrong, the result reads **Index Rebuild Not Started**, lists each problem, and the existing index is left as it was. The edit hook is not affected: it keeps working, using the default for any setting it could not read.

Without a config file, Guardian auto-detects:

- **Source directories** from the folders named in the tsconfig's `include` patterns (relative to the tsconfig's folder; entries that are files, such as `vite.config.ts`, are ignored), falling back to `src/`, `app/`, `lib/`, `packages/` in that folder
- **Docs directories** by checking for `docs/`, `doc/`, `documentation/`
- **Project root** via `git rev-parse --show-toplevel`
- **Project name** from `package.json`

> **Mixed TypeScript + Python repos:** source-directory auto-detection is driven by the tsconfig, so Python packages living **outside** the TypeScript roots (e.g. an `ml/` directory) are not scanned automatically. Add them explicitly: `"sourceDirectories": ["app", "ml"]`. When a rebuild indexes no Python at all but finds Python files elsewhere in the project, it says so and reports indexing as `degraded`. `.py` is enabled by default in `fileExtensions`. Python test files are always skipped. `.venv/`, `__pycache__/` and `site-packages/` are on the default `excludeDirectories` list, so they are always skipped.

### Reading the Rebuild Result

`rebuild_index` (and `npm run build-index`) first checks the configuration, then runs five phases and reports each one: clear the old index, index code and docs, TypeScript call graph, Python call graph, validation cache. One phase failing does not stop the others.

| Status | Meaning |
|---|---|
| `ok` | Ran and did everything |
| `degraded` | Ran, with every limitation stated next to it. For indexing: a configured source or docs directory does not exist or cannot be read, a folder could not be read, no code files were found, Python files could not be indexed (for example the Python interpreter is missing), or the project's Python sits outside the source directories. For the TypeScript call graph: no tsconfig, one that loaded with errors, or a solution-style one. For the Python call graph: it could not run although the project has Python |
| `failed` | Did not complete; the reason is stated. Counts that phase would have produced read `not run` |
| `skipped` | Not run because clearing or indexing failed, and the call graphs depend on it |

The heading tells you which of three things happened:

- **Index Rebuild Complete** — every phase is `ok`.
- **Index Rebuild Finished With Problems** — the index was rebuilt, and at least one phase is `degraded`, `failed` or `skipped`.
- **Index Rebuild Not Started** — the configuration has errors; nothing was changed.

The tool call is an error when the rebuild did not start or when clearing or indexing itself failed. The CLI exits non-zero when the rebuild did not start or any phase failed. `index_status` repeats the per-phase outcome of the last rebuild that ran, so a degraded index stays visible afterwards.

### PR Audit Setup

The `/pr-audit` skill runs a comprehensive, language-agnostic pre-merge audit of a PR — duplicate detection, blast-radius/impact analysis, documentation alignment, pattern compliance, and staff-level synthesis, all driven by the Guardian index — and dispatches a **fresh subagent** to do it (no implementation memory to short-circuit the checks). It works out of the box with defaults; two optional **committed** files under `.guardian/` tailor it to your project.

**`.guardian/pr-audit.config.json`** — structured knobs the audit reads:

```json
{
  "version": 1,
  "baseline": { "typecheck": "npx tsc --noEmit", "lint": null, "test": "npm test" },
  "docDirs": ["docs"],
  "staffReview": { "minDiffLinesForFullPass": 100 },
  "impact": { "depth": 2 },
  "suggestionStaging": { "filePath": ".guardian/suggestions.md", "clearAfterAudit": true },
  "marker": { "commentMarker": "<!-- pr-audit:v1 -->", "ciCheckJob": null },
  "deferredBugProtocol": { "require": true, "tracker": { "type": "github", "repo": "owner/repo" } },
  "plan": { "vaultDir": "~/path/to/implementation/plans" },
  "checklistsFile": ".guardian/pr-audit.checklists.md"
}
```

- **`baseline`** — commands the audit runs to *empirically* verify the PR (it never trusts the PR description's claims about type-check/lint/tests). Set any to `null` to skip it.
- **`docDirs`** — where your architecture/pattern/best-practice docs live (used for documentation-alignment checks against changed code).
- **`marker.ciCheckJob`** — name of an optional CI job that enforces the marker comment's presence; leave `null` if you don't have one. The comment is always posted regardless.
- **`deferredBugProtocol.tracker`** — where a deferred 🔴 BUG gets filed. `{ "type": "github", "repo": "owner/repo" }` files via `gh issue create`; `{ "type": "jira", "projectPrefix": "ABC", "urlTemplate": "https://you.atlassian.net/browse/{key}" }` files via `acli`. Omit the whole `deferredBugProtocol` block to skip tracker enforcement. The legacy `{ "requireGitHubIssue": true, "repo": "..." }` shape is still honored.
- **`plan.vaultDir`** — where implementation plans live (for plan-vs-code cross-reference); omit to skip that phase. Use a repo-relative path if plans are committed (`docs/plans`). If your plans live in a personal notes vault, that is a *per-developer* setting — put it in `pr-audit.local.json` instead, or you will point the whole team at your home directory.

All fields are optional — omit the file entirely to run with defaults.

**`.guardian/pr-audit.checklists.md`** — free-form prose domain checks the audit runs against your diff (project invariants, business rules, per-area checklists). Each item states the severity to assign on failure; findings still require concrete evidence. See this repo's own [`.guardian/pr-audit.checklists.md`](.guardian/pr-audit.checklists.md) for a worked example — it encodes Guardian's own fail-open / hook-output / boundary invariants as auditable items.

**Commit both files.** Guardian ignores runtime output under `.guardian/` but whitelists the committed config — mirror this in your `.gitignore`:

```gitignore
.guardian/*
!.guardian/pr-audit.config.json
!.guardian/pr-audit.checklists.md
!.guardian/pr-walkthrough.config.json
!.guardian/pr-walkthrough.checklists.md
```

> **The trailing `/*` matters.** Ignoring `.guardian` (no slash) excludes the *directory*, and git will not descend into an excluded directory — so the `!` negations below it can never take effect and your shared config silently stays untracked. If your project already has a bare `.guardian` rule, this is the fix.

**Run it:** `/pr-audit <PR#>` (or `/pr-audit` for the current branch's PR). The skill rebuilds the index if indexed files changed, dispatches the audit subagent through all phases, and posts (and later updates) a marker comment on the PR. It is language-agnostic — the same skill audits TypeScript and Python PRs, reasoning about documentation via Guardian's normalized metadata rather than language-specific tags.

### PR Walkthrough Setup

`/pr-audit` produces findings. `/pr-walkthrough` produces **understanding** — it is a companion for the human reviewer, not a second audit.

It exists because PRs have grown large and increasingly machine-authored, which makes them hard to hold in your head. An audit hands you a verdict to trust or re-derive; that is not review. The walkthrough pins the true before-state, proves which files are mechanical churn and which carry behavior, slices the diff into vertical behaviors, and walks you through each one — real code, full control flow, one slice at a time — then drafts and posts your review.

Unlike `/pr-audit`, it runs **inline** rather than in a subagent: the dialogue with you is the deliverable, and a subagent cannot be interrupted or argued with. Subagents are used only for the read-only classification fan-out.

Two optional committed files tailor it, same pattern as the audit:

- **`.guardian/pr-walkthrough.config.json`** — prior-artifact markers to ingest and adjudicate (so it does not re-derive your audit's findings), doc dirs, issue tracker, checklists path. See [`templates/pr-walkthrough.config.json`](templates/pr-walkthrough.config.json).
- **`.guardian/pr-walkthrough.checklists.md`** — stack-specific blind-spot checks. The skill ships a generic taxonomy of what each *kind* of change tends to hide (renames hide referential problems, extractions hide widened preconditions, permission bypasses hide compound effects); this file holds your stack's concrete instantiations.

### Committed config vs per-developer overrides

Both skills read an optional **`*.local.json`** beside the committed config, shallow-merged over it and never committed — it falls under the project's normal `.guardian/*` ignore rule.

**The committed file describes the project. The local file describes the developer.** Where you keep your review notes, or your implementation plans, is not a project decision: a committed value silently points the whole team at one person's home directory. See [`templates/pr-walkthrough.local.example.json`](templates/pr-walkthrough.local.example.json).

| Setting | Belongs in |
| --- | --- |
| `priorArtifacts`, `docDirs`, `checklistsFile`, `issueTracker`, `baseline`, `marker` | committed config |
| `recordDestination`, `notesPath` | `pr-walkthrough.local.json` |
| `plan.vaultDir` | committed if plans are in-repo; `pr-audit.local.json` if they live in a personal vault |

Both skills flag a personal-looking path found in a committed config, and neither guesses a destination when none is set.

**Run it:** `/pr-walkthrough <PR#>`.

### PR Tour Setup

`/pr-tour <PR#>` runs the same analysis as `/pr-walkthrough` but walks you through each behavior **inside your own Neovim**. Claude checks out the PR head and the merge-base as two git worktrees, so the before pane and the after pane are both real files with go-to-definition, references and hover. Each behavior arrives as a tour along its execution path: it starts where a user or caller starts, and each stop is the next hop down the call chain, including code the PR didn't change. Changed hops show before and after side by side. Every stop has short notes pinned to the lines they describe and a plain explanation of how control got there, what the code does, why it's shaped that way, and what changed. You move with `]s` / `[s`, step through a stop's notes with `]n` / `[n`, press `gL` for the stop's explanation, and ask questions in the Claude pane — Claude reads where your cursor and selection are.

**Requirements:** Neovim ≥ 0.10, `perl` (preinstalled on macOS and most Linux), and a terminal where you can put Claude and Neovim side by side (kitty, tmux, WezTerm, …).

**Install the Neovim plugin** (it ships inside the Guardian plugin's built copy). With LazyVim, add `~/.config/nvim/lua/plugins/pr-tour.lua`:

```lua
return {
  {
    dir = vim.fn.expand("~/.claude/plugins/data/codebase-guardian-codebase-guardian/app/nvim"),
    name = "pr-tour",
    opts = {}, -- keys = { next = "]s", prev = "[s", more = "gL", next_note = "]n", prev_note = "[n" }
  },
}
```

The path exists after your first Claude Code session with the plugin installed (the SessionStart bootstrap builds it). Plain lazy.nvim takes the same spec. Without a plugin manager, add the directory to your runtimepath in `init.lua`:

```lua
vim.opt.rtp:append(vim.fn.expand("~/.claude/plugins/data/codebase-guardian-codebase-guardian/app/nvim"))
```

`setup()` is optional: the plugin runs it with the defaults on first use. Call `require("pr-tour").setup({ keys = { ... } })` only to change keys. 

Every color is a highlight group you can override; each is defined with `default = true`, so a setting in your colorscheme or config wins.

| Group | Colors | Default link |
|---|---|---|
| `PrTourNote` | an explanation note (`◀ ...`) | `DiagnosticVirtualTextInfo` |
| `PrTourNoteSign` | the `▎` mark in the sign column on a line with an explanation | `DiagnosticSignInfo` |
| `PrTourFinding` | a finding note and its `◆` sign | `DiagnosticWarn` |
| `PrTourFocus` | the lines a stop is about | `CursorLine` |
| `PrTourBefore` / `PrTourAfter` | the `BEFORE` / `AFTER` pane labels | `DiffDelete` / `DiffAdd` |

For example: `vim.api.nvim_set_hl(0, "PrTourNote", { link = "Title" })`. Notes are deliberately not linked to `Comment`, so they do not look like the code comments beside them.

You don't need a separate check: if Neovim is missing the plugin, Claude's first `attach` reports it and points back here.

**A session, step by step:**

1. Run `/pr-tour <PR#>` in Claude. It checks out the PR head and the merge-base as worktrees next to your repo (`../<repo>-pr-<N>` and `../<repo>-pr-<N>-base`). If your checkout is clean and you agree, it uses your checkout for the head instead. For dependencies, each side either gets a real install (when the PR changes dependency files) or links to your checkout's `node_modules` / `.venv`; Claude says which.
2. When asked, open Neovim in the head worktree in a second pane (`cd <path> && nvim`). Claude finds it by itself, so there's no port or command to type.
3. Claude posts a behavior map: the PR sliced into behaviors, with mechanical churn set aside. Reorder or drop slices in the Claude pane.
4. Each slice loads as a tour in its own Neovim tab. Claude posts a short intro first: the behavior, the problem and the solution, the entry point, a numbered map of the path with the pivot marked, and how many files the PR touches and the tour covers.
5. Walk it at your own pace. `]s` / `[s` move between stops, `gL` shows the stop's explanation, and `]n` / `[n` step through each stop's notes. When the PR reshaped the flow, the tour walks the old path first, then the new one. Each pane has a label at its top, `BEFORE · <file> @ <commit>` or `AFTER · <file>`, so you can always tell old code from new; it follows the file when `gd` takes you elsewhere. The left (old code) pane is read-only. `gd`, `gr` and `K` work on both sides. When Claude corrects a tour and reloads it, you stay on the stop you were on, and files that changed on disk are re-read (a file with unsaved edits is left alone, and Claude tells you).
6. Ask anything in the Claude pane. Claude reads your stop, file, line and visual selection first, so "what does this do?" about selected lines just works, even after you leave visual mode. It may jump you to another spot; the next `]s` / `[s` brings you back to your stop.
7. When you're done with a slice, Claude lists its findings (severity, confidence, introduced by this PR or inherited). Reply by number ("1 yes, 2 no"). Accepted findings become inline review comments.
8. After the last slice, Claude writes a short recap and drafts your review. Nothing is posted without your approval.
9. Teardown: Claude clears the tour (closes the tab, removes the notes, keeps the language server your own buffers use). It offers to remove each worktree it created, and removes them only if you say yes. Worktrees are made and removed with `pr-tour worktree add` / `remove`, which link your `node_modules` into them and unlink it again without ever touching your own copy.

**Keys:** `]s` / `[s` move between stops. `]n` / `[n` step through the current stop's notes in reading order, across both panes, and show each one in full as `note 2/3: …`; the arrival message shows how many notes the stop has. `gL` shows the stop's explanation, plus the cursor line's notes in full.

`]s` / `[s` replace spell-error navigation only inside the tour tab; everywhere else they keep their usual meaning. After Claude jumps you somewhere outside the tour (a `goto`), the first `]s` / `[s` takes you back to the stop you were on.

**Two more modes.** Both build and walk the tour the same way; neither involves a PR, and nothing is posted.

- `/pr-tour step` reviews one step of work in progress before it is committed. The right pane is your working tree, uncommitted changes included. The left pane is a snapshot from before that step (a temporary worktree at `../<repo>-step-base`), so each step's tour shows only that step. Claude first states the step's goal, its behavior changes, what it deleted and the checks it ran. The step ends with your approval or a list of changes to make before the next step.
- `/pr-tour feature <what>` walks one behavior of existing code from its entry point to its result. There is no before pane and nothing is reviewed.

**Key collisions:** pr-tour's keys are global mappings, and a buffer-local mapping on the same key (for example one set by an LSP `on_attach`) takes precedence inside that buffer. The default `gL` is unused by Neovim and LazyVim; if your config maps any of these keys buffer-locally, remap it, for example `opts = { keys = { more = "<leader>pm" } }`. The keys are `next`, `prev`, `more`, `next_note` and `prev_note`.

**Troubleshooting** (Claude relays these and usually tells you what to do):

| Message | What to do |
|---|---|
| `no Neovim is open in <path>` | Open Neovim in that exact directory; Claude retries. |
| `N Neovim instances are open in <path>` | Claude shows you the list (pid, start time, the file each one shows) and asks which to use, then runs `pr-tour attach <path> --pid <pid>`. `--socket <path>` works too. |
| `did not respond within 5s` | Neovim is probably at a prompt (swap file, hit-enter). Press `Esc` in Neovim and Claude retries. `PR_TOUR_TIMEOUT` raises the limit. |
| `does not have the pr-tour plugin` | The install step above didn't take. Check the path exists, then restart Neovim. |
| `no tour loaded` / `not attached` | Neovim was restarted. Claude finds the new instance and reloads the tour from its file; nothing is lost. |
| A key does nothing | A buffer-local mapping is overriding it in that buffer. Remap it as shown above. |
| `socket path is N bytes` | Your `$TMPDIR` is too deep for a macOS socket (103-byte limit). Start Neovim with a shorter `--listen` path and set `PR_TOUR_NVIM_SOCKET` to it. |

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `GUARDIAN_PROJECT_ROOT` | Override project root detection | Auto-detected from git |
| `GUARDIAN_HOME` | Override the data directory (indexes/logs) | Plugin data dir (`${CLAUDE_PLUGIN_DATA}`) when installed as a plugin, else `~/.codebase-guardian/` |

## Multi-Project Support

Guardian automatically detects which project you're working in and uses a separate database for each. Project detection uses the git root of the file being edited, so it handles submodules and monorepos correctly.

```
~/.claude/plugins/data/codebase-guardian-codebase-guardian/
├── indexes/
│   ├── a3f2b1c8d9e0/code-quality.db    # Project A
│   └── f7c4e2a1b3d5/code-quality.db    # Project B
├── logs/
│   ├── a3f2b1c8d9e0/validation-debug.log
│   └── f7c4e2a1b3d5/validation-debug.log
└── projects.json                        # Hash → name/path mapping
```

## Updating

```
/plugin update codebase-guardian@codebase-guardian
```

Claude Code pulls the latest version. If the update changes dependencies (`package.json`), the plugin's `SessionStart` bootstrap rebuilds the engine automatically on the next session. Per-project indexes and logs are preserved.

## Architecture

See [docs/architecture.md](docs/architecture.md) for the full system design.

### Key Components

| Component | Location | Description |
|-----------|----------|-------------|
| MCP Server | `src/mcp-server/` | Semantic index with hybrid FTS5 + vector search, call graph analysis |
| Validation Hook | `src/hooks/` | PreToolUse hook — extracts functions, queries index, validates via headless Claude |
| Config System | `src/config.ts` | Auto-detection of project root, source dirs, paths. Cached per project root. |
| Shared Utilities | `src/shared/` | CJS modules for cross-ESM/CJS boundary imports |
| Skills | `skills/` | Claude Code slash commands for auditing and review |
| Templates | `templates/` | Per-project config template and CLAUDE.md JSDoc standards snippet |
