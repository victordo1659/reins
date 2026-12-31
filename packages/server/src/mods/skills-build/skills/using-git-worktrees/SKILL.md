---
name: using-git-worktrees
description: Use when starting feature work that needs isolation from the current workspace, or when parallel tasks each need their own copy of the project
---
# Using git worktrees

A worktree is a second folder of the same repository on its own branch, so work in it does not disturb the files here. The commands below work in PowerShell and bash.

## 1. Look first
```
git status --short
git branch --show-current
git worktree list
git rev-parse --path-format=absolute --git-dir --git-common-dir
```
- If the last command prints two different folders, you are in a worktree already. Do not make another one for your own work. Copies for parallel tasks can still be made from it.
- A new worktree starts from a commit. Changes that are not committed are not in it. If the task needs the user's uncommitted work, tell the user; do not commit or stash it for them.

## 2. Make it
Use the folder that the user, the project or the playbook names, else `.worktrees/` in the project. Git must ignore it, or the whole copy can end up in a commit:
```
git check-ignore .worktrees/x
```
If that prints nothing, add the line `.worktrees/` to the file that `git rev-parse --git-path info/exclude` names. That file is only on this computer, so the project's `.gitignore` stays as it is.
```
git worktree add .worktrees/<task> -b <branch>-<task>
git -C .worktrees/<task> log -1 --oneline
```
The second command must show the commit you want to build on. To start from another one, put it at the end of the first command. If git refuses, read why: a branch can be open in one worktree only. If it cannot be made at all, say so and work here.

## 3. Work in it
- Use its folder for every command and every path. The same file here is another copy.
- Ignored files are not in it: installed packages, build output, `.env`. Install nothing unless the user asked. If the tests cannot run without it, say so.
- Run the tests you will rely on once before you change anything. A failure that was there before is not yours, but name it in your report.

## 4. Finish
Look at `git -C <folder> status --short` and the diff, and commit there what belongs to the task. Merge the branch from the main folder. Then:
```
git worktree remove .worktrees/<task>
git branch -d <branch>-<task>
```
Both refuse when work would be lost. Find out what is left there; do not use `--force` or `-D` to get past it. Remove only worktrees that you made.
