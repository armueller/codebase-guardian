# /pr-tour — Neovim-guided PR review

**Date:** 2026-10-16
**Branch:** `feat/pr-tour`
**Status:** Design approved in conversation; awaiting spec review

## Problem

`/pr-walkthrough` does the right analysis but delivers it badly. Each behavior arrives as long generated prose with quoted code in a terminal pane. Two things go wrong:

1. **The code is shown out of context.** Quoted snippets can't be navigated — no go-to-definition, no find-references, no hover JSDoc. This is the same failure that makes GitHub's review UI painful.
2. **Long-form generated prose is fatiguing**, and it is particularly poor at conveying the thing review most needs: how it worked before, how it works now, and why.

## Goal

A new skill, `/pr-tour`, that runs the same groundwork as `/pr-walkthrough` but delivers each behavior as a **tour inside the reviewer's own Neovim**: before/after side by side in real files with full LSP, short notes pinned to the lines they describe, and Claude's pane quiet unless asked.

**Success:** the reviewer reviews a real PR mostly by navigating Neovim, reads Claude's pane only by choice, and finishes understanding the before → after → why of each behavior.

## Decisions (from brainstorming)

| Question | Decision |
|---|---|
| Relationship to `/pr-walkthrough` | New skill. Reuse Phases 0–2 groundwork in full; replace presentation. `/pr-walkthrough` behavior unchanged. |
| Chat pane | None inside Neovim. Claude runs in its own kitty pane. |
| Bridge | **A: a bash CLI over Neovim's RPC socket.** No MCP server in v1; subcommands map 1:1 to future MCP tools. |
| Before/after view | Side-by-side diff split. Single head-only pane for files the PR does not change. |
| Before-side language features | Real merge-base worktree with full LSP (not a scratch buffer). |
| Navigation | Reviewer drives (`]s` / `[s`); Claude listens and can `goto` when answering. |
| Findings | Anchored as distinct notes where possible; short numbered list in the pane after each tour. |
| claudecode.nvim | Not in v1; revisit later. |

## Out of scope (v1)

- claudecode.nvim integration
- An MCP server for the bridge
- Claude opening kitty panes / launching Neovim
- Any behavior change to `/pr-walkthrough`

## Components

```
skills/
├── _shared/pr-groundwork.md   # Phases 0–2 + blind-spot taxonomy + machine-authored failure modes (moved from pr-walkthrough)
├── pr-walkthrough/SKILL.md    # Loads _shared/pr-groundwork.md; presentation unchanged
└── pr-tour/SKILL.md           # Loads _shared/pr-groundwork.md; delivers behaviors as Neovim tours
scripts/pr-tour                # Bash CLI — the only thing Claude calls
nvim/lua/pr-tour/              # Neovim plugin — renders a tour file, reports state
tests/pr-tour.test.ts          # Integration tests (node --test via tsx)
```

Boundaries: the Lua plugin knows nothing about PRs, git hosts, or Claude — it renders a tour file and reports state. The CLI is a thin pipe. All review intelligence lives in the skill.

### 1. Shared groundwork — `skills/_shared/pr-groundwork.md`

Phases 0 (pin the ground), 1 (classify and quarantine, including the fan-out dispatch rules and the ratio report), and 2 (build the slice map) move verbatim out of `pr-walkthrough/SKILL.md`, along with the **Blind-spot taxonomy** and **Machine-authored PR failure modes** sections. Both skills instruct Claude to read this file before starting. Config loading (`pr-walkthrough.config.json`, `.local.json`, `.checklists.md`, search order `.guardian/` then `.claude/`) is also shared — `/pr-tour` reads the same files; there is no separate `pr-tour.config.json`.

`pr-walkthrough`'s user-visible behavior must not change. The move is a text relocation; its Phase 3–5 content stays in its own SKILL.md.

### 2. CLI — `scripts/pr-tour`

Bash. Every subcommand prints a single JSON object to stdout — `{"ok": true, ...}` or `{"ok": false, "error": "..."}` — and exits non-zero on failure.

| Subcommand | Behavior |
|---|---|
| `attach <headRoot>` | Discover the Neovim instance whose `getcwd()` is inside `headRoot`. Writes state to `$TMPDIR/pr-tour/<hash-of-headRoot>.json` (`{socket, headRoot, pid}`). Zero matches → error naming the path to open Neovim in. Multiple → error listing them (pid + cwd). *Amended 2026-12-18:* `attach <headRoot> --pid <n>` or `--socket <path>` names the instance; its cwd is then not checked, the result carries its `cwd`, and a failed attach leaves the saved state as it was. Each listed candidate also has `started` (`ps -o lstart=`) and `buffer` (the file in its current window), and the error ends with the `--pid` command to run. Before this the agent found the socket with `pgrep`/`lsof` and prefixed every call with `PR_TOUR_NVIM_SOCKET`. |
| `load <tour.json> [--stop N]` | Calls the plugin's loader with the file path (never inline JSON — avoids shell quoting). Returns the plugin's validation report: stop count, finding count, any dropped notes/stops with reasons, `warnings` for corrected values, the stop shown (`stop`) and `notReloaded`. Reloading a tour with the same title keeps the current stop (capped at the new stop count); `--stop N` shows stop N instead and fails, changing nothing, when N is outside the tour. Every load re-reads open worktree files that changed on disk; a buffer with unsaved edits is kept and listed in `notReloaded` until it is saved or re-read. (Amended 2026-12-14.) |
| `where` | Returns current stop index + title, active side (`base`/`head`), file, cursor line, and last visual selection `{file, side, startLine, endLine, text, ageSeconds}` or null. |
| `goto <file> <line> [--before]` | Jump the tour tab to a location on the head side (or base side with `--before`). Does not change the current stop. |
| `clear` | Remove all notes, close the tour tab, unset tour keymaps. |
| `worktree add <name> <sha> [--link-deps]` | *Added 2026-12-18.* Check `<sha>` out detached at `../<repo>-<name>`, next to the main checkout (found from the first entry of `git worktree list`, so it works from inside any worktree). Reuses a worktree already on that commit; fails, removing nothing, when it is on another. `--link-deps` symlinks each `node_modules` directory of the main checkout (not ones nested inside another), and `.venv` / `venv`, at the same relative path when the parent exists, and records each link in `<worktree git dir>/pr-tour-links`. Returns `{path, sha, reused, links}`. Needs git, not Neovim. |
| `worktree remove <name>` | *Added 2026-12-18.* Deletes the recorded links (symlinks only, never followed), then `git worktree remove` without `--force`. When git refuses, fails with the `git status --porcelain` lines in `status`. A name with no worktree returns `removed: false`. The name may hold only letters, digits, `.`, `_`, `-` and not start with `.`, so the path is always a sibling of the main checkout. Before this the skill carried the recipe as prose, and a wrong `rm` on a link could delete the main checkout's dependencies. |

**Discovery:** Neovim opens a default server socket per instance (on this machine: `$TMPDIR/nvim.$USER/*/nvim.<pid>.0`; on Linux under `$XDG_RUNTIME_DIR`). The CLI globs both locations, queries each with `nvim --server <sock> --remote-expr 'getcwd()'`, and matches by path prefix after resolving symlinks. A dead socket (query fails) is skipped. An env override `PR_TOUR_NVIM_SOCKET` bypasses discovery.

**Re-attach:** if the saved socket fails on any subcommand, the CLI re-runs discovery once for the saved `headRoot` before reporting failure.

**Calling Lua:** `nvim --server <sock> --remote-expr "luaeval('require(\"pr-tour\").<fn>(_A)', '<arg>')"`, where the Lua function returns a JSON string that the CLI prints. The plugin is responsible for producing valid JSON (`vim.json.encode`).

### 3. Neovim plugin — `nvim/lua/pr-tour/`

Exposes `load(path)`, `where()`, `jump(args)`, `clear()` for the CLI (`jump`, not `goto` — `goto` is a reserved word in LuaJIT); each wraps its body in `pcall` and returns JSON `{ok, ...}` — errors never surface as Lua exceptions in the editor.

#### Tour file format (version 1)

```json
{
  "version": 1,
  "title": "Behavior 2: route by header sniffing",
  "headRoot": "/abs/path/repo-pr-123",
  "baseRoot": "/abs/path/repo-pr-123-base",
  "stops": [{
    "title": "Pivot: sniff() replaces extension check",
    "file": "src/convert/route.ts",
    "baseFile": "src/route.ts",
    "view": "split",
    "line": 41, "endLine": 44,
    "notes": [
      {"side": "base", "line": 41, "kind": "explain", "text": "ext only — wrong for renamed files"},
      {"side": "head", "line": 41, "kind": "explain", "text": "reads the magic bytes instead"},
      {"side": "head", "line": 88, "kind": "finding", "severity": "med", "text": "lock never released on throw"}
    ],
    "more": "Optional longer explanation shown in a float on demand."
  }]
}
```

Field rules:

- `file` — path relative to `headRoot`. Required unless `view` is `base`.
- `baseFile` — path relative to `baseRoot`. Defaults to `file`. `null` for files added by the PR.
- `view` — `split` (changed file: base left, head right, diff mode), `head` (file unchanged by the PR: single pane), `base` (file deleted by the PR: single base pane).
- `line` / `endLine` — the focus range on the head side (base side for `view: "base"`). `endLine` defaults to `line`.
- `notes[].side` — `base` or `head`; must be a side the stop's view shows.
- `notes[].kind` — `explain` or `finding`. `severity` (`low`/`med`/`high`) required for `finding`, ignored otherwise.
- `more` — optional.

#### Amendment (2026-12-17): `match` anchors

A stop and a note may carry `match`: plain text (case-sensitive, not a pattern) that the anchored line must contain. It is checked against the file on disk, on the stop's focus side or the note's `side`.

- The line contains it: the anchor stays.
- Else the nearest line within 10 above or below that contains it: the anchor moves there and the move is reported under `warnings`. On a tie the earlier line wins. A moved stop's `endLine` moves by the same amount and is then clamped as usual.
- Else the note, or the whole stop, is dropped with `no line within 10 of N contains "…"`.

A `match` that is not a non-empty string is ignored with a warning. A `line` outside the file is still a drop. The field is optional in the file; the skill tells Claude to set it on every stop and note, because a line number a few lines off passes validation without it.

#### Amendment (2026-12-14): `baseRoot` is optional

A tour without `baseRoot` (absent or `null`) is head-only: it has no before-side. A `split` or `base` stop in such a tour is dropped with a reason, and `goto --before` returns an error. This exists because a head-only tour otherwise has to invent a base root, and a base root equal to the head root makes every file read-only (the base side is checked first when a path is classified). `headRoot` stays required.

#### Validation (`load`)

*Amended 2026-12-14: the report has two lists. `dropped` holds what was removed (a note or a whole stop), and means the tour needs fixing. `warnings` holds what was corrected and kept, which today is an `endLine` before `line` or past the end of the file; a tour with only warnings is fine to present. Before this, both went into `dropped`, so a harmless clamp forced a fix and a reload.*

Dropped with a reason in the report, never silently: a note whose `line` is beyond EOF, a note on a side the view doesn't show, a `finding` without `severity`, a stop whose file doesn't exist on its side (whole stop dropped). Unknown `version` → `load` fails outright. If every stop is dropped, `load` fails.

#### Rendering

- **Tour tab:** the tour opens in a dedicated tabpage. Reloading a tour reuses it. `clear` closes it. The reviewer's other tabs and windows are never touched.
- **Split view:** left window `<baseRoot>/<baseFile>`, right window `<headRoot>/<file>`, both `:diffthis`. Moving to another stop in the same file pair keeps the windows and only scrolls.
- **Base side is locked:** every buffer whose path is under `baseRoot` — including buffers opened by `gd` from the base pane — gets `readonly` and `nomodifiable` via a `BufReadPost` autocmd scoped to `baseRoot`, registered on `load` and removed on `clear`.
- **Pane labels** (added 2026-12-18): in a tour with a `baseRoot`, each tour window has a winbar, `BEFORE · <path in worktree> @ <short commit>` or `AFTER · <path in worktree>`. A reviewer had asked "is this the old function I'm looking at?". The label is computed from the buffer in the window, so it stays right after `gd` or `:edit`; a file outside both worktrees gets an empty bar. The commit is read once per load with `git -C <baseRoot> rev-parse --short HEAD` and left out when git cannot answer. A head-only tour has no bar. `clear` removes the window-local value, so the reviewer's own winbar returns. Groups: `PrTourBefore` (→ `DiffDelete`), `PrTourAfter` (→ `DiffAdd`).
- **Focus range:** a subtle background highlight (`PrTourFocus`) on `line`..`endLine`.
- **Notes:** extmarks with end-of-line `virt_text`. A note wider than the space left in the window is rendered as `virt_lines` below its line, wrapped to window width. `explain` notes use `PrTourNote` (amended 2026-12-18: linked to `DiagnosticVirtualTextInfo`, not `Comment`, because a muted note read as a code comment) and put a `▎` sign (`PrTourNoteSign`) on their line unless a finding is on it; signs are placed and the screen redrawn before note text is fitted, because the first sign narrows the text area; `finding` notes use `PrTourFinding` plus a `◆` sign and a `[sev]` prefix. All highlight groups are `default` links so colorschemes can override.
- **Keymaps (global normal-mode maps, installed only while a tour is loaded):** `]s` / `[s` next/previous stop; outside the tour tab they fall through to the built-in spell navigation. `]n` / `[n` step through the current stop's notes by line (base before head at the same line), moving between panes and echoing `note i/n: <note>`; at either end they say so and the cursor stays. The stop arrival message includes the note count (`pr-tour 2/9 · 3 notes: <title>`). `gL` shows the cursor line's notes in full, then the stop's `more`, in a float (a message if there is neither; it does nothing outside the tour tab). `gK` was the first choice but LazyVim binds it buffer-locally to signature help on LSP attach, which shadows a global map. Any mapping the reviewer had on these keys is saved on load and restored by `clear`. Keys configurable via `require("pr-tour").setup({ keys = {...} })`.
- **Selection capture:** a `ModeChanged` autocmd on leaving visual mode records `{file, side, startLine, endLine, text, time}` for `where`.

### 4. Skill — `skills/pr-tour/SKILL.md`

Runs **inline** in the main session (same rationale as `/pr-walkthrough`: the dialogue is the deliverable). Subagents only for the Phase 1 fan-out.

**Setup**

1. Read `skills/_shared/pr-groundwork.md` and project config. Resolve PR, head SHA, merge-base (Phase 0).
2. **Workspace — head side:** use the main checkout if its working tree is clean and it can switch to the PR head; otherwise `git worktree add ../<repo>-pr-<N> <headSha>`.
3. **Workspace — base side:** always `git worktree add --detach ../<repo>-pr-<N>-base <mergeBase>`.
4. **Dependencies** for each worktree: if the PR changes dependency manifests or lockfiles (`package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `pyproject.toml`, `requirements*.txt`, `uv.lock`, `poetry.lock`), run a real install on the head side; otherwise symlink `node_modules` / the venv from the main checkout. Base side always symlinks from the main checkout. Report which strategy was used for each side.
5. Ask the reviewer to open Neovim in the head worktree in a kitty pane, then run `pr-tour attach <headRoot>`. Do not proceed until attach succeeds. If it can't succeed, say so and offer `/pr-walkthrough` instead — never silently fall back to prose.

**Groundwork:** shared Phases 0–2 unchanged. The behavior map is presented in Claude's pane as a short table for the reviewer to order and prune.

**Per behavior** (replaces `/pr-walkthrough` Phase 3):

1. Do the full Phase 3 analysis (before + why, the change, call chain down, back up, untouched callers, reviewer's bench, prior-artifact adjudication) — same rigor, same verification rules.
2. Encode it as a tour: before-state and pivot stops as `split`; call-chain hops in unchanged files as `head`; deleted code as `base`. Findings become `finding` notes on their lines. "Checked and fine" items become `explain` notes where they have an anchor. Surprising or load-bearing hops get their own stop.
3. **Note discipline:** each note ≤ ~80 characters, one claim, plain words (the plain-over-dense rule applies with more force). Anything longer goes in the stop's `more`, or waits until asked.
4. Write the tour to the scratchpad, `pr-tour load`. If the report lists dropped items, fix and reload (warnings alone do not need a reload). Then say **one line** in the pane: `Behavior N loaded: K stops, F findings.`
5. While the reviewer walks: on any question, run `pr-tour where` first and answer short, against the stop/line/selection they're on. Use `goto` when showing beats telling.
6. When the reviewer says they're done with the behavior, post a short numbered list: findings (severity, one line, stop + line) and checked-and-fine items. The reviewer replies by number. Accepted findings carry their file/line forward into the review draft.

#### Amendment (2026-12-13): a tour follows the execution path

Steps 2 and 3 above are replaced. They built the tour around the diff and kept every explanation to ~80-character notes. In use that failed: a reviewer walking a diff-ordered tour could not tell where they were in the flow, and the notes labelled the code without explaining it (see `docs/requests/2026-12-10-pr-tour-step-mode-and-fixes.md`, item 1, and the "default tour is too sparse" section of `docs/requests/2026-12-04-pr-tour-explain-on-request.md`). The success criterion in "Goal" is unchanged; this is how it is now met:

- **The path is the spine.** A tour starts at the behavior's entry point and has one stop per hop down the call chain to the result, including code the PR did not change. Pass-through hops are stops; only trivial forwarders merge into a neighbor. A changed hop is a `split` stop where it sits on the path. Churn gets one mention in the intro and no stops.
- **The old path first** (as `base` stops) when the PR added, removed or reordered hops.
- **`more` is required on every stop** and answers four questions: how control got here, what the code does, why it is shaped this way, and what changed. On the pivot it is a sectioned explanation with line ranges.
- **Notes stay ~80 characters and one claim**, but the limit of three per stop is gone: one note per distinct part of the stop's logic.
- **A vocabulary check before loading:** every domain term is the project's own word and is defined on first use.
- **The slice intro** (which replaced step 4's one line before this amendment) names the behavior and the entry point and lists the path as a numbered map with the pivot marked.

No plugin or CLI change was needed: `more`, `head` stops and `base` stops already existed. `skills/pr-tour/SKILL.md` is the current wording.

**After all behaviors:** Phase 4 (cross-slice synthesis), Phase 4.5 (plain-language recap — kept short), and Phase 5 (draft, approve, post — including all posting mechanics) run in the pane exactly as `/pr-walkthrough` specifies. Phase 5 content is referenced, not duplicated: `/pr-tour` instructs Claude to follow `/pr-walkthrough`'s Phase 4–5 sections.

**Teardown:** `pr-tour clear`. Offer to remove both worktrees (`git worktree remove`); remove only on confirmation. Running notes and review record follow `/pr-walkthrough`'s rules (`notesPath`, `recordDestination`).

## Error handling summary

| Failure | Behavior |
|---|---|
| No Neovim in head worktree | `attach` errors with the path to open; skill waits / offers `/pr-walkthrough`. |
| Several Neovims in head worktree | `attach` lists them; the reviewer picks one and the skill runs `attach --pid`. |
| Neovim closed/restarted mid-review | CLI re-discovers once; else errors with re-attach instruction. Tour reload restores state. |
| Bad tour content | `load` drops and reports; Claude fixes and reloads. A value it could correct is kept and reported under `warnings`. |
| Lua error | Caught by `pcall`, returned as `{ok:false}`; editor unaffected. |
| PR head moves mid-review | Worktrees are pinned to SHAs, so the tour stays coherent; Phase 5's head-SHA re-check before posting governs the review. |

## Testing

- **Integration tests** in `tests/pr-tour.test.ts`, run by `npm test` (node `--test` via tsx — no new framework). Each test starts a headless Neovim (`nvim --headless --clean --listen <sock>`, plugin added via `runtimepath`), runs the real `scripts/pr-tour`, and asserts through `--remote-expr`:
  - notes land on the correct lines and sides; findings carry the sign and severity
  - `split` builds two diff windows; `head`/`base` build one
  - `]s` / `[s` move between stops (driven via `nvim_feedkeys` / `nvim_input`)
  - `where` reports stop, side, cursor, and a captured selection
  - base-side buffers are `nomodifiable`
  - `clear` removes extmarks, the tab, and keymaps
- **Fixture:** a git repo created in a temp dir by the test, with a modified, renamed, added, deleted, and unchanged file across two commits, plus head and base worktrees. A second tour with deliberately invalid notes asserts the validation report.
- **Discovery:** two headless instances in different dirs (correct match), two in the same dir (ambiguity error), none (clear error), a dead socket (skipped).
- Tests skip with a message if `nvim` is not on PATH.
- **End-to-end acceptance:** one real `/pr-tour` run on an actual PR in the reviewer's LazyVim, including confirming per-worktree LSP roots (base files get their own client; `gd`/`gr`/`K` work on both sides). Not done until this passes.

## Packaging

- Add `nvim` to the non-rsync fallback copy list in `scripts/build.sh` (rsync already copies the whole tree).
- README: a `/pr-tour` section with the LazyVim spec and the kitty two-pane setup:
  ```lua
  { dir = "~/.claude/plugins/data/codebase-guardian-codebase-guardian/app/nvim", name = "pr-tour", opts = {} }
  ```
- Add `pr-tour` to the skills list in the README and CLAUDE.md project structure.
- Bump `package.json` (and `.claude-plugin/plugin.json` for publishing) so the bootstrap rebuilds and `app/nvim` appears.

## Amendment (2026-12-14): step-review and feature-tour modes

`/pr-tour` has three modes, chosen by its argument. PR review is the design above. The other two reuse how a tour is built and walked (the execution-path amendment) and drop everything about a PR.

**Step review (`step`)** is for one step of work in progress, reviewed before it is committed.
- The head side is the live working tree. The base side is a snapshot from before *this* step: `HEAD` when the step is uncommitted on a clean start, the commit before the step's first commit when it is already committed, or the SHA from `git stash create` taken before the first edit when the tree was already dirty. It is checked out at `../<repo>-step-base`. In the trial that led to this mode, every step was compared against the start of the whole rework, so each later tour showed the earlier steps again.
- A step that only adds files has no before-side and is a head-only tour.
- The intro states the step's goal, its behavior changes, what it deleted and the checks it passed, then the entry point and path.
- The outcome is "approved" or a numbered list of changes to make before the next step. There are no Phases 0–2 or 4–5, no findings list, and no posting.

**Feature tour (`feature <what>`)** is for understanding existing code. It is head-only, every stop is `view: "head"`, a stop's explanation has no "Changed" part, and there are no findings or review.

The planned plan-and-build skill uses step review as its review gate.
