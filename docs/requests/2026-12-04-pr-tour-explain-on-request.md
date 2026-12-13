# Request: plain-terms function explanations, on request, in pr-tour

**Source:** a pr-tour review of a multi-PR feature stack (2026-12-04)
**Applies to:** `skills/pr-tour` (and very likely `skills/pr-walkthrough`; the cleanest home may be a new section in `skills/_shared/pr-review-core.md`)

This file carries three related requests:
1. On-request plain-terms function explanations, with optional PR comments.
2. Denser plain-language explanation in the default tour (see "Related: the default tour is too sparse").
3. Notes that stand out from code comments (see "Related: notes blend into code comments").

## Summary

While touring a PR, the reviewer can point at a function and ask for a plain-language explanation of it. Two formats, both on request only:

1. **Sectioned:** the function split into its logical passes or phases, each explained in a short paragraph with its line range.
2. **Line by line:** the code quoted in small chunks, in order, with buffer line numbers, each followed by a plain-English explanation.

The reviewer can also ask for the sectioned version to become **inline PR comments**, one per section, for other reviewers.

None of this happens by default. It is not part of the slice tour, and it is not part of the PAD / Phase 5 posting step unless the reviewer asks for it.

## Why

The tour's notes are deliberately short (about 80 characters, one claim each). That's right for walking a slice, but some functions are dense enough that the reviewer wants the whole mechanism explained before moving on. In the session behind this request, the reviewer asked "walk me through this function in plain terms", then asked for the same explanation laid out line by line. They called the line-by-line version "much much better", and asked for it to become a standard, reusable request.

The sectioned version also makes good reviewer-facing PR comments: it explains an unfamiliar function to the next reviewer without them having to ask.

## Behavior

### Triggers

Natural-language requests while a tour is loaded, for example:
- "walk me through this function in plain terms" → sectioned
- "line by line" / "follow the code line by line" → line by line
- "make that a PR comment" / "split it into inline comments" → inline comments from the sectioned version

### Resolving the target

1. Run `$PRT where` first, as 3d already requires. Use `file`, `side` and `line`, or `selection` when it is recent.
2. The target is the function that encloses the cursor. Read that function from the side the reviewer is on (head → `headRoot`, base → `baseRoot`), so every line number matches their buffer.
3. If the cursor isn't inside a function (module scope, a type), say so and ask which function they mean.

### Format 1: sectioned

- Open with one or two sentences on what the function is for: the question it answers or the job it does.
- Split the body into its natural passes or phases (setup / fill / decide, guard / compute / return, and so on). Each section gets:
  - a bold label with its line range, e.g. **Pass 1, lines 24–35: set up empty lists.**
  - a short paragraph on what it does and why, with a concrete example value where one helps.
- Cover small but load-bearing pieces (a cache check, an early return) as their own short section.
- End with how other code uses the result, naming the callers.

### Format 2: line by line

- Walk the function in source order. Quote each chunk in a fenced code block **with the buffer's line numbers**, then explain it in one to three plain sentences.
- Chunk by meaning, not strictly one line per block. Keep a multi-line call or a loop header with its first statement together, and skip closing braces.
- Call out non-obvious language semantics where they matter. For example, in JavaScript `[].every(...)` is `true`, which is why a `length > 0` guard often sits beside it; `?.` silently ignores a missing entry.
- Tie each chunk back to the domain rule it enforces, where one exists.
- Reuse context already established in the conversation.

### Inline PR comments (only on request)

- One comment per section of the sectioned version, anchored at the section's first line. That line must fall inside a diff hunk; use the core's anchored hunk parsing.
- Skip or merge a section an existing PR comment already explains, and say so.
- Write each comment so it stands alone: label, line range, explanation. It must not depend on the other comments being read first.
- Draft, show, and post only on approval. By default the comments join the pending inline comments and go out with the review in Phase 5. Post them standalone only if the reviewer asks.

### Style

- The core's plain-over-dense rule applies in full: one claim per sentence, and define a domain term on first use.
- Answer in the Claude pane, not as tour notes. A long explanation breaks the note discipline. Leave the loaded tour untouched unless the reviewer asks for the explanation as notes or a stop.

## Related: the default tour is too sparse

This is separate from the on-request explanations above, and just as important. The current note discipline (about 80 characters, one claim, one to three notes per stop, `more` used sparingly) was chosen so the tour wouldn't overwhelm. In practice it read **too sparse**: the reviewer wants more plain-text explanation built into the tour itself, in the style of the sectioned explanation above.

What to change, as the starting direction (the implementer should propose specifics):
- Give every stop a plain-language `more` explanation by default, not "only when something cannot be split". It should be a short paragraph or two on what this code does, why it's shaped this way, and what to look at. It's still plain-over-dense, but it explains rather than labels.
- Keep the pinned notes short, since they share the line with the code. Loosen the note count where a stop's logic has distinct parts: one note at the start of each pass or phase, labelled like the sectioned format ("Pass 2: fill the lists").
- For the pivot function of each slice, consider including a sectioned explanation (passes with line ranges) in the stop's `more` without waiting to be asked.
- Update the slice intro guidance in 3c to match. It's what the reviewer reads before walking, so it can carry a bit more context.
- Revisit the SKILL.md wording that pushes the other way: "Note discipline — the reason this skill exists", "Use `more` only when something truly cannot be split: … at most ~8 lines", "A note is short because the analysis behind it was done". The goal is still no restating the code, but the bar for explanatory text should be lower.

## Related: notes blend into code comments

The `◀` explain notes are hard to spot. `nvim/lua/pr-tour/init.lua:14` links `PrTourNote` to `Comment`, so in most colour schemes a note is drawn in the same muted grey as the code comments beside it. The reviewer wants to see at a glance which lines carry a note.

- Change the default link to something that stands apart from comments. In the session, `DiagnosticVirtualTextInfo` was applied live as a stopgap; it has a tinted background in many schemes. Keep `default = true`, so users can still override it.
- Consider a sign-column marker for explain notes too (today only findings get one: `◆` via `PrTourFinding`, `render.lua:207`). A distinct glyph, e.g. `▎` or `●`, in an info colour would let the reviewer scan a file's notes from the gutter.
- Mention the `PrTourNote` / `PrTourFinding` groups in the README's PR Tour setup, so users know they can restyle them.

## Open questions for the implementer

- Should a sectioned explanation also be loadable as a temporary tour stop, with one note per section at its first line? That might be useful, but it conflicts with the one-to-three-notes rule.
- Should pr-walkthrough get the same request? It already answers in prose, but the line-by-line format and the PR-comment conversion would carry over unchanged.

## Illustrative example

The target is a function, `indexByCategory`, that builds a lookup ahead of time in three passes. The code and line numbers are illustrative.

### Sectioned

> `indexByCategory` answers one question ahead of time: for each category, which items can go in each of its positions? It works in three passes.
>
> **Pass 1, lines 24–35: set up empty lists.** For every category any item reaches, it counts the category's positions and makes one empty list per position. A category that can't be read gets zero lists, which later marks it as unusable. The `continue` on line 26 skips categories it has already seen.
>
> **Pass 2, lines 36–42: fill the lists.** Each item records which positions it fits. This pass adds the item to each of those lists.
>
> **Pass 3, lines 44–50: mark which categories are usable.** A category is usable only if it has at least one position and none of its lists is empty.
>
> **Lines 20–21 and 53: the cache.** The result is saved, keyed by the input array, so callers that pass the same array reuse one index.
>
> Callers: `listUsableCategories` reads pass 3; `planFill` reads the lists from pass 2.

### Line by line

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
>
> *(…continues to the end of the function in the same pattern: quote the chunk, explain it plainly.)*

### Inline comments derived from the sectioned version

Three comments, at lines 24, 36 and 44 (one per pass). The cache section is skipped when an existing author comment already explains it.
