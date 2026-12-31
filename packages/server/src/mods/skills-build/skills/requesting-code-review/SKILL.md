---
name: requesting-code-review
description: Use when completing tasks, implementing major features, or before merging to verify work meets requirements
---
# Requesting code review

A reviewer with fresh eyes finds what you no longer see. Give it exactly what it needs, never the story of this chat: it should judge the work, not your reasons. Review after a large feature and before a merge; also when you are stuck or before a large refactoring. "It is simple" is no reason to skip it.

## How
1. Find the range: the commit you started from and `HEAD`.
2. A helper that only reads runs no commands, so write the change to a file for it: `git diff --output=<file> <start>...HEAD`. Use a file that git ignores, and delete it after the review.
3. Call `reins_helpers` once, with no `files` on the tasks, so that nobody writes. Give each reviewer another question: one looks for bugs, one compares the work with what was asked. A helper sees nothing of this chat, so put the whole brief in its prompt.
4. Check each finding in the code before you act on it.

To review a plan, give its path instead of a diff. Ask one reviewer to check every file, line and name in it against the code, and one to look for missing requirements and missing tests.

## The brief
```
Review this work. Only read; change nothing. Do all of it yourself.
What was built: <one or two sentences>
What was asked: <path of the plan, or the requirements>
The change: <path of the diff file>. Open the source files around it where you need to.
Your question: <bugs, or missing requirements and broken rules>

Check: does it do what was asked, all of it, and nothing else? Errors, empty and wrong input, two things at once, security, old data. Do the tests check real behavior, and would they fail without the change?
Where the request is silent, judge by what a reasonable person who uses this would expect.

For each problem: file and line, what goes wrong and with which input, why it matters, and the fix if it is not plain.
Sort them: Critical (wrong results, lost data, security), Important (missing part, bad error handling, missing test), Minor (the rest).
List only problems you can show in the code. Say what you could not check, and what you left out as not asked.
End with one line: ready, ready after fixes, or not ready, and why.
```

## After it
- Fix Critical and Important problems before you go on. Fix a Minor one if it is cheap, else name it in your report.
- A reviewer can be wrong. If so, say why, with the code or a test that shows it. Do not change good code to please it, and do not drop a finding without a word.
