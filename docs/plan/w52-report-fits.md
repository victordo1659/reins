# W52 fix: the per-message note let noise in

Branch `fix/w52-fits`. Not committed.

## The bug

Message: "I want to add a Copy chat id item to the chat menu in the app. Do not edit any files. Tell me in 5 lines how you would go about it and which of my skills or playbooks you would use."

Note before: `Suggested: skill:skill, block:playbook, skill:localsend-send, playbook:template-explain, skill:copywriting, tool:reins_background.`

Two causes in `packages/server/src/finder.ts`:

1. `fits()` let any hit with `score > 0` through, so one shared word was enough ("copy" gave copywriting, "files" gave localsend-send, "chat" gave reins_background, "skills" stemmed to "skill" gave skill:skill, "playbooks" gave block:playbook).
2. A bare kind word in a message could be an exact name: "skill" in a message named `skill:skill` (tier 1, ahead of every scored hit).

## What changed

- `fits()` now uses the same floor as `suggest()`: a trigger, an exact name, or `strong` (the name and one line share 2 telling words with the message, one more per 20 distinct words). The doc comment says so.
- New `KIND_WORDS` set (skill, skills, playbook, playbooks, tool, tools, mod, mods). In a message, a name whose words are all kind words is never an exact name (so the id `skill:skill` and the name `skill` both stop matching). Names that hold any other word still match as before. `find()` (the whole-text rule) is unchanged.
- `suggest()` is kept: it is still called by `learn-pass.ts:176` and `session.ts:2552`.

## The test

`packages/server/test/finder.test.ts`, in the W52 describe: `fits: the owner's "Copy chat id" message gets no noise, and bare kind words are not exact names`. Catalog: 40 filler skills plus skill:skill, block:playbook, skill:localsend-send, playbook:template-explain, skill:copywriting, tool:reins_background, playbook:template-add-feature, with their real one lines. It checks:

- none of skill:skill, block:playbook, skill:localsend-send, skill:copywriting is in the note;
- the note is empty;
- `which skill fits here` gives nothing (this one fails with the floor fix alone, because "skill" was an exact name).

Before the fix it failed (`expected [ 'skill:skill', ...(5) ] to not include 'skill:skill'`); after, it passes.

## template-add-feature is dropped by the floor

Its name and one line ("template-add-feature: Writes one failing test at a time and the code that makes it pass, until every requirement has a test.") share only "add" with the message, and "add" has 3 letters, under the 4 letter bar for a telling word. "feature" is not in the message. The floor needs 3 telling words here (36 distinct words). So the note after the fix is empty, not noise. Getting it in would need the message to say something like "add a feature", or a trigger on the playbook; that is a separate change.

## Note after

No note at all for this message (no `Suggested:` row, no `[Reins note ...]` block).

## Checks run

- `finder.test.ts`: 65 passed. No existing assert needed a change; none held only because of the loose floor (the W52 fits tests use triggers or 2+ telling words).
- `discovery.test.ts`: 1 passed.
- Also the other server test files that read the note: cli-ask-review, loop-host-notes, mcp-trigger-e2e, restore-routes, session-loader, skills-index, tool-mods: all passed. `palette.browser.test.ts` was not run (it opens a browser).
- `tsc --noEmit -p .` and `-p packages/app`: clean.
- eslint on `finder.ts` and `finder.test.ts`: clean.
- CRLF kept in both files.
