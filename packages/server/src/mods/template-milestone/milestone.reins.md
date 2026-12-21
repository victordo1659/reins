---
reins: 1
name: milestone
always:
  - Plain words. Run only the tests the change touches, never the whole suite.
---

## phase plan
skills: writing-plans
> Load the writing-plans skill and follow it. Write the plan: tasks in waves, the exact files of each task, and the tests that fail first. Save it in the project.

## phase review the plan
> Review the plan once as a strict reviewer: wrong facts, missing tests, two tasks that change the same file. Fix the plan.

## phase build
skills: test-driven-development, dispatching-parallel-agents, using-git-worktrees
> Build the tasks of each wave. Give each task to a builder in its own copy: reins_parallel for 3 or more big tasks in different folders, else reins_helpers with each task's files. Tell each builder to follow test-driven-development: the failing test first, then the code, then only the affected tests and the typecheck. If Reins answers "Not now", build the tasks one at a time in this chat, the same way.

## phase merge
> Merge the builders' work and settle any conflict. Run only the tests the merged change touches, and the typecheck.

## phase final review
skills: requesting-code-review
> Review the whole diff once as a strict reviewer. List real problems only, each with its file and line.

## phase fix
> Fix the problems from the review in one round. Run the affected tests again. Report what changed, what passed and anything left open.
