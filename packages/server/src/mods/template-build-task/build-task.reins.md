---
reins: 1
name: build-task
always:
  - Never open a real desktop window or move the real mouse in a test.
  - Never run npm ci or npm install unless the user asked for it.
  - Never run a build and a typecheck at the same time.
  - Read a file in this chat before you edit it.
  - Run only the tests the change touches, never the whole suite.
---

## phase tests first
skills: test-driven-development
> 1. Load skill:test-driven-development with reins_load now and follow it. If the task is a list of separate fixes, group them by file and give the groups that share no file to reins_helpers in ONE call: each with its files, skills ["test-driven-development"], and a prompt with the whole fix text and the rules above. Do the rest here. Write the test first, run it, and see it fail for the reason the task names.

## phase build
> 2. Make the smallest change that passes the test. No new skill.

## phase check
> 3. Run the tests the change touches, then the typecheck. When one fails and the cause is not plain, load skill:systematic-debugging with reins_load before you try a fix.

## phase report
> 4. Report in a few lines: the files changed, the tests added and seen failing, what passed, and what is open.
