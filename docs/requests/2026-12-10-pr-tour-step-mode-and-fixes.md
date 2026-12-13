# Request: tours that teach the code, step-review mode, and fixes

**Source:** sessions from 2026-12-04 to 12-10. They began with pr-tour reviews of three stacked PRs. Then one of those PRs was reworked, and each of its seven implementation steps got its own tour.
**Applies to:** `skills/pr-tour/SKILL.md`, `skills/_shared/pr-review-core.md`, `scripts/pr-tour`, `nvim/lua/pr-tour/*`, and the spec `docs/superpowers/specs/2026-10-16-pr-tour-design.md`.
**Related:** the planned plan-and-build skill (`2026-12-10-plan-and-build-skill.md`) uses step-review mode as its review gate.

## 1. The principle: a tour is for understanding the code, not for listing changes

This is the main request. Everything else in this doc is secondary.

The user, after that work: "The point of the tour is not just to look at what changed, it's to actually understand the code *and* what changed, *how* it works, and *why* it was done that way."

What made tours land was two things:
- **thinking about the code as vertical slices**, one behavior at a time;
- **guidance along the execution path**.

### Evidence

The first tour of the reworked PR was organized around the diff, and it failed. The user: "this tour is not landing with me. I need the path, each step explained in plain terms. I don't really know where i am here. the entry point needs to be better identified and i need better step guidance through the call chain."

It was rebuilt as a 13-stop path from the user's click to the final on-screen result. It started at the user action and numbered every hop down the call chain, including code the PR didn't change. That version worked, and the per-step tours of the rework followed the same shape.

### What changes in the skill

- **A tour is one behavior slice, walked along its execution path.** It starts at the user-facing entry point: a button, a route, a hook, or a public function. Each stop is the next hop, numbered (`3/11 — …`). The path includes unchanged code where the flow passes through it. You can't understand a change without the code around it.
- **Every stop answers four questions:**
  1. how control got here (where it came from);
  2. what this code does, in plain terms;
  3. why it's shaped this way, including the rule or decision it enforces;
  4. what changed, if anything.

  Pinned notes stay short. The `more` text carries the explanation, on every stop.
- **The diff is a layer on the path, not the spine.** Changed hunks show as `split` views at the hops where they sit. Pure churn, such as renames or moved code, gets a single mention, not stops.
- **Before the change, the same way.** When a slice's behavior changed, the tour can walk the old path first (base side), then the new path, so the reviewer sees how the flow was reshaped and not only which lines differ.
- **The slice intro sets up the path.** It says what behavior this slice is, the entry point, a short numbered map of the hops (file:function), and where the pivot is.
- **Domain words are defined on first use, in the project's vocabulary.** The reviewer had to stop and ask what two of the tour's terms meant in that codebase. Add a check before loading that catches undefined or off-vocabulary terms.
- **Rewrite the SKILL.md sections that push the other way.**
  - 3b's arc-to-stop table treats pass-through hops as "no stop — a note on the call line". For a hard slice that drops the path the reviewer needs. It should become: hops get stops whenever the flow crosses files, and merge only when they are trivial.
  - The "Note discipline — the reason this skill exists" wording should be reframed around understanding.

This applies to all three uses: PR review, step review (item 2), and feature tours. Feature tours are head-only and already work this way informally; one session simply repurposed pr-tour "to tour a feature, rather than a pr".

## 2. Step-review mode

**Evidence.** The user asked: "can you give me a tour after each step in nvim?" and later "Something i also want to include is the tour per step in the workflow. That worked well here."
- **Steps 1–3:** head-only.
- **Step 4 onward:** `baseRoot` was a pinned worktree of the commit before the rework, and `headRoot` was the live working tree with uncommitted changes.

**Change.** Add a mode to SKILL.md for reviewing work in progress. It has no PR, no merge-base, no Phase 4 or 5, and no posting.
- Follow item 1: the step's behavior, walked along its execution path, with the step's changes shown in split view where they sit.
- `baseRoot` is a snapshot from before **this** step: the previous step's commit in a detached worktree, or `git stash create`. In the trial, steps 4–7 all compared against the pre-rework snapshot, so each later tour also showed the earlier steps' changes again.
- The intro states the step's goal, its behavior changes, what it deleted, and the checks it passed (tests, typecheck, lint).
- When the reviewer is done, the outcome is "approved", or a list of changes to make before the next step.
- When a step edits files the reviewer already has open, reload those buffers (item 7).

## 3. Smaller fixes

| # | Problem (evidence) | Change | Where |
|---|---|---|---|
| 3 | A harmless clamp is reported as a drop, e.g. `{"dropped":["stop 6: endLine 203 is past the end; using 202"]}` from `tour.lua:97–98`, and SKILL.md 3c then demands fix and reload | Split the result into `warnings` (adjusted) and `dropped` (removed); warnings are fine | nvim plugin + skill |
| 4 | Wrong line anchors pass validation; only a manual `sed` caught them | An optional `match` substring per stop and note. The loader checks it, moves the anchor to the nearest line within ±10 that matches and warns, and otherwise drops it | schema + nvim plugin |
| 5 | The reviewer reading the wrong side: "So is this the old function im looking at?" | A winbar on each pane: `BEFORE · <name> @ <sha>` / `AFTER · <name>` | nvim plugin |
| 6 | Reloading resets to stop 1 (`init.lua:57`) | Keep the current stop when the tour title matches; add `load --stop N` | nvim plugin + CLI |
| 7 | Already-loaded buffers are never reloaded (`render.lua:61`), so step mode can anchor to stale text | `checktime` or reload changed head buffers on `load` | nvim plugin |
| 8 | Several Neovims in one cwd. The agent ran `pgrep`/`lsof` loops and prefixed every call with `PR_TOUR_NVIM_SOCKET` | `attach --socket <path>` / `--pid <n>` writes the state file; the error lists each candidate's cwd, start time and buffer | CLI + skill |
| 9 | A highlight relink was once sent with `--remote-send`, typing keystrokes into the reviewer's session | SKILL.md: never use `--remote-send` against the reviewer's Neovim | skill |
| 10 | Worktree setup and teardown is a manual recipe per PR or step (several `node_modules` links, each unlinked before removal) | `pr-tour worktree add <name> <sha> [--link-deps]` / `remove <name>` | CLI |

## Priority

1. The principle (item 1), since it changes how every tour is built.
2. Step-review mode (item 2), with buffer reload (7) and reload-keeps-position (6).
3. The rest of section 3.
