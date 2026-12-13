# Request: a plan-and-build skill to replace the superpowers workflow

**Status:** draft v1 (after iterations 1–2 and one trial run). Not ready for hand-off.
**Source:** a six-PR feature stack in a production codebase: the rework of one PR, the team's reviews on the first three, and research into superpowers 7.0.2 and an in-house workflow skill.
**Applies to:** a new skill or skill set in codebase-guardian. It works alongside `pr-tour` (step-review mode, see `2026-12-10-pr-tour-step-mode-and-fixes.md`) and `pr-audit`.

## Summary

The user and Claude build features in vertical slices. Each slice's *how* is researched, written down and agreed before any code is written. After it is built, it is reviewed together in Neovim with a pr-tour. A slice doesn't start until the one before it is signed off. The goal is code that works **and** that the user can reason about: readable, simple, robust and extensible.

The user, after the rework: "I cannot go over requirement with you and then just let you execute. We must break down the approach and implementation step by step. Any other way leads to madness."

## Why: what went wrong

### The case: one PR in the stack

The feature was planned and built with superpowers:
1. Brainstorming agreed the requirements as numbered rulings.
2. writing-plans produced a long task list, approved in one message.
3. Execution produced code that passed its tests and could not be reviewed. It had:
   - a selector with a hidden cursor that took the next input on every call;
   - logic that predicted what a later step would do, by counting ahead before any choice was made;
   - three cases, with special cases on top: a "handled" set, a separate clean-up pass, and a "never redo this" rule.
4. The first audit's fix commit added more special cases, instead of revisiting the model.

The rework replaced all of it with one loop: walk the targets, keep or redo the choice, place the item. It ran as 9 steps. Each step was proposed, approved, built, checked, and then toured in Neovim. The prediction machinery was deleted. The user: "This is way more readable than what we had before. Much much better."

### Root causes in the process

These are confirmed by reading superpowers 7.0.2:

| Where | What superpowers says | Effect |
|---|---|---|
| brainstorming | "How to build it comes later, once you understand what they want"; approaches are 2–3 sketches | The *what* was agreed; the *how* was never examined |
| writing-plans | "The implementer writes the body"; tasks sized for "a fresh reviewer's gate"; one approval for the whole plan | Algorithms, state and special cases were invented during execution, unseen |
| executing-plans / SDD | "Continuous execution: Do not pause to check in with your human partner between tasks" + "Rulings, not stalls" | Every design decision made during the build went into an end-of-run list |
| code review | Simplicity check is one line ("DRY without premature abstraction?") | A convoluted design that meets the requirements passes |

Telemetry from the in-house workflow skill measured the same failure from another angle: discipline collapses at the first code edit. Answers that opened with the main point fell by about a third, and questions to the user per turn halved. The cause was that implementation was a single paragraph with no checkpoints.

### What reviewers caught that the process should have

Across the first three PRs, from four reviewers:
- **Naming and terminology, about half of all comments:** names nobody had agreed on, a type name that was "a misnomer", two domain words one letter apart, British spellings, and booleans without an `is`/`should` prefix.
- **Over-engineering, about a quarter.** One reviewer requested changes with "the core piece seems overcomplicated and inefficient":
  - a generic type parameter that added nothing
  - guards for states that never happened
  - an always-empty bucket
  - one-line wrappers
  - a hand-built tree that duplicated an existing helper
  - `const` plus a named function where a declaration would do
- **Claude's own PR annotations defended exactly the complexity reviewers then removed** (one was headed "Why the walk builds its own tree", another "Defensive throw").
- **Design bugs:**
  - A lookup was keyed as a set, so one valid combination could never be chosen. The fix crossed the whole stack.
  - Randomness ended up in "pure" functions, which by the repo's rules makes them procedures.
- **Performance:** a sort that went quadratic on a realistic data shape (135 ms vs 0.9 ms). The cost note in the PR was measured on data that couldn't show it.
- **Comments:** "misleading comment, please delete", "useless comment", and a JSDoc that overstated what the function covered.
- **Fixes pushed up the stack:** every teammate point on the first PR was answered with "fixed in the last PR". That made each PR harder to review on its own, and a later PR then had to be rebased across a rework.

## The workflow

There are six stages, each answering one question:

```
1. What do we need?       requirements and goals
2. What do we have?       the code, docs and behavior as they are today
3. How do we get there?   the model, then the slices
   ┌─ per slice ─────────────────────────────────────────────┐
   │ 3b. How does this slice work?   proposed how + builder check │
   │ 4.  Do it                       test-first build + self-check │
   │ 5.  Does this look right?       slice audit + tour + sign-off │
   └──────────────────────────────────────────────────────────┘
6. Ship                   PR description, PR audit, reviews
```

Each stage ends in a **section of the plan the user can open**. The in-house skill's telemetry found that instructions naming an artifact path were followed 6 of 7 times, while "MUST use TodoWrite" was followed 0 of 7.

**Shape.** A router plus one skill per stage.
- The router is injected when a session starts. It reads the plan and picks the stage from its state: no approved requirements → stage 1; no approved model → stage 3; a slice approved but not signed off → that slice's step; and so on.
- Each stage skill stays short enough to be followed, since discipline was measured collapsing once a long skill reached implementation.
- A session that resumes after a context reset lands in the right place by reading the plan, not from memory.

**Small tickets** go through the same stages with smaller documents. A one-line fix still gets a problem statement, a two-sentence how, one slice, an approved how, and a tour. Small means shorter, not fewer gates. The exception is pure churn (renames, formatting): the user approves the list of changes, and there is no model.

### Stage 1: What do we need?

Requirements and goal refinement, before looking at solutions.

- **Problem statement:** WHAT, WHY and for WHOM, in three sentences. Check it for a solution disguised as a problem ("solution masking").
- **Goals and acceptance:** what is true when this is done, as behaviors the user can check. Also say what is out of scope.
- **Questions:** one at a time, and only questions whose answer changes what gets built (superpowers). Read the ticket and its comments first.
- **Rulings:** each behavior decision as a plain-language ruling, numbered and never re-questioned. For example: "a copied item is cleared first", "the keep rule applies per container".
- **Glossary, plan level:** the domain words this work introduces or leans on. Start from the repo glossary, and propose new terms here. Half the review comments above were about vocabulary nobody agreed on.

**Artifact:** the plan's *Requirements* section: problem, goals, out of scope, rulings, plan glossary.
**Gate:** the user approves it.

### Stage 2: What do we have?

The current state, before designing anything.

- **The code as it is:** the entry points, the execution path through the area, the data model, and where state lives. Write it as a short map. For a hard area, offer the user a feature tour of the current code (pr-tour, head-only).
- **Reuse inventory:** existing helpers, patterns and owners of the behaviors this work needs ("who already owns parent-to-children lookup?").
- **Docs:** the concept docs that cover the area, read in full. Flag any that are missing or out of date.
- **Constraints:** repo rules that apply (functions vs procedures, complexity limits, terminology), plus the realistic data shape to measure performance against.
- **Hypotheses** about current behavior, each with a test and a result. Keep the refuted ones.

**Artifact:** the plan's *Current state* section.
**Gate:** the user confirms the map matches their understanding, or corrects it.

### Stage 3: How do we get there?

The how-it-works model first, then the slices.

- **Approaches:** more than one, differing in *mechanism*, not degree ("solve it five times"). Include the dumbest version that works. The user picks.
- **The how-it-works model.** This is the gate that was missing in the case above. It is one page:
  - the data that flows
  - where state lives, with none hidden
  - what is computed and what is stored
  - the one rule each piece follows
  - a worked example
  - every special case, listed

  Simplicity check: can it be explained in about five sentences without "except when"? Does any piece predict, cache or duplicate state another piece owns? A concept doc with a "how it works" section in a handful of sentences is the reference shape.
- **Explicit YAGNI:** say whether any generality is on purpose (in the case above, support for N of something arrived without anyone deciding it), where randomness and I/O live, and the performance budget.
- **Builder check on the model:** a fresh agent reads the model as an implementer who can't ask questions, and reports where it would have to invent machinery.
- **Slices:**
  - Each slice is a behavior the user can check end to end, not a layer or a file.
  - Order them so the core comes first, then each caller moves onto it, then the old code is deleted. The rework ran in that order: build the loop, move the first caller onto it, move the second caller onto it, delete the prediction code.
  - Each slice lists what it changes, what it deletes, its behavior changes, and how it will be verified.
  - Decide how slices map to PRs and branches. Fix findings in the PR that has them, not further up the stack.

**Artifact:** the plan's *Model* and *Slices* sections.
**Gate:** the user approves the model and can explain it back, then approves the slice list. The list can change later, but only with the user.

### Per slice: stages 3b, 4 and 5

Each slice has its own section in the plan, filled in as it goes: proposed how → approval → what was built → slice audit → tour file → sign-off. That section is what a resumed session reads.

**3b. How does this slice work?**
1. **Research.** Read the code the slice touches and trace its callers along the execution path.
2. **Propose the how:**
   - new and changed functions, with signatures and what each does
   - the control flow, as a numbered path from the entry point
   - what gets deleted
   - test cases
   - behavior changes
   - any new glossary terms
3. **Builder check.** A fresh agent reads the proposed how, plus the model, as an implementer who can't ask questions. It reports gaps, places where it would have to invent machinery, and anything that contradicts the model. Fix the proposal before showing it.
4. **Approval.** The user approves, or the proposal is revised. A decision that changes the mechanism is a question for the user, not a ruling Claude makes alone.

**4. Do it.**
1. Test first, with the simplest code that passes (superpowers TDD), run inline in the main session.
2. If the build needs something the approved how didn't cover, stop and ask. Don't decide it and report it later.
3. **Self-check:** run the simplicity rubric on the diff. Ask "can this be deleted?" before explaining anything. Run tests, typecheck, lint, and the repo's CI diff checks (complexity, dead code, duplication).

**5. Does this look right?**
1. **Slice audit.** A fresh agent audits the slice's diff against the slice's approved how, the model, the rulings and the rubric. It is biased toward silence, with at most a handful of findings. Every finding is fixed, or becomes a question for the user.
2. **Tour.** Load a step-review pr-tour. It walks the slice's behavior along its execution path from the entry point, and on each hop explains how it works, why, and what this slice changed (see the pr-tour request, item 1). The changes show in split view against a snapshot from before the slice. Open audit findings appear as finding notes on their lines. Go through it with the user and answer against the current stop. Any gap in the tour gets fixed in the tour.
3. **Sign-off.** The user approves, or lists changes; changes loop back to 3b or 4. Then commit, push, and record the sign-off in the plan.

If a fix or finding needs a new special case, go back to the model in stage 3; don't patch around it. Superpowers' debugging skill does the same after 3 failed fixes.

### Stage 6: Ship

- **PR audit** on the whole PR, after every slice has passed its own audit. It also gets the plan's model and rulings, and checks the code against them: hidden state, or special cases the model doesn't list. In the case above, an audit with the model in hand would have flagged the prediction machinery as "not in the model".
- **Description:** the user writes the human section. The AI section is generated from the plan's model and rulings, and covers the whole branch.
- **Reviews:** answer comments in the PR that has them. Naming and simplicity comments feed back into the repo glossary and the rubric.
- **Glossary:** merge the plan glossary's new terms into the repo glossary (`docs/GLOSSARY.md` or the repo's equivalent).

## Simplicity and readability rubric (used in the self-check and the slice audit)

Drawn from the reviews, plus the in-house skill's commit-review checks:
- **Names:** use glossary words; booleans read as `should…` / `is…` / `has…`; no near-collisions between domain words; American spelling; specific names when two values have similar roles.
- **No speculative generality:** no generic parameter with one use, no guard for a state that can't happen, no wrapper with one caller that adds nothing, no "design for N" without a ruling.
- **Reuse before writing:** search for an existing helper first. Duplicating code was the most common mistake the in-house skill measured.
- **Functions vs procedures:** anything that reads randomness, a clock, a cache or I/O is a procedure.
- **No hidden state:** no cursors inside closures, no prediction of what a later step will do.
- **Comments:** only the non-obvious why. Delete a comment that restates the code or misleads.
- **Performance:** check against the realistic data shape named in the plan before claiming a cost.
- **Size:** functions within the repo's complexity limit. A long function means a split was missed.
- **Fewer paths, not fuller paths:** merge two paths only when they make the same decisions. Merging paths that do different things gives one more complicated path. Prefer removing a step, for example moving a post-processing fix-up into the starting state, over merging. Signal: after a "merge", both callers still branch on the same question. (From the trial run: moving two writers into one loop still left both callers asking "was this one placed?")
- **The implementation matches the rulings:** when the code needs patches in several places to enforce one rule, check whether it drifted from the model. In the case above, "modes differ only in the starting state" had become clean-up steps after the loop.

The reviewer is biased toward silence, with at most a handful of findings. A reviewer that always finds something gets ignored.

## What to take from superpowers

- **Keep:**
  - the SessionStart injection of a router skill
  - "Iron laws" in code blocks
  - red-flag tables (thought → reality)
  - HARD-GATE blocks
  - announcing each step, with one todo per checklist item
  - reading the code before asking; one question at a time; playing back understanding
  - the builder check (a fresh agent reads the plan as an implementer who can't ask questions); ask it "where would you have to invent machinery?"
  - writing-plans' Interfaces blocks, Global Constraints and Proportion check
  - the TDD iron law and verification-before-completion, verbatim
  - receiving-code-review
  - systematic-debugging's 3-strikes rule
  - worktree consent
  - a ledger that survives compaction
- **Change:**
  - brainstorming defers the how → the model gate in Stage 3
  - "the implementer writes the body" → each slice's how is agreed in Stage 3b
  - one approval for the whole plan → approval per slice
- **Drop:**
  - "Continuous execution" and "Rulings, not stalls" for anything that changes the mechanism
  - subagent implementers for work the user must understand; keep them for purely mechanical batches only
  - the cost-driven persuasion against checkpoints

Proposed iron laws:
- `NO SLICE N+1 WITHOUT SIGN-OFF ON SLICE N`
- `NO MECHANISM THE USER HASN'T SEEN`

Proposed red flags:
- "the plan was approved, so this is approved"
- "I'll record it as a ruling"
- "a small helper or cache will simplify this"
- "I'll explain why this complexity is needed"

## What to take from the in-house workflow skill

- **Keep:**
  - the problem triad and the solution-masking test
  - five whys and hypothesis records
  - several solutions that differ in mechanism, plus inversion ("how would we make it worse?")
  - one durable doc per piece of work
  - the user approves the slice list
  - a work log (deferred and rejected approaches)
  - its engineering principles and staff questions (should this exist? right place? right decomposition?)
  - the decision list and capture of points the user raises
- **Enforcement worth copying:** a deterministic Stop gate for omissions. For example: code changed but the slice has no approved how in the plan, or a commit was made with no test run. It costs no model call, fails open, and logs any dismissal.
- **Avoid:**
  - an unbounded findings ledger injected into every prompt; in one repo it grew to hundreds of open items added to every prompt
  - "raise at 30% confidence"
  - per-edit LLM gates (about 16 s per edit; guardian's own was turned off)
  - LLM hooks expected to both read a diff and block (the platform allows one or the other)

  If a findings ledger is kept, scope it to the plan, inject only serious findings or ones on the current slice's files, and require each to be resolved or dismissed at the slice gate.

## Decisions (from iteration 1, 2026-12-10)

1. **Shape:** a router plus one skill per stage. There are six stages: need → have → how → (per slice: how this slice works → do it → does it look right) → ship. The user added stage 1, requirement and goal refinement, ahead of discovery.
2. **Small tickets:** same stages, smaller documents. Only pure churn skips the model.
3. **Subagents:** only for research fan-out, fresh reviewers (builder check, slice audit, PR audit), and mechanical batches. Mechanical means same-shape items, no design decision in any item, and a list the user approved. Never for building a slice's logic.
4. **Plan:** one file outside the repo (the user's notes vault), with a section per stage and per slice, filled in as it goes. Resuming from the plan, without losing work, is a hard requirement.
5. **Hooks:** a SessionStart hook injects the router. A deterministic Stop gate blocks ending a turn when code changed but the current slice has no approval line. It fails open, and dismissals are logged. No per-edit model gates.
6. **Glossary:** a repo-level file that grows over time, seeded from existing terminology notes, plus a plan-level glossary for the work in flight that is merged in at ship.
7. **Audits:** a slice audit at the end of every slice, then a PR audit on the whole PR at ship. Both check against the plan's model and rulings.
8. **Superpowers and the in-house skill:** copy superpowers' TDD, verification, debugging and receiving-review into the new skill, then uninstall superpowers. Switch the in-house auditor off. The in-house skill's workflow ideas go into stages 1–3.
9. **Builder check:** on the stage 3 model, and on every slice's proposed how.

## Decisions (from iteration 2, 2026-12-10)

10. **Plan template:** drafted from the real plan used for this feature stack, the closest example. It defines the section headings and the approval-line format the Stop gate reads.
11. **Repo glossary:** one file, with four columns per term: term, meaning, "not to be confused with", and where it lives in code. The slice audit checks new names against it.
12. **Slice audit:** a mode of pr-audit, scoped to one slice's diff and its approved how. There is one set of review rules.
13. **Home:** codebase-guardian, next to pr-audit and pr-tour, using the same `.guardian/` repo config.

## Open questions

1. **Name.** Undecided.

## Trial run: review follow-ups (2026-12-11 to 12-12, complete)

The user approved running stages 3b–5 by hand on the review follow-ups for the first three PRs of the stack. Slices A, A2 and B were done the first day. C, D, E and F were done on the second, and E′ was dropped. Every slice was pushed, all review replies and the re-audit were posted, and the upper stack was handed to the session that owns it.

**What each gate caught:**
- **Builder check, every slice:**
  - A: a new helper file for a one-line rule. Inline edits instead.
  - A v2 ("move the writes into the loop"): not simpler, since both callers still branched on the same map. It also found a real existing bug: a placed item deleted by a later redo, which became A2.
  - AB ("a starting state per mode"): undo needs deletes taken from the original state while the loop runs on a cleared copy. That's hidden two-state bookkeeping, so the design was dropped before any code. One of its claims (that created nodes only change through placement) was also false.
  - B: no missed sites. It named behavior changes the proposal hadn't stated, and two missing tests.
- **Slice audit, every slice:** small but real catches. One test checked "three nulls" without pinning which target each was. A test could pass if nothing was placed. A behavior change needed stating in the PR.
- **Tour:** the user's question on the tour ("why not just one?") started the redesign discussion. A tour that walks the execution path makes duplicated paths visible.
- **The rubric's "no hidden state"** decided AB. The user's principle was added to the rubric: "fewer paths, not fuller paths".
- **Glossary:** jargon got in the way twice. The second time, the user's one-sentence definition of a domain term settled nine call sites at once. Glossary entries pay off.

**Friction to fix:**
- Several Neovims, and one opened in the before-worktree (pr-tour request item 8).
- Reloading resets the stop (item 6).
- A range clamp reported as a drop (item 3).
- A before-worktree per slice, moved by hand (item 10).
- The pre-push hook takes minutes, so slices queue behind pushes. Plan for it: research the next slice while the push runs, and never edit the worktree during a push.

**Process notes:**
- A slice can be re-proposed mid-tour. A was held, re-researched twice, and then shipped as originally built. That's fine: the cost was research, not code.
- Inherited bugs found in a slice: list each site with its origin, and let the user decide whether to fix it here. They chose here for one-rule fixes, and a ticket for callers outside the feature.

**Day 2 (C, D, E, E′, F, and shipping):**
- **Research can drop a slice before any code exists.** E′ was going to move a module-level cache out of `functions/`. Research showed that every reader of the module would have to move with it, and that dropping the cache would bring back a quadratic cost. The user moved it to a ticket for one cache refactor across the codebase. As with A, the cost was research, not code.
- **"Fix where introduced" means rebasing what sits above.** F (a rename) belonged in an earlier PR, so the PR above it had to be rebased. That was cheap because the upstream change was mechanical: each conflict took the replayed commit's side and then re-applied the token. A normalized diff against the old tip proved that only the rename had changed. The skill should spell out this recipe for mechanical upstream changes.
- **Push verification:** the first force-push was rejected by the pre-push hook. Piping the output through `tail` hid the reason, and only `ls-remote` showed it hadn't landed. The skill should log push output in full and always check with `ls-remote`.
- **Hand-offs to another session need a checked base.** The draft hand-off message assumed the next PR sat on the reworked PR's last tip. `git merge-base` showed an older tip, so the rebase command would have been wrong. Check `merge-base` before writing a rebase command for someone else.
- **Shipping as one approved bundle.** Every outward posting was drafted in one file and approved in one message: reviewer replies, a correction on an earlier PR, the audit's resolution log, the description, and the hand-off. They were posted in dependency order: replies, then the audit, then the description that links to it. The description was read back from GitHub to confirm it landed. Where only the user knew the reason for a naming choice, the draft marked the gap for them instead of inventing a reason.
- **Slice audit on a pure rename (F)** still caught two documentation nits: a stale parenthetical in a concept doc, and a missing search tag. Small slices still get the audit.
