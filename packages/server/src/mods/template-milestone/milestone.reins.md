---
reins: 1
name: milestone
always:
  - Never open a real desktop window or move the real mouse in a test.
  - Never run npm ci or npm install unless the user asked for it.
  - Never run a build and a typecheck at the same time.
  - Read a file in this chat before you edit it.
  - Run only the tests the change touches, never the whole suite.
---

## phase plan
skills: writing-plans
> 1. Plan. Load skill:writing-plans with reins_load now and follow it. Write the plan to a file in the project: the tasks in waves, the exact files of each task (no file in two tasks of a wave), and the test that fails first. Commit it on a branch of its own, never on main, and never push.

## phase review the plan
skills: requesting-code-review
> 2. Review the plan, once. Load skill:requesting-code-review with reins_load now. Give the plan's path to two helpers that only read (one reins_helpers call, no files): one checks every file and line it names, one looks for missed asks, missing tests and a file in two tasks. Fix the plan and commit it.

## phase build
skills: dispatching-parallel-agents, using-git-worktrees, test-driven-development
> 3. Build. Load skill:dispatching-parallel-agents and skill:using-git-worktrees with reins_load now. For each task run git worktree add .worktrees/<task> -b <branch>-<task>, and put .worktrees/ in the file that git rev-parse --git-path info/exclude names. Skip the install step of that skill. Then give all tasks of the wave to reins_helpers in ONE call. Each gets files [".worktrees/<task>/**"], skills ["test-driven-development"], and a prompt with its folder, the whole task text and the rules above. Build a wave of one task yourself, and commit it on your branch. If Reins answers "Not now", build the tasks here one at a time and commit each on your branch: load skill:test-driven-development first.

## phase merge
> 4. Merge. No skill. Read the diff of each worktree and commit it there, then merge the branches into yours one by one. Remove each worktree right after its merge. Run the tests the merged change touches, then the typecheck. Commit every change you made here yourself. Start the next wave from the merged branch.

## phase final review
skills: requesting-code-review
> 5. Final review, once. Load skill:requesting-code-review if this chat has not. Make the .worktrees folder if it is missing and put .worktrees/ in the file that git rev-parse --git-path info/exclude names. Run git diff --output=.worktrees/review.diff <start>...HEAD. Give that file and the plan to two helpers that only read: one looks for bugs, one for missed asks and broken rules. They list real problems only, each with its file and line.

## phase fix
skills: test-driven-development
> 6. Fix, one round. Load skill:test-driven-development with reins_load now. Group the problems by file. Give the groups that share no file to reins_helpers in one call, with their files and skills ["test-driven-development"]; fix the rest here. Each fix starts with a failing test. Run the touched tests, then the typecheck. Commit the fixes. Remove the worktrees that are left and delete .worktrees/review.diff. Report what changed, what passed and what is open.
