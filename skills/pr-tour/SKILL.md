---
name: pr-tour
description: Guided PR review inside the reviewer's own Neovim; also tours one step of work in progress (`step`) or an existing feature (`feature <what>`). Runs the same analysis as pr-walkthrough (true before-state, churn quarantine, behavior slices, full per-slice analysis), then delivers each behavior as a tour along its execution path, from the entry point to the result — real files with full LSP, before/after side by side where the code changed, short notes pinned to the lines they describe and a plain explanation on every stop — while the reviewer navigates at their own pace and asks questions in the Claude pane. Requires Neovim with the pr-tour plugin; offers pr-walkthrough instead, never falls back silently.
allowed-tools: Bash, Read, Write, Glob, Grep, Agent, WebFetch, AskUserQuestion, mcp__codebase-guardian__search, mcp__codebase-guardian__callers, mcp__codebase-guardian__callees, mcp__codebase-guardian__impact, mcp__codebase-guardian__search_doc_sections, mcp__codebase-guardian__search_comments, mcp__codebase-guardian__list_domains, mcp__codebase-guardian__list_tags, mcp__codebase-guardian__index_status
---

# /pr-tour — Review a PR from inside Neovim

`/pr-walkthrough` builds understanding by writing it out. This skill builds the same understanding and hands it over **as code the reviewer navigates**: the real files, in their own editor, with go-to-definition and references on both the old and the new code.

**A tour is for understanding the code, not for listing changes.** The reviewer should finish a tour able to say how the behavior works, why it is built that way, and what the PR changed. So a tour follows one behavior along its execution path, starting where a user or caller starts, and explains every hop in plain terms, including code the PR did not touch. The diff is shown where it sits on that path. It is not what the tour is organized around.

**The analysis is identical to `/pr-walkthrough`. Only the delivery changes.**

## Modes

The argument picks the mode. Everything below this section describes PR review; the two other modes have their own sections near the end, which say what they replace.

| Argument | Mode | What it is for |
|---|---|---|
| a PR number or URL | **PR review** | Reviewing a pull request. The rest of this file. |
| `step` | **Step review** | Reviewing one step of work in progress, before it is committed. See "Step-review mode". |
| `feature <what>` | **Feature tour** | Understanding code that already exists. Nothing is being reviewed. See "Feature-tour mode". |

With no argument, ask which one. All three build the tour the same way (3b) and walk it the same way (3c load, 3d).

## Load the shared core first

Read `../_shared/pr-review-core.md` (relative to this skill's base directory) before anything else. It holds configuration loading, Phases 0–5, the blind-spot taxonomy, the machine-authored failure modes, and the review record. Follow it in full. This file adds workspace setup and replaces **how Phase 3 is presented**.

The CLI is `../../scripts/pr-tour` relative to this skill's base directory. Resolve it to an absolute path once and call it `$PRT` below. Every subcommand prints one JSON object. `"ok": false` always carries an `error` — read it and act on it; never ignore a failed call.

## Execution model — inline

Same as `/pr-walkthrough`: this runs in the main session, because the dialogue is the deliverable. Subagents are used only for the core's Phase 1 fan-out, and every claim they return is a hypothesis until you verify it.

## Setup — workspace and attach

Do the core's Phase 0 ref work first (PR number, head SHA, merge-base). Then:

1. **Head side (`headRoot`).** If the main checkout's working tree is clean (`git status --porcelain` prints nothing) **and** the reviewer agrees to switch it, run `gh pr checkout <N>` there and use the main checkout. Otherwise `$PRT worktree add pr-<N> <headSha>`, which checks it out at `../<repo>-pr-<N>`.
2. **Base side (`baseRoot`).** Always `$PRT worktree add pr-<N>-base <mergeBase> --link-deps`, which checks it out at `../<repo>-pr-<N>-base`.
   Run `$PRT worktree` commands from inside the repository; they need no Neovim.    `worktree add` prints the worktree's `path`; use that as the root. A worktree left by an earlier run is reused when it is on the wanted commit (`"reused": true`). When it is on another commit the command fails and says which: ask the reviewer before removing it.
3. **Dependencies, per worktree** (skip for the main checkout). Dependency files: `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `pyproject.toml`, `requirements*.txt`, `uv.lock`, `poetry.lock`.
   - Head: if `git diff --name-only <mergeBase>...<headSha>` lists any of them, run the project's real install inside `headRoot`. Otherwise add `--link-deps` to its `worktree add`.
   - Base: always `--link-deps`.
   - `--link-deps` links every `node_modules` directory of the main checkout at the same relative path in the worktree when its parent exists there, plus `.venv` / `venv` if present. The result's `links` lists what was linked. Never make these links by hand: `worktree remove` only unlinks the ones `worktree add` recorded.
   - Tell the reviewer which strategy each side got, in one line.
4. **Attach.** Ask the reviewer to open Neovim in `headRoot` in another terminal pane (`cd <headRoot> && nvim`). Then run `$PRT attach <headRoot>`. Do not present anything until it returns `"ok": true`.
   - `no Neovim is open` → wait for the reviewer, retry.
   - several instances → show the reviewer the `candidates` as a short list (pid, when it started, the file it shows) and ask which one. Then run `$PRT attach <headRoot> --pid <pid>`. The choice is saved, so later calls need nothing extra. Do not hunt with `pgrep` or `lsof`, and do not prefix calls with `PR_TOUR_NVIM_SOCKET`.
   - the reviewer's Neovim is open somewhere else (for example in the base worktree) → `$PRT attach <headRoot> --socket <path>` or `--pid <pid>` uses it anyway; the result's `cwd` shows where it is.
   - `does not have the pr-tour plugin` → point them to the README's PR Tour setup.
   - If attach cannot work (no Neovim available, or the reviewer would rather not), say so and offer `/pr-walkthrough`. **Never fall back to prose silently.**

## Phases 0–2 — unchanged

Run them from the core. The behavior map (Phase 2) goes in this pane as a short table; the reviewer orders and prunes it here.

## Phase 3 — Tour each slice (replaces the core's presentation)

### 3a. Analyze — the full arc, silently

Do every step of the core's Phase 3 arc for the slice, with all of its rules: before and why, the change, call chain down, back up, what did not change but touches this, the reviewer's bench, prior-artifact adjudication. Put the results in the running notes file. The tour is built from them.

### 3b. Build the tour along the execution path

Wherever the core says "show" or "quote" code, here it means **give it a stop**. The stops follow the path the behavior takes at run time, in order:

1. **Find the entry point.** It is where a user or caller starts this behavior: a button handler, a route, a hook, a CLI command, a public function. Stop 1 is always the entry point, even when the PR did not change it.
2. **List every hop from the entry point to the result** the user or caller sees: each function the flow passes through, in call order, then what comes back. Include code the PR did not change. A reviewer cannot understand a change without the code around it.
3. **Give a hop its own stop whenever the flow crosses into another function or file.** Merge a hop into its neighbor only when it is a trivial forwarder (a one-line wrapper, a re-export); then a note on the call line names where it goes.
4. **Choose each stop's view by what the PR did to that hop:**

   | the hop is | view |
   |---|---|
   | changed by the PR | `split`, so the change shows where it sits on the path |
   | unchanged, or in a file the PR adds | `head` |
   | deleted by the PR | `base` |

5. **Walk the old path first when the split stops cannot show it.** If the old flow went through functions that are not on the new path (hops removed, replaced or reordered), the tour starts with the old path as `base` stops ("Before 1: …", "Before 2: …"), then walks the new path. If every old hop is still on the new path, the `split` stops already show old and new side by side, and a separate old path would repeat them. That covers a PR that only changes bodies, and one that moves an inline sequence out into new functions.
6. **After the last hop, add what is off the path but touches it:** untouched callers and sibling call sites that matter, as `head` stops titled "Off the path: …". Also a stop on any branch whose result is not obvious from its name.
7. **Leave churn out.** Renames, moved code and formatting get one mention in the slice intro and no stops.
8. **Pin the bench to its lines.** Findings are `finding` notes on the exact line, with severity. Things checked and found fine are `explain` notes where there is a line to pin them to ("✓ all 4 callers handle null"); the rest are kept for the list in 3e.

Mark the pivot (the hop that is the point of the change) in its title: "Pivot: …". Do not number titles; Neovim shows the position on every stop (`pr-tour 3/11 · 2 notes: <title>`).

Write the tour to the scratchpad as `tour-<slice-number>.json`:

```json
{
  "version": 1,
  "title": "Behavior 2: route by header sniffing",
  "headRoot": "/abs/path/to/head",
  "baseRoot": "/abs/path/to/base",
  "stops": [
    {
      "title": "Pivot: sniff() replaces the extension check",
      "file": "src/convert/route.ts",
      "baseFile": "src/route.ts",
      "view": "split",
      "line": 41,
      "endLine": 44,
      "match": "function route(",
      "notes": [
        { "side": "base", "line": 41, "match": "extname(", "kind": "explain", "text": "ext only — wrong for renamed files" },
        { "side": "head", "line": 42, "match": "sniff(", "kind": "explain", "text": "reads the magic bytes instead" },
        { "side": "head", "line": 88, "match": "lock.acquire", "kind": "finding", "severity": "med", "text": "lock never released on throw" }
      ],
      "more": "**From:** upload() calls route() once per file.\n\n**Does:** ...\n\n**Why:** ...\n\n**Changed:** ..."
    }
  ]
}
```

- `view` is required: `split` (changed file), `head` (file the PR does not change, or adds), `base` (file the PR deletes).
- `file` is relative to `headRoot`; `baseFile` is relative to `baseRoot`, defaults to `file`, and is `null` for added files (use `view: "head"` for those).
- `baseRoot` is left out when there is no before-side (a feature tour, or a step that only adds files). Such a tour is head-only: every stop is `view: "head"`, and a `split` or `base` stop is dropped. Never point `baseRoot` at the same directory as `headRoot`: every file would open read-only.
- `line` / `endLine` are the focus range (`line` is required; it must exist in the file) on the head side (base side for `view: "base"`).
- A `split` stop needs both files to exist; a stop whose file is missing is dropped.
- An `endLine` before `line` or past the end of the file is corrected, and reported as a warning.
- **`match` goes on every stop and every note.** It is a short piece of the text of the line the anchor belongs on, copied exactly: plain text, case-sensitive, not a pattern. Pick something distinctive within a few lines (a function name with its `(`, a variable being assigned), not `}` or `return`. The loader checks it on the stop's focus side, or the note's `side`:
  - the line contains it: nothing happens;
  - a line within 10 above or below contains it: the anchor moves there (the earlier line on a tie; a stop's `endLine` moves by the same amount) and a warning says so;
  - no line within 10 contains it: the note, or the whole stop, is dropped.

  A line number that is off by a few lines is the most common mistake in a tour, and without `match` it loads silently and pins the note to the wrong code. `match` does not rescue a `line` outside the file.
- Notes: `side` must be a side the view shows. `kind` is `explain` or `finding`; findings need `severity` `low` / `med` / `high`.

**Every stop explains itself: `more` is required.** It is what the reviewer reads with `gL` on arriving at a stop. Plain markdown, four labelled parts, a sentence or a short paragraph each:

- **From:** how control got here. Name the previous hop and what it passed in. On stop 1, say what the user or caller did.
- **Does:** what this code does, in plain terms, with a concrete example value where one helps.
- **Why:** why it is shaped this way: the rule, constraint or decision it enforces.
- **Changed:** what the PR changed here and what that does to the behavior. On an unchanged hop: "nothing; here for the path".

On the pivot, **Does** is a sectioned explanation: the function split into its passes or phases, each with a bold label and its line range ("**Pass 2, lines 36–42: fill the lists.**") and a short paragraph. Add a section for any small piece the rest depends on (a cache check, an early return).

**Notes mark the lines; `more` explains them.**
- A note is at most ~80 characters and makes one claim, because it shares a line with the code.
- Say what the line *does or means*, not what it *is*. Never restate the code ("calls sniff()"). A note that adds nothing the code doesn't show gets deleted.
- Put one note at the start of each distinct part of the stop's logic, labelled the way `more` labels it ("Pass 2: fill the lists"). A stop with one idea has one note. There is no fixed limit.
- The core's plain-over-dense rule applies to notes and to `more`: one claim per sentence.

**Check the vocabulary before loading.** List every domain term used in the notes, the `more` texts and the slice intro. Each one must pass both checks:
- It is the project's own word for the thing. Look it up in the project's glossary and docs (`search_doc_sections`) and in the code's names. Replace a synonym you introduced with the project's word.
- It is defined in a few plain words the first time the reviewer meets it: in the intro, or in the first stop that uses it.

### 3c. Load and hand over

Run `$PRT load <tour.json>`. The result has two lists, and they mean different things:

- **`dropped`**: a stop or a note was removed. Fix the tour and reload. Never present a tour with dropped items.
- **`warnings`**: a value was corrected and the stop was kept, for example `stop 6: endLine 203 is past the end; using 202`. The tour is usable as loaded. Read each warning; fix the tour and reload only when the corrected value is not what you meant (a focus range cut short of the code it should cover, say). For `line 41 does not contain "sniff("; moved to 44`, check that the new line is the one you meant (the same text may sit on a nearer line), and write the new number into the tour file so the next load is clean.

Then post the slice intro and stop. It is what the reviewer reads before walking, so it sets up the path:

```
Behavior 2 loaded: route by header sniffing

Behavior: when a file is uploaded, the server picks a converter for it.
Problem: a file renamed with the wrong extension went to the wrong converter, because
routing looked only at the extension.
Solution: route() now reads the file's magic bytes (the first bytes of a file, which
identify its real format) through a new sniff() helper. The extension is only a fallback.

Entry point: POST /upload, handled by upload() in upload.ts.

The path:
1. upload.ts:upload (head) — receives the file and calls route() once per file. Unchanged.
2. route.ts:route (split) — PIVOT. Picks the converter. sniff() now runs first, and the
   extension check only runs when sniff() can't tell.
3. sniff.ts:sniff (head) — new. Reads 16 bytes to identify the format, so a stream must be
   rewound before the converter reads it. The finding is here.
4. convert.ts:convert (head) — runs the chosen converter and returns the result. Unchanged.
5. Off the path: batch.ts:importAll (head) — an untouched caller that passes a stream.
   Worth checking it still gets the bytes it expects.

Scope: 6 files changed (+120 / −45). This tour covers 5 files, 2 of them changed. The
other 4 changed files are test fixtures and one rename (ext → extension), not toured.

5 stops, 1 finding (med, introduced).
```

- **Behavior**: one sentence saying what a user or caller observes. This is what the path implements.
- **Problem** and **Solution**: one or two plain sentences each, in the reviewer's terms (what was wrong or missing, what the PR does about it and where). Define a domain term here if the path needs it.
- **Entry point**: the user action or call that starts the behavior, and the function that receives it.
- **The path**: one entry per stop, in order, as `file:function (view)`. Say what the hop does and whether it changed. Mark the pivot. When the tour walks the old path first, list it under its own heading, "Before:".
- **Scope**: file count and line totals for the PR (`git diff --shortstat <mergeBase>...<headSha>`), how many files this tour covers and how many of those changed, and what the rest are (other slices, churn, tests). Name each kind of churn once.
- End with the stop and finding counts (with severity and introduced/inherited).

On the first tour only, add the keys: `]s` / `[s` move between stops, `]n` / `[n` step through a stop's notes, `gL` shows the stop's explanation (and the cursor line's notes in full). Suggest pressing `gL` on arriving at each stop.

### 3d. While the reviewer walks

- On any question, run `$PRT where` **first**, and answer against their stop, side, file, line, and selection. If `selection` is non-null and its `ageSeconds` is small, "this" means the selection.
- Answer in plain terms, against the hop they are on: where it sits on the path, then the answer. A few sentences; offer more depth if there is more.
- **When the reviewer asks for a function to be explained** ("walk me through this function in plain terms", "line by line"), follow the core's "Explaining a function on request":
  - The target comes from `$PRT where`: the function around `line` in `file`, or around the `selection` when its `ageSeconds` is small. Read that file from the root of the `side` they are on (`headRoot` or `baseRoot`), so every line number matches their buffer.
  - Answer in the pane. Leave the loaded tour as it is.
  - Only if they then say "put that in the tour" (or ask for it as notes): take the sectioned version, add one `explain` note at the first line of each section, labelled as the section is ("Pass 2: fill the lists"), then reload. If the function is in the current stop's file and on a side that stop shows, add the notes to the current stop and make the sectioned text the **Does** part of its `more`. Otherwise insert a new stop for the function right after the current one, titled "Explained: <function>", whose `more` is the sectioned text, and reload with `--stop` on the new stop.
  - If they ask for it as PR comments ("make that a PR comment"), follow the core's "As inline PR comments": draft, show, and post nothing without approval. In step-review and feature-tour modes there is no PR; say so.
- Each pane is labelled at its top: `BEFORE · <file> @ <commit>` or `AFTER · <file>` (no label in a head-only tour). When you refer to a side, use those words, not "left" and "right".
- When pointing beats describing, run `$PRT goto <file> <line>` (add `--before` for the old code) and tell them `]s` or `[s` returns them to the stop they were on.
- If a question exposes a gap in the tour (a missing hop, an undefined term, a `more` that did not explain), answer it, then fix the tour and reload so the tour itself carries the answer.
- A reload keeps the reviewer on the stop number they were on (same tour title), and re-reads files that changed on disk. If the fix added or removed a stop ahead of theirs, their number now names another stop: reload with `$PRT load <tour.json> --stop N`, where N is their stop's new number.
- If the load result's `notReloaded` is non-empty, those files changed on disk but have unsaved edits in Neovim, so their notes may sit on the wrong lines. Name the files and ask the reviewer to save or discard their edits, then reload.
- Concede quickly when they push back correctly (core rules).

### 3e. When they say they are done with the slice

Post a short numbered list, then wait. Every finding carries its severity, a confidence label, and whether it is *introduced* by this PR or *inherited* from the base branch (core Phase 3 rules and step 7):

```
1. [med · high confidence · introduced] lock never released on throw — stop 3, route.ts:88
2. [low · medium confidence · inherited] sniff() re-reads the header on every call — stop 2, sniff.ts:12
3. ✓ checked: all 4 callers handle the new stream return
```

They reply by number ("1 yes, 2 no"). Record accepted findings with their file and line in the notes file — they become inline review comments. Then move to the next slice.

## Phases 4–5 — in the pane, as the core says

Cross-slice synthesis, the plain-language recap, and draft / approve / post all run in this pane exactly as the core describes. Keep the recap short. Inline comments come from the accepted findings.

## Teardown

1. `$PRT clear`.
2. Offer to remove each worktree you created; remove only on confirmation. Run `$PRT worktree remove <name>` with the name given to `worktree add`. It unlinks the dependency links first, then removes the worktree. Never remove one by hand with `rm`: an `rm -rf` on a dependency link, or on a path ending in `/`, follows the link and deletes the main checkout's copy. If the command fails with `it has changes`, show the reviewer the `status` list it returned and ask — never `--force` on your own. A name with no worktree returns `"removed": false`, which is fine. Never remove the main checkout. If the head side was the main checkout, offer to switch it back to the branch it was on.
3. Notes and the review record follow the core's Review record section.

## Step-review mode

For one step of work in progress: the reviewer wants to understand and approve what was just built before the next step starts. There is no PR. Skip the core's Phase 0 ref work, Phases 1–2 and Phases 4–5, and never post anything. The tour itself is built and walked exactly as 3b–3d say.

**1. The before-side is a snapshot from before this step, not from before the whole piece of work.** Comparing every step against the starting point shows the earlier steps' changes again in each later tour.

| Situation | Snapshot |
|---|---|
| The step is not committed, and the tree was clean when it began | `HEAD` |
| The step is already committed | the commit before the step's first commit |
| The tree already had uncommitted changes when the step began | the SHA printed by `git stash create`, run **before the step's first edit** |

`git stash create` records the tracked files' current state as a commit and changes nothing in the working tree. It prints nothing when there is nothing to record; use `HEAD` then. It does not include untracked files, so a file that was new and untracked before the step shows as added by the step; say so in the intro when it applies. If the step has begun and no snapshot was taken on a dirty tree, tell the reviewer the before-side is `HEAD` and which earlier changes it will therefore show.

Check the snapshot out with `$PRT worktree add step-base <sha> --link-deps`, which puts it at `../<repo>-step-base` and prints the `path`. If it fails because the worktree is on an earlier step's commit, run `$PRT worktree remove step-base` and add it again. This is `baseRoot`.

If the step only adds files and changes no existing one, there is no before-side: leave `baseRoot` out and skip the worktree.

**2. The head side is the live working tree** (`headRoot` = the checkout the step was built in), uncommitted changes included. Attach as Setup step 4 says.

**3. Analyze** as 3a says, for this step's behavior only. Fix any problem you find before building the tour: the reviewer should not be shown a defect you already know about. A `finding` note is only for something the reviewer has to decide, such as a trade-off or a rule the step could not satisfy.

**4. Build, load and hand over** as 3b and 3c say, with this intro in place of the slice intro:

```
Step 3 loaded: a reload keeps the current stop

Goal: reloading a tour should not send the reviewer back to stop 1.
Behavior changes: a tour loaded again under the same title opens on the stop the reviewer
was on. `load --stop N` opens stop N.
Deleted: nothing.
Checks: 88 pr-tour tests pass (12 new). Typecheck clean. Full suite: 534 pass, 14 fail;
the same 14 fail without this step.

Entry point: `pr-tour load`, handled by cmd_load in scripts/pr-tour.

The path:
1. scripts/pr-tour:cmd_load (split) — ...
2. init.lua:do_load (split) — PIVOT. ...

Before-side: HEAD (4f2a91c), the commit before this step.
6 stops.
```

- **Goal**: what the step is for, in one sentence.
- **Behavior changes**: everything a user or caller will observe differently. Write "none" for a pure refactor.
- **Deleted**: functions, files, options or behavior the step removed. Write "nothing" when that is so.
- **Checks**: each check that was run and its real result, with counts. A check that was not run is listed as not run. A failure is listed with whether it also fails without the step.
- **Entry point** and **The path**: as in the slice intro.
- **Before-side**: what the left pane is, by SHA and in words.

**5. While they walk**: 3d. When a fix changes files the reviewer has open, reload the tour; the load re-reads them.

**6. Outcome.** When the reviewer is done, the step ends one of two ways:
- **approved**, in the reviewer's words. Only then is the step committed, if committing is part of the work.
- **a numbered list of changes** to make before the next step. Make them, reload, and ask again. Do not start the next step.

There is no findings list, recap, draft review or review record.

**7. Teardown**: `$PRT clear`, then `$PRT worktree remove step-base`. In a run of steps, removing it without asking is fine once the reviewer has been told at the first step that each step's snapshot worktree is temporary.

## Feature-tour mode

For understanding how existing code works. Nothing is being changed or reviewed, so there is no before-side, no findings, and no review. Skip the core except the plain-over-dense rules of its Phase 3 ("Rules for this phase").

1. **Workspace**: `headRoot` is the checkout the reviewer names (usually the one they are in). No worktrees, no `baseRoot`. Attach as Setup step 4 says.
2. **Scope it**: agree on one behavior and its entry point ("what happens when a file is uploaded"). A feature with several behaviors gets one tour each.
3. **Analyze**: trace the behavior from its entry point to its result, and back up to its callers, with the index tools and by reading the code. Verify each hop in the file; do not write a stop from memory.
4. **Build** as 3b says, with these differences: every stop is `view: "head"`; there is no pivot unless one hop holds the decision the whole behavior turns on; `more` has **From**, **Does** and **Why**, and no **Changed**; there are no `finding` notes. If you notice a real defect, say it in the pane, outside the tour.
5. **Load and hand over** as 3c says. The intro has **Behavior**, **Entry point**, **The path** and the stop count. No Problem, Solution or Scope.
6. **While they walk**: 3d.
7. **End**: when they are done, `$PRT clear`. Nothing else to tear down.

## When the CLI reports a problem

**Never use `nvim --remote-send` against the reviewer's Neovim.** It types keystrokes into their session, wherever their cursor and mode happen to be. Everything goes through `$PRT`. If something has no `$PRT` command, use `nvim --server <socket> --remote-expr`, which evaluates an expression and types nothing.

| CLI error | Do |
|---|---|
| `not attached` / Neovim gone and re-discovery failed | Ask the reviewer to reopen Neovim in `headRoot`, `$PRT attach`, then reload the current tour file — all tour state is in the file. |
| `did not respond within Ns` | Neovim is probably waiting at a prompt. Ask them to press Esc in Neovim, then retry. |
| `dropped` items on load | Fix the tour and reload. |
| `warnings` on load | Nothing was removed. Read them; reload only if a corrected value is wrong (3c). |
| `this tour has no base side` | `goto --before` on a head-only tour. There is no old code to point at; point at the head file. |
| `stop N is outside the tour` | `--stop` named a stop the tour does not have; nothing was changed. Reload with a number from 1 to the stop count. |
| `no tour loaded` (e.g. Neovim restarted and the CLI re-discovered it silently) | Reload the current tour file with `$PRT load <tour.json>`. |
