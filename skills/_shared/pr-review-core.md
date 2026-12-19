# PR review core — shared by /pr-walkthrough and /pr-tour

This is the analysis both review skills run. It is not a skill on its own (there is no SKILL.md here); each skill loads this file and then defines how results are presented. Where this file says "show", "quote", or "present", the loading skill decides what that means in its medium.

## Configuration

This skill is **plugin-owned and project-agnostic**. Project specifics come from two optional files the project commits:

- **`pr-walkthrough.config.json`** — structured knobs (prior-artifact markers, doc dirs, issue tracker, review-record destination).
- **`pr-walkthrough.checklists.md`** — stack-specific blind-spot checks, injected into Phase 1 and Phase 3.

**Search order for both: `.guardian/`, then `.claude/`.** Take the first that exists. Many projects gitignore `.guardian/` wholesale (it is where the validation hook stages per-dev suggestions), which makes a config placed there uncommittable and therefore invisible to the rest of the team. If you find a config only in `.guardian/` and that path is gitignored, say so — the project probably intends it to be shared.

**Per-dev overrides: `pr-walkthrough.local.json`**, same search order, shallow-merged *over* the committed config. This file is not committed — it falls under the project's normal `.guardian/*` ignore rule.

The committed config describes **the project**; the local file describes **this developer**. Anything that is a personal preference belongs in the local file, because a committed value would silently impose one person's setup on everyone:

- `recordDestination` — where a finished review record is filed. One person's notes vault is not the team's.
- `notesPath` — where running notes are kept.

If you find a personal-looking path in the *committed* config — a home directory, a cloud-sync folder, a single person's name — flag it. It is almost always meant to be local.

All files are optional. With none, run the generic phases and disclose what was skipped. **Read the committed config first, then the local override, then the checklists.**

## Phase 0 — Pin the ground

Nothing downstream is trustworthy if this is wrong.

- [ ] **Resolve the merge-base explicitly.** `git merge-base <base> <head>`. Record it. This is "before" for the entire review.
- [ ] **Use three-dot diffs, always.** `git diff <merge-base>...<head>`. A two-dot diff on a branch that has merged from base reports an enormous fictional changeset — on the PR this skill was built from, three-dot was 116 files / +4295 / −896 and two-dot was 270 files / −19,743. If a number looks implausible, this is why.
- [ ] **Check whether the branch is actually checked out.** `git branch --show-current`. If it is not, **plain `grep -rn ... app/` searches the wrong revision and returns plausible wrong answers**, because most symbols exist on both branches. Either check the branch out / create a worktree, or use `git grep -n <pattern> <ref> -- <path>` and `git show "<ref>:<path>"` for every read. State which ref every search ran against.
- [ ] **Read before-state from the base revision, never from diff hunks.** `git show "<merge-base>:<path>"`. Reconstructing "before" by reading `-` lines gives a false picture — you see what changed, not what was there.
- [ ] **Ingest prior review artifacts** listed in `config.priorArtifacts` (marker comments from audits, QA verification, previous reviews) plus inline review comments and bot comments. These are **input to adjudicate, not findings to repeat.**
- [ ] **Establish the coverage boundary.** For each prior artifact, determine which commit it covers, and compare against the current head. Commits landing after the newest artifact are unreviewed by anything. Say so explicitly and weight attention accordingly. Also check whether the artifact's vocabulary still matches the code — after a rename, an audit's "re-verified unchanged" findings may reference symbols that no longer exist.
- [ ] **Diff the PR description's claims about the before-state against the merge-base.** See "Machine-authored PR failure modes" below.
- [ ] Gather commits with dates (`git log --reverse --format='%h %ad %s'`), file status counts, and churn ranking.

## Phase 1 — Classify and quarantine

The point of this phase is to make a large diff tractable by proving which parts do not need reading.

Every changed file goes into exactly one bucket:

| bucket | meaning |
|---|---|
| **MECHANICAL** | a repeated substitution following a stated rule; no behavior change |
| **SEMANTIC** | behavior changes: new logic, changed conditions, changed defaults, added/removed branches |
| **STRUCTURAL** | added/deleted/renamed/split; content mostly moved |
| **TEST** | classify separately — see below |

**The mechanical bucket is where the value is, and it is not "files we skip."** For each mechanical group:

1. **State the substitution rule precisely** — the old form and the new form, e.g. `viewMode === 'print'` → `isFinalOutput(lens)`.
2. **Verify every file conforms.** Read them.
3. **Promote every non-conforming file to SEMANTIC**, with file:line and both snippets.

A wide refactor's bugs live in the call sites that do not match the rule. On the PR this skill was built from, 39 substitutions were faithful and two were not — one a latent inversion, one an undocumented permission change in a file whose diff otherwise looked like an import shuffle.

**Classify tests separately**: NEW COVERAGE / ADAPTED / CHANGED ASSERTIONS / REMOVED COVERAGE. For ADAPTED files, verify the assertion is genuinely equivalent — hunt for loosened matchers, deleted table rows, renamed `it` blocks that now claim less, and **literals that survived a rename and are no longer valid values of their type**.

### Dispatching the fan-out

Split by directory area, roughly balanced, one read-only agent each. Each prompt MUST carry: the merge-base SHA and head ref; the `git show "<ref>:<path>"` rule with the explicit warning not to reconstruct before-state from hunks; the bucket definitions; the substitution-rule + conformance-verification + promotion instruction; and a demand for terse structured output (a table, not prose).

Tell them plainly: **you are building an inventory, not reviewing for bugs.** Then verify what comes back.

### Report the ratio

Tell the reviewer what fraction of the diff needs a rule check rather than a read. That number is the reason this approach works, and it reframes the PR from "116 files" to "the 40 that matter."

## Phase 2 — Build the slice map

**Slices are behaviors, not files.** Derive them from what a user or caller can observe, then map files onto them.

- If the PR introduces new vocabulary (a new enum, concept, or abstraction that other slices depend on), make **slice 0 a primer**: what existed before, what gap forced the change, the new shape, and one table showing where the new states differ. Five minutes here makes every later slice readable.
- Present the map with per-slice file counts and a one-line reason each. **Let the reviewer order and prune it.** Offer a recommendation and say why — narrative order usually beats risk order, because unfamiliar vocabulary makes risky code unreadable.


## Phase 3 — Analyze each slice

Each slice follows the same arc:

1. **Before** — real code from the base revision, plus *why it was that way*. Quote enough to be self-contained.
2. **The change** — the actual diff, annotated. Lead with the smallest thing that is the whole point (often one line).
3. **Call chain down.** Draw the schematic map first — entry point → each hop as `file:line` → the pivot, marked. Then **always show the pivot's actual code**, quoted from the ref (`git show "<ref>:<path>"`): the pivot is the whole reason for the slice, and a bare `file:line` makes the reviewer trust your narration instead of reading the eight lines that would let them see it for themselves. Keep the pointer for pass-through hops — **except** a hop that is *surprising or load-bearing* (a hidden invariant, a second consumer, a guard that has to hold): show its code too, with a one-line note on why it earns the space. Map for the plumbing; code for the parts that decide behavior.
4. **Back up** — what returns, what re-renders, what the user sees. Cover the branches, not just the happy path, and show the code of any branch whose result the reviewer can't predict from its name.
5. **What did not change but touches this** — callers outside the diff, sibling call sites, tests that should have moved.
6. **The reviewer's bench** — positions, with confidence labels, on correctness, performance, architecture, and pattern consistency. Include **what you checked and found fine**, so an absence of findings is defensible rather than an absence of looking.
7. **Adjudicate the prior artifacts that touch this slice** — corroborate, refute, or reclassify. Distinguish *real but inherited from the base branch* from *introduced here*; that distinction usually decides whether something blocks the merge.

### Rules for this phase

- **State positions flatly, with a confidence label.** "Neutral questions are how reviews get vague." Give the reviewer something to disagree with.
- **Concede quickly and without ceremony when they push back correctly.** Their domain knowledge routinely settles things the code cannot — whether an operation touches content, whether a UI state is reachable, whether a product direction is real. Fold it in and move on.
- **Plain over dense — a load-bearing rule, not a style note.** The default failure mode here is expert-to-expert compression: long sentences that each carry three claims and make the reviewer do the unpacking. Density reads as expertise to the author and as work to the reader.
  - **One claim per sentence.** If a sentence carries three, make it three sentences.
  - **Define a domain term the first time you use it**, in a few plain words — then use it freely.
  - **Write for a strong engineer who does not live in this subsystem** — not for someone who already knows it; they don't need the walkthrough.
  - Concrete target — same claim, dense then plain:
    - Dense: *"Two separate suffix-scoped topics is only a coherent design if the bucket notifications filter on the key suffix — which is also the only reason the base code doesn't already infinite-loop on its own write."*
    - Plain: *"There are two SNS topics, one per filename suffix. That split only makes sense if the S3 bucket fires its notifications by suffix — and it does. That same suffix filter is also what keeps the existing code from looping on its own re-upload."*
- **Verify before presenting.** If a subagent claimed it, check it. If you claimed it three messages ago and it now matters, check it again.
- **Distinguish mechanism from confirmed defect.** If reachability depends on something you have not exercised, say exactly that and name what would settle it. Overclaiming once costs more than under-claiming ten times.

## Phase 4 — Cross-slice synthesis

Once every slice is understood, ask what only the whole picture reveals: does the new abstraction earn its keep, is the migration complete, do the pieces agree with each other, what is on a hot path, and which decisions are load-bearing but undocumented.

## Phase 4.5 — Plain-language recap (the comprehension check)

Before you draft the review, restate the whole PR back to the reviewer in plain English. This is the teach-back, and it is for the reviewer's understanding, not the record — its job is to catch a mismatch between what they think they approved and what the code actually does, while there is still time to fix it.

Not the analysis. Not the findings. **What the change *does*,** in terms a competent engineer who has never seen this code would follow:

- **One short paragraph:** what the PR changes and why, plainly.
- **One line per slice:** what it did, no jargon — "sniffs the file header to tell HEIC from AVIF, so each format goes to the converter that can actually decode it," *not* "widens the brand-list predicate at the pivot."
- **The load-bearing assumptions, in plain words** — the handful of things that, if they turned out to be wrong, would break it.

Frame it explicitly as a check, not a summary: **"Here's my understanding of this PR in plain terms — tell me where I've got it wrong."** Then wait. If they correct you, fold it in before drafting — a recap the reviewer had to correct means the review you were about to write would have been wrong too.

## Phase 5 — Draft, approve, post

**Draft everything. Show the reviewer. Post nothing without approval.**

### Composing the review

Order the summary comment as:

1. **How this was reviewed** — the method, briefly. This is not throat-clearing: it tells the author what was and was not covered, and it makes the review's conclusions auditable. Include the coverage-boundary finding from Phase 0.
2. **What's working** — specific, evidence-backed praise. **Placed BEFORE the findings.** Praise placed after findings reads as consolation. Good signal in both directions is the point; a decision that would have been easy to get wrong and was gotten right deserves to be recorded as clearly as a defect.
3. **Would fix before merge** — ranked, each with a one-line mechanism and a pointer to the inline comment.
4. **Fast-follow** — same, shorter.
5. **Design questions that need an answer, not a change** — surface these in the summary even when the evidence lives inline, or they get buried in a file thread nobody opens.
6. **Adjudication of prior artifacts** — what you closed, what you reclassified, what you are pushing back on.

Inline comments carry the evidence. The summary carries the ranking.

### Voice

Write as the reviewer, with their judgment and your legwork. Precise, plain, direct, concise. Short sentences. No hedging where the claim is verified; explicit uncertainty where it is not. It does not need to pass as fully human-authored, but it must read as though the reviewer had a hand in authoring it — because they did. The **plain-over-dense** rule from Phase 3 applies here too — the review prose is where compression creeps back in.

### Posting mechanics — the parts that bite

- [ ] **Re-resolve the head SHA immediately before posting.** `gh pr view <N> --json headRefOid`. A long review outlives its own baseline. If the head moved: check whether any anchor file was touched, whether the merge-base changed, and **whether the new commits invalidate any finding**. Re-verify before firing.
- [ ] **Verify every anchor line falls inside a diff hunk** in the new file, or the API rejects it. Parse hunk headers *anchored*, not greedily — `sed -nE 's/^@@ -[0-9]+(,[0-9]+)? \+([0-9]+)(,([0-9]+))? @@.*/\2 \4/p'`. A greedy `.*+` matches the last `+` in the context text and silently reports every anchor as out-of-hunk.
- [ ] **Never hand-escape markdown into JSON.** Write the bodies as markdown separated by a delimiter, then let `jq -Rs 'split("...")'` do the escaping. Validate the assembled payload — part count, comment count, no short/empty bodies — before posting.
- [ ] Post one review (`POST /pulls/:n/reviews`, `event: "COMMENT"`) carrying the summary as `body` and all inline comments in `comments`. Reply to existing bot/reviewer threads separately via `POST /pulls/:n/comments/:id/replies`.
- [ ] Verify after posting.

## Explaining a function on request

**Only when the reviewer asks.** This is never part of a slice's presentation and never part of what gets posted in Phase 5. It exists because some functions are dense enough that the reviewer wants the whole mechanism explained before moving on.

| The reviewer says something like | Give |
|---|---|
| "walk me through this function in plain terms", "explain this function" | Format 1: sectioned |
| "line by line", "follow the code line by line" | Format 2: line by line |

If it is unclear which they want, give the sectioned one and offer the other in one line.

**The target** is one function. The skill that loaded this file says how to find it. If what the reviewer pointed at is not inside a function (module scope, a type), say so and ask which function they mean. Never guess.

**Read the function before explaining it,** from the side the reviewer is looking at: the head revision for new code, the base revision for old code. Every line number you give must be the real line number in that revision of that file, so it matches what they see. Do not explain from memory of an earlier read.

### Format 1: sectioned

1. **Open with what the function is for,** in one or two sentences: the question it answers or the job it does.
2. **Split the body into its natural passes or phases** (set up / fill / decide, guard / compute / return). Each one gets:
   - a bold label with its line range: **Pass 1, lines 24–35: set up empty lists.**
   - a short paragraph on what it does and why, with a concrete example value where one helps.
3. **Give a small piece the rest depends on its own short section:** a cache check, an early return, a guard.
4. **End with who uses the result,** naming the callers.

Example of the shape (the function builds a lookup in three passes):

> `indexByCategory` answers one question ahead of time: for each category, which items can go in each of its positions? It works in three passes.
>
> **Pass 1, lines 24–35: set up empty lists.** For every category any item reaches, it counts the category's positions and makes one empty list per position. A category that can't be read gets zero lists, which later marks it as unusable.
>
> **Pass 2, lines 36–42: fill the lists.** Each item records which positions it fits. This pass adds the item to each of those lists.
>
> **Pass 3, lines 44–50: mark which categories are usable.** A category is usable only if it has at least one position and none of its lists is empty.
>
> **Lines 20–21 and 53: the cache.** The result is saved, keyed by the input array, so callers that pass the same array reuse one index.
>
> Callers: `listUsableCategories` reads pass 3; `planFill` reads the lists from pass 2.

### Format 2: line by line

1. **Walk the function in source order, from its first line to its last.** Do not skip a chunk because it looks obvious.
2. **Quote each chunk in a fenced code block with the file's line numbers,** then explain it in one to three plain sentences.
3. **Chunk by meaning,** not one line per block. Keep a multi-line call together, and a loop header with its first statement. Leave out lines that hold only a closing brace.
4. **Say what the language does when it is not obvious** and it matters here. In JavaScript, `[].every(...)` is `true`, which is why a `length > 0` check often sits beside it; `?.` silently skips a missing entry.
5. **Tie a chunk to the domain rule it enforces,** where there is one.

Example of the shape:

> ```ts
> 20  const cached = indexCache.get(items);
> 21  if (cached) return cached;
> ```
> Has this exact list been indexed before? If so, hand back that result and stop.
>
> ```ts
> 23  const listsByCategory = new Map<string, Item[][]>();
> ```
> An empty lookup table: category id → one list of allowed items per position.

### Rules for both formats

- The plain-over-dense rule (Phase 3) applies in full: one claim per sentence, and a domain term is defined the first time it is used.
- Reuse what the conversation has already established. Do not re-explain a term the reviewer has shown they know.
- Explain what the code does, as read. If you have a concern about it, state it after the explanation, with a confidence label, not woven into it.

### As inline PR comments

**Only when the reviewer asks** ("make that a PR comment", "split it into inline comments"). A sectioned explanation makes good comments for the *next* reviewer: it explains an unfamiliar function without them having to ask. It is never drafted unasked, and never added to the Phase 5 review unasked.

**There is no PR** in a step review or a feature tour. Say so; there is nothing to post to.

1. **Start from the sectioned version** (Format 1). If the reviewer only saw the line-by-line one, write the sectioned one first and show it.
2. **One comment per section,** anchored at the section's first line in the head revision of the file.
3. **Every anchor must fall inside a diff hunk,** or the API rejects the whole review. Check each with the anchored hunk parsing from Phase 5's posting mechanics.
   - The section's first line is outside every hunk: anchor at the first line of that section that is inside one.
   - No line of the section is inside a hunk: tell the reviewer, and offer to fold that section's text into the nearest comment that has an anchor.
   - No line of the function is inside a hunk, or the function exists only in the base revision: inline comments are not possible. Say so, and offer the explanation as one paragraph in the review summary instead.
4. **Read the PR's existing comments on that file first** (`gh api repos/<owner>/<repo>/pulls/<N>/comments`). When one already explains a section, skip that section or merge into a reply, and tell the reviewer which.
5. **Each comment stands alone.** It opens with `**Explanation:**`, so the author does not read it as a request for a change. Then the section's label and line range, then its paragraph. It defines its own terms and never refers to another comment ("as above", "see the previous comment").
6. **Draft all of them and show the reviewer. Post nothing without approval.** They may approve some and not others.
7. **By default the approved comments join the pending inline comments:** record them in the notes file with file and line, marked as explanations, and post them with the review in Phase 5. They are not findings: leave them out of the summary's ranked lists, and add one line to "How this was reviewed" saying which functions carry explanation comments.
8. **Post them on their own only if the reviewer asks.** Then it is a separate review (`event: "COMMENT"`, a one-line body naming the function), and every item of Phase 5's posting mechanics applies: re-resolve the head SHA, verify the anchors, let `jq` do the escaping, verify after posting.

## Blind-spot taxonomy by change kind

The highest-value findings come from asking **"what class of correctness is nobody checking here?"** Automated passes and mechanical-conformance checks both verify *logical* equivalence. Anything that is not logical equivalence is a systematic blind spot.

| change kind | the blind spot | what to check |
|---|---|---|
| **Rename / mechanical substitution** | **referential** behavior, not logical | identity of values passed into caches, memo boundaries, dependency arrays. A rename that merges two things into one object changes *when consumers invalidate*, which no logical-equivalence check catches. |
| **Extraction of inline code into a shared unit** | **widened preconditions** | the inline version had implicit invariants from its single call site. Enumerate the new callers and ask what each can pass that the original never could. Guards belong in the extracted unit, not the callers. |
| **New member added to an enum / new axis** | **the default when the axis is absent**, and predicates that were 1:1 with members and stop being | find every optional parameter with a default and ask whether the default is right for *every* call site that omits it, or merely for today's. |
| **Permission bypass / capability flag** | **what else the flag turns off**, compounded | trace every consumer of the flag, not just the intended one. Two independently-reasonable bypasses can compose into something nobody designed. The safe default for a bypass is deny, so hand-maintained allow/exclude lists should be derived from a canonical source. |
| **Data healing / normalization** | **cardinality**, not just per-item validity | dropping invalid entries changes collection emptiness, and emptiness is often load-bearing somewhere else. Also ask whether the producer of the bad data was fixed, or only the symptom. |
| **Test adaptation following a rename** | **literals that are no longer valid values** | a renamed identifier with an un-renamed value, kept compiling by a loose type or a mock that bypasses validation. Also: assertions that got looser, and tests that would pass if the feature were deleted. |
| **Context / provider consolidation** | **subscription scope** | which consumers previously read a narrow, rarely-changing source and now read a broad, frequently-changing one. |

Project-specific instantiations of these belong in `.guardian/pr-walkthrough.checklists.md`.

## Machine-authored PR failure modes

Check these on every PR whose description or code was largely model-generated:

- **Branch-internal history described as the baseline.** Over a long authoring session the model's "previously" means *earlier in my session*, not *on the base branch*. It will describe scaffolding it built and tore down as though the reader had seen it. **Diff the description's before-state claims against the merge-base.** On the PR this skill was built from, the description described collapsing two concepts into one; only one of them had ever existed on the base branch.
- **Naming and documentation asserting invariants the code does not hold.** Model-authored code documents intent thoroughly and confidently. When the implementation drifts from the intent, the prose does not — and a type named `StableContextValue` with a paragraph explaining its memoization discipline is *more* dangerous than an undocumented one, because future authors trust it. **Read the JSDoc as a claim to verify, not as a description to accept.**
- **Prior artifacts one revision stale.** Audits and QA runs pin to a commit. Renames invalidate their vocabulary wholesale while leaving them looking authoritative.
- **Design reversals mid-branch.** Check whether commits later in the branch reverse decisions that earlier artifacts (design docs, audits) still describe. A finding closed "as invalid" may have been dissolved by a reversal, which is worth recording — the reasoning is otherwise lost.
- **Over-elaborate rationale for a decision that was never made.** Length of justification does not correlate with correctness.

## Review record

Maintain a running notes file (`config.notesPath`, default a session scratchpad) with the pinned baseline, the classification, per-slice findings, and the reviewer's confirmed reactions. Long reviews outlive a single context window; the notes file is what survives.

At the end, offer to file a final record wherever `config.recordDestination` points. Both of these are per-dev settings — read them from `pr-walkthrough.local.json`, not the committed config. **If neither is set, do not guess a location**: say the record is in the scratchpad, mention that setting `recordDestination` in the local file would file it automatically next time, and let the reviewer say where they want it.
