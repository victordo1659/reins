# W44 final review (read-only)

Review the whole W45 "Split layout" change on branch feat/w45-split in E:/coding/reins-wt-w45: `git diff 06057a8 HEAD -- packages`. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Context: docs/plan/w45-plan.md (the "Lead fixes after the review" section at the end wins), docs/plan/w45-review.md, the builders' reports docs/plan/w45-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- Every review fix in the plan's lead-fix section holds: clicks in the focused pane change nothing; `selected`, the hash and the status bar always follow the focused pane, and a refused "Discard unsaved changes?" cancels the drop; panes that do not move never remount (scroll kept); the side grip lines up at 1360 px and below.
- The W42 keys and Esc act on the focused pane only, in the app and the desktop shell; two panes showing the same chat; a saved layout naming a deleted or archived chat; a pane whose last tab closes; small windows.
- Accessibility: split bars and grips have a role, a name and keyboard resize; focus is visible and lands somewhere sensible after a move, a close or an archive.
- A narrow pane: the chat header squeezes (the title is cut and a "Run other" button wraps to two lines in a quarter pane at 1280x800, see E:/bench/w45-four.png). Say what the header should drop or fold at small widths.
- Tests whose meaning weakened, guard dodges (code renamed to pass no-kind-branch), dead code, duplicated helpers.
Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Short. Plain words, no em dashes.
