---
name: test-driven-development
description: Use when implementing any feature or bugfix, before writing implementation code
---
# Test-driven development

Write the test, watch it fail, write the least code that passes. If you did not see the test fail, you do not know that it tests the right thing.

**No production code without a failing test first.** This holds for features, fixes, refactoring and changed behavior. If you wrote code before its test, delete that code (only your own, never the user's) and write it again from the test. Do not keep it to look at. Leave the test out only for a throwaway prototype, generated code or plain config, or when the user says so, and then say it in your report.

## The cycle
1. **Red.** Write one small test for one behavior. Its name says what should happen. Use the real code; replace only what is slow or outside the project.
2. **See it fail.** Run it. It must fail on the assertion, because the behavior is missing. A typo or an import error is not that failure: fix it and run again. If it passes at once, it tests something that already works: change the test.
3. **Green.** Write the simplest code that passes. No extra options, no other cleanup.
4. **See it pass.** Run it and the other tests your change touches. Run the whole suite only when the task or the project asks for it. If the test fails, fix the code, not the test. Name every other failure you saw in your report, also one you did not cause.
5. **Refactor.** Remove copies and improve names while the tests stay green. Add no behavior.
6. Take the next behavior.

A bug gets a test that reproduces it before the fix. To prove an existing fix, take out only the cause, see the test fail, and put it back.

## A test worth having
- Before you write it, name the change in the code that should make it fail. If only a deliberate decision could (a constant, exact wording, private structure), test the behavior that depends on it instead.
- Write the expected value by hand. A value made by the code under test, or its helpers, always agrees with it.
- Check what the code does, never that a mock is there. Know the side effects of a function before you replace it, and give a fake the whole shape of the real data.
- Test your own code, not the framework.
- Keep helpers that only tests use out of production code.
- Wait for a condition with a time limit, not for a fixed time.
- At the end, ask whether a wrong branch, a wrong argument, a missing side effect or an empty input would turn some test red.

## Excuses
| Excuse | Answer |
|---|---|
| Too simple to test | Then the test takes a minute. |
| I will test after | A test that passes at once proves nothing. It checks what you built, not what was asked. |
| I tried it by hand | Nobody can run that again. |
| Deleting this work is a waste | The time is spent either way. Code you cannot trust costs more. |
| I need to explore first | Fine. Throw the exploration away, then start with a test. |

Hard to test means hard to use: make the interface simpler. If you still do not know how to test it, write the call you wish you had and its assertion first.

## Before you say it is finished
Each new behavior has a test, you saw each one fail for the right reason, the tests you ran pass, and their output shows no new errors or warnings.
