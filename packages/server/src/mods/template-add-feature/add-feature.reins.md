---
reins: 1
name: add-feature
always:
  - One test at a time.
---

## repeat
until: llm says "every requirement has a test" and tests pass
max: 8

### phase red
> Write exactly one failing test for the next requirement.

### phase green
> Write the least code that makes the new test pass.

### phase try
> Run the project's test command and read the result. Say which tests still fail, if any.

## whenever attempts > 3
now: what did you verify?
