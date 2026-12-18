# W41 T7 report: Playbook

## Changed (CSS only, CRLF kept, `tokens: pending` marker removed)
- `packages/app/src/playbook.css`
  - Removed `sx-wiggle`, `sx-nudge`, `sx-bump`, `sx-float`, `sx-bob`, `sx-sweep`, `sx-orbit`, `@property --spin` and both conic pseudo-elements.
  - Kept `sx-glow`, `sx-blink`, `sx-lnin`, `sx-wire`; they use `var(--ease)` (the step and linear ones stay as they are).
  - Sizes, radii, weights and spacing are on tokens. `.sx-menu` is `--r-card` with `--row` rows. Focus rings use `--focus`.
  - `.sx-livelog .ln.old`: `opacity: .7` -> `--t3`.
- `packages/app/src/canvas.css`: removed the orbit ring, `cv-pop`, `sx-bob` and `sx-wiggle` uses; nodes `--r-card`, tiles `--r-ctl`, weight 500, type tokens.
- `packages/app/src/menu.css`: `.cv-add` is `--r-card`, rows at least `--row`, "More" heading `--fs-read` 500, fade with no scale, `--focus` ring.
- `packages/app/src/inspector.css`: focus ring `--focus` (this file had no marker).
- `packages/app/src/window.css`, `viewer.css`: tokens only.
- `ContextMenu.tsx`: not changed; the menu only needed CSS.

## Done differently
- Ports, plus buttons, the model disc, its diamonds and the link handle sat on off-grid offsets. Each is now a grid value plus a 1 or 2 px margin or a transform, so they keep their place under the wires. The link handle moves 1 px at most.
- Compact view: the loop body indent is 16 + 12 px (was 15 + 14).
- The `.bpanel h3` rule carries the 15/500 kind heading for the Inspector.
- `.cv-add` rows with a hint line are taller than `--row`; `--row` is the minimum.

## Tests
- No test edited, none added (look only; the token test now checks these files).
- `tokens.test.ts`: 35 passed.
- All of `packages/app/test`: 130 files, 1609 passed.
- Browser, one file at a time after a build: `canvas-chips` 3, `canvas` 2, `live` 1, `memory-page` 1, `skill-ui` 3, `smoke` 3, `w2c` 1, all passed.
- `tsc --noEmit` at the root and in `packages/app`: clean.
- eslint: not run, only CSS and this report changed.

## Screenshots
- `spike/tmp/w41-shots/T7/before/` and `.../after/`, dark and light.
- Screens: `playbook`, `pb-fit`, `pb-inspector`, `pb-context`, `pb-add`, `pb-text`; `after` also has `pb-far`.
- The `pb-*` screens were added to my copy of the harness only.
- The mockup has no Playbook screen, so the look follows the plan and audit.
- A running or waiting node is not in any shot. `live.browser.test.ts` covers its animations; its glow was not checked by eye.

## Left
- `LiveLogView.tsx:28-38` still adds the `.bump` class, which no CSS uses now. The file is not T7's; T10 can delete that effect.
- **Harness bug for the lead:** every copy used the same temp folder (`w41-shots-fixed`), so builders running at once delete each other's files ("No playbooks yet"). I renamed it in my copy only. `E:/bench/w41-shots/zz-shots.browser.test.ts` needs a per-task name.
- The harness copy is deleted from this worktree.
