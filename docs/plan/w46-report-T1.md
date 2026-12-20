# W46 T1 report: the route seam

## Files changed
- `packages/server/src/mods/types.ts`: `Provides.routes`, `RouteReq`, `RouteReply`, `TextHit`, `RouteHost`, `RouteFactory`, `RegisteredRoute`, `ModApi.registerRoute`.
- `packages/server/src/mods/loader.ts`: `registerRoute` in `buildApi` (tool kind only, `has('routes', ...)`, a held name refused unless `may`); `OWN_LIST` gets `['route-impl', 'routes']`.
- `packages/server/src/mod-kinds/shared.ts`: `CORE_ROUTES`, `ROUTE_NAME`; `toolProblems(raw, id, keys = ['tools'])`.
- `packages/server/src/mod-kinds/tool.ts`: passes `['tools', 'routes']`; trust line "It answers the app at: /api/x." (tools line left out when there are none).
- `packages/server/src/store.ts`: `findText` (one prepared statement) and its redacting line.
- `packages/server/src/server.ts`: `routeHost`, `modRoute` (a `WeakMap` of handlers); `dispatch` ends with `return modRoute(req, url)`.
- `packages/server/src/mods/README.md`: "Routes" under Tool mods.
- New: `packages/server/test/mod-routes.test.ts`, `packages/server/test/fixtures/mods/toy-route/{mod.json,index.js}`.
- `docs/plan/w46-report-T1.md` (this file). `no-kind-branch.allow.json` needed no change.

## Tests run
- `mod-routes.test.ts`: 14 tests. Before my change: 11 failed, 3 passed. After: 14 passed.
- `mods-loader.test.ts` 110 passed. `server.test.ts` 38 passed. `toy-provider.test.ts` 7 passed.
- Guards: core `no-kind-branch` 30, `no-style-literal` 10, `no-cli` 3, `no-emdash` 1, `no-login` 13 (server), `no-memory-name` 4, `no-provider-name` 3, app `tokens.test.ts` 51: all passed. (`no-style-literal` runs in the core project.)
- `tsc --noEmit -p .` and `-p packages/app`: clean. eslint on the changed files: clean.
- No app code changed, so the app tests were not run. No browser test in this task.

## Done differently
- Review item on shared `toolProblems`: it takes a `keys` argument; only `tool.ts` passes `routes`. A scheduler or channel mod that lists routes is refused ("`provides.routes` is not something a scheduler mod can add"), tested. A routes-only tool mod loads (no `.tools!` crash); a tool mod with neither list is refused.
- Review item on route names: checked with the URL pattern `^[a-z][a-z0-9-]{0,39}$`, so `Toy_x` is refused at load.
- The `CORE_ROUTES` list has 23 names from `server.ts` (the plan's list was open-ended); the exact-list test reads `server.ts` and has its pair check.
- The redacting `findText` also drops a hit whose redacted text no longer holds `q` (case-insensitive, as the plan says).
- The `findText` newest-first test fakes `Date` so equal-millisecond rows do not make the order depend on chat ids.
- The Mods page will show these mods under the tool group's label "Agent tools" (accepted, as the review allowed).
- Line endings kept: all edited files and the new files are CRLF.
- Not done here (not T1): the scheduler stays on `/api/cron`; no search or files mod yet.
