---
name: systematic-debugging
description: Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes
---
# Systematic debugging

**No fix before you know the cause.** A fix for a symptom hides the fault and often adds another. This holds most when the fix looks obvious, when time is short, and when a fix has already failed.

## 1. Find the cause
1. Read the whole error and stack trace: message, file, line, code.
2. Reproduce it with one command or a few exact steps. If it does not happen every time, collect more facts; do not guess.
3. Look at what changed: the diff, the last commits, packages, config, the machine.
4. With several parts in a chain (a job, a build, a service, a database), log what goes into and comes out of each part. Run once, and see at which step it goes wrong. Never print a secret; print whether it is set.
5. Follow the bad value back: where it shows, who passed it, who passed it to them, until you reach the place that made it. Fix it there, not where the error shows.

## 2. Compare
Find code in this project that works and does nearly the same. Read it in full. List every difference, also the ones that seem not to matter, and what each side needs: settings, order, environment.

## 3. Test one idea
Say it in one sentence: "The cause is X, because Y." Make the smallest change that can prove it wrong, one thing at a time. If it was wrong, undo that change and form a new idea from what you saw. Do not stack changes. If you do not understand something, say so and look it up.

## 4. Fix it
1. Write a failing test that reproduces the bug, or a small script when there is no test setup. See it fail.
2. Make one change, at the cause. No other improvements.
3. Run the test and the others the change touches. Check that the first symptom is gone.
4. If bad data came through several layers, add a check where it enters. Add more only where another way in exists.

**If the fix does not work,** undo it and go back to step 1 with what you learned. **After three failed fixes, stop.** When each fix shows a new problem somewhere else, the design is wrong, not the last idea. Tell the user what you tried, what each try showed and what you would change in the design, before a fourth.

## Signs that you are guessing
- "Quick fix now, look into it later."
- "It is probably X", with nothing seen that says so.
- Several changes before one test run.
- A longer timeout or a retry with no known reason. For a flaky test, wait for the condition, not for a time.
- "One more try", after two.

Go back to step 1 when you see one.

## No cause found
Most of the time the search was not finished. If the cause really is outside the code (timing, network, another service), write down what you checked, handle it (retry, time limit, clear error) and log enough to catch it next time. Report it as not proven.
