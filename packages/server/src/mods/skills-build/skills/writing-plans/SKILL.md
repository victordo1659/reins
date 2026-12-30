---
name: writing-plans
description: Use when you have a spec or requirements for a multi-step task, before touching code
---
# Writing plans

Write the plan for a good engineer who has not seen this codebase or the request. They can write the code once they know the exact interface and the exact test. What they cannot know is what you decided: which files, which names and signatures, which values, which tests prove each task. Write that down, and nothing they can work out alone.

Read the code the plan touches first. Name only files, functions and commands you have seen or that a task creates. Save the plan where the user or the playbook says, else with the project's other plans.

## Before the tasks
- Independent parts that each work alone get a plan each. Say so instead of making one large plan.
- List the files to create or change and what each is for. One clear purpose per file; what changes together stays together. Follow the patterns of the codebase and restructure nothing on the way.

## Size of a task
A task is the smallest piece with its own test that a reviewer could refuse while accepting the one next to it. Setup, config and docs belong to the task that needs them. Each task ends with something that can be tested alone.

## The plan file
```markdown
# <Feature> plan

**Goal:** one sentence.
**Approach:** two or three sentences.
**Request:** where the spec is, or the request in the user's words.

## Rules for every task
Versions, limits, names and exact wording from the request, one line each.

## Easy to miss
Up to five inputs or failures that the request implies and no task tests yet, the most likely first, each with what a reasonable person expects. Then add a test for each to the task that owns the code.

### Task N: <name>
**Files:** create `path`, change `path`, test `path`
**Uses:** exact signatures from earlier tasks
**Gives:** exact names, parameters and return types that later tasks use (whoever builds a task sees only that task)
- [ ] Write the failing test: its name and its assertions as code, with the exact values
- [ ] Run it: the command, and the failure you expect
- [ ] Write `name(input: Type) -> Type` in `path`, with one line on the approach if a choice is left
- [ ] Run it again: the command, and what a pass looks like
```

A step is good when exactly one reasonable thing can be written from it. "Handle edge cases" or "add tests" decides nothing. A function body that the signature and the test already settle is too much; write a body only for an algorithm they do not settle.

## Check it yourself, once
1. Each requirement has a task. Add what is missing.
2. Each step decides something, and none is a copy of the code to come.
3. Names and types are the same in every task.
4. Each line of "Easy to miss" has its test. An empty list means you looked and found none.
5. A plan much longer than the request is the program written twice. Cut it.

Fix what you find. Then go on with the job as the user or the playbook says.
