---
name: dispatching-parallel-agents
description: Use when facing 2+ independent tasks that can be worked on without shared state or sequential dependencies
---
# Dispatching parallel agents

Give each independent problem to its own helper and let them work at the same time. A helper knows only what you write to it. That keeps it on its task and keeps your own context free to lead.

## When
Use it for two or more parts that need nothing from each other: test files that fail for different reasons, separate modules, separate questions.

Do it yourself, or one after the other, when:
- one fix may solve the others too: look into them together first;
- you do not know yet what is broken;
- the parts write the same files, or share a port, a database or a build folder.

## How
1. **Split** by what is broken or built, not by step. Write down the files of each part. No file is in two parts. Files that all need (module lists, build files, lock files) are yours, and you change them after.
2. **Write each task** so that it can be done with nothing else:
   - its folder and its scope: one module or one test file;
   - the goal, and how to check it: the command and what a pass looks like;
   - the facts: error text, test names, signatures, the rules of the project;
   - the limits: what not to change;
   - what to send back: the cause, what changed, what was run and its result, what is open.
3. **Send all of them in one `reins_helpers` call**, 2 to 6 tasks. `files` is all that a helper may write; a helper without it only reads and runs no commands. A helper cannot load a skill, so name the ones it needs in `skills`. If the answer is "Not now", do the parts here, one at a time.
4. **Check the results.** Read each answer and then the diff itself; a helper can be wrong and sound sure. Look for changes that clash and for files outside a task. Then run the tests that the changes touch together.

## A good task
```
Folder: packages/api. Fix the 2 failing tests in test/abort.test.ts:
- "keeps partial output on abort": expects 'interrupted at' in the message, gets ''
- "counts pending tools": expects 3, gets 0
Both began with commit abc123, which made abort async.
Find the cause first. Do not make a timeout longer. Change only src/abort.ts and that test file.
Check: npx vitest run test/abort.test.ts passes.
Send back: the cause, what you changed, the test result, what is open.
```
"Fix the tests" is too wide, names no facts, sets no limit and does not say what to send back.
