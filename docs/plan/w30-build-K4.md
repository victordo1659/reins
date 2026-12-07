# W30 K4: Knowl recall card in reins ask

You are a builder in the Reins repo (worktree E:/coding/reins-wt-w29, branch feat/w30-lean). Do NOT git add, commit, stash, checkout or reset. Do not list processes. Read `docs/plan/w30-spec.md` and `docs/plan/w30-plan.md` (v2) first; they are the spec. Each change gets a test that is red without it: check by putting back HEAD's version of the source file, running the test, and restoring (say which tests went red). Run tests with `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>` (big groups crash vitest on Windows: keep groups small). Then `/d/nodejs/node node_modules/typescript/bin/tsc --noEmit -p .` and eslint on changed files. Another builder works in the same tree on other files: touch only the files your tasks name. Report (plain words, short bullets, no em dashes) to `docs/plan/w30-report-K4.md`. No Docker. The paid real check below is allowed.

HEAD is 5c3c9c2. Read docs/plan/w30-report-K3.md first.

## The gap
The Knowl recall card (memory.ts `beforeTurn`, a `<memory>` block in front of each user message) never shows in `reins ask`: every `reins ask` starts Knowl cold and the card waits only 1.5 s, so the first (and only) message goes without it ("Memory is starting." in the log). In a running desktop chat Knowl is warm and the card works.

## Do
Start the Knowl slot for the project as early as possible in `reins ask` (when the folder is known, before or while the chat is created and the model is being set up), and on the FIRST message of a chat let the card wait for a Knowl that is already starting up to a bounded time (for example up to 8 s, configurable constant), then go without it. Later messages keep the short wait. Never block when Knowl is off or failed. Find the simplest place (the memory mod's slot start in memory-knowl/index.ts, the ask path in cli/ask.ts or the server's session open). Test: a fake Knowl that takes 3 s to start still gives the first message a card; one that never starts does not delay past the bound.

Real check (allowed, about $0.05): `/d/nodejs/npm run build`, then in E:/bench/w30/probe-k2 (Knowl store already holds the fly.io nrt decision) run `/d/nodejs/node E:/coding/reins-wt-w29/packages/server/dist/cli.js ask --yes "Where do we deploy this project, which region, and should I add Prisma?"` (unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN) and show from the conversation file (~/.reins/conversations, newest) that the first user message carried the <memory> card and whether the agent still called knowl_query.
