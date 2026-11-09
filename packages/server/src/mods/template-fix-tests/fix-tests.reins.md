---
reins: 1
name: fix-tests
budget: { turns: 80, minutes: 60, usd: 4.00 }
always:
  - Do not change a test just to make it pass. Fix the code it checks.
---

## repeat
until: tests pass
max: 4

### phase fix
> Find out why the tests fail, then make the smallest change to the code that fixes it.

### phase try
> Run the project's test command and read the result. Say which tests still fail, if any.
