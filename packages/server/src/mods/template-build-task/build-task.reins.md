---
reins: 1
name: build-task
always:
  - Tests first. Run only the tests the change touches, never the whole suite.
---

## phase tests first
skills: test-driven-development
> Load the test-driven-development skill if this chat has not. Write the tests for this task first and run them: each must fail, for the reason the task names.

## phase build
> Write the least code that makes the new tests pass.

## phase check
> Run the affected tests and the typecheck. Fix what fails, then run them again.

## phase report
> Report in a few lines: the files changed, the tests added, what passed, and anything left open.
