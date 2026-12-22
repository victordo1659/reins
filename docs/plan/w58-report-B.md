# W58 builder B: chats hear about their work

Not committed. The lead's `host.watch` was already there, so B added nothing for jobs.

## What changed

| Area | Change |
|---|---|
| Parallel run | `parallelEnded` in server.ts, called from `runDeps.save`. A failure writes a red row in the owner chat and sends the agent the same words once it is idle. Done writes a note only. "Stopped before the tasks started." writes "was stopped before the tasks started." and sends nothing. |
| MCP | A server that ran starts again at the next use, and a call waits only for such a restart. The first result then says it was started again. `onDied` writes one row in the open chats of that folder that called it, and nothing when a call was open. Mods says `Stopped: <why>` or `Failed to start: <why>`. The tool list cache is kept. |
| Memory | Knowl's `callTool` throws `down` when its slot is in error, checked after the answer too. memory.ts passes it on and the session writes a red row. A failed slot gives its own words, not "still starting". A `hostConfig` that throws becomes a `Memory failed.` note. The pending note is said again when its words change. |
| Helpers, playbook | A failed helper's note says "did not finish: why". A dropped playbook is said. |
| Lost things | Answers that cannot be saved end the item as failed. Background output that cannot be saved gives one note, and the wake says "(not complete)". Both "Internal error." answers point to server.log and log the reason. A chat channel that cannot start says why on its Mods row and in server.log. A dropped chat row gives one red row per server run. |
| Docs | mods/README.md has the new words for the 500. |

## For the lead: `packages/core/test/no-kind-branch.allow.json`

`no-kind-branch.test.ts` fails until this is done. In `"packages/server/src/server.ts"` under `phase`, replace

```
"const stopped = () => { d.save({ phase: 'failed', job: { words: 'Stopped before the tasks started.' } }); };",
```

with

```
"const stopped = () => { d.save({ phase: 'failed', job: { words: STOPPED_BEFORE } }); };",
```

The `done` word needs these two lines for `packages/server/src/server.ts`:

```
"env: children, signal: stopJobs.signal, save: (p) => { o.store.patchParallel(id, p); if (p.phase === 'done' || p.phase === 'failed') parallelEnded(id); },",
"if (run.phase === 'done') {",
```

## Tests

Both typechecks pass and eslint is clean on the changed files. No build and no browser tests (no app file changed).

Final run, all passing:

| File | Passed |
|---|---|
| parallel-ended (new) | 4 |
| agent-tools | 22 |
| helpers-background | 9 |
| background-shell | 13 |
| mcp-pool | 24 |
| mcp-routes | 8 |
| memory-knowl-backend | 80 |
| memory-session | 17 |
| server | 37 |
| channel-server | 24 |
| store-full-disk | 3 |
| session-helpers | 12 |
| helpers-overlap | 2 |
| background-wake | 12 |
| background-routes | 4 |
| memory-service | 39 |
| memory-knowl-tools | 20 |
| mcp-cache | 7 |
| mcp-pool-http | 9 |
| mcp-http | 13 |
| session-mcp | 22 |
| session-loader | 43 |
| server-stoprun | 6 |
| parallel-run | 32 |
| parallel-api | 11 |
| parallel-close | 1 |
| wave-run | 17 |
| wave-fix | 39 |
| park-api | 20 |
| mods-api | 62 |
| session | 145 |
| no-emdash, no-memory-name, no-provider-name | 1, 4, 3 |

`no-kind-branch`: fails only on the lines above.

`server.test` crashed once with `ERR_IPC_CHANNEL_CLOSED` (the vitest worker) and passed 37 of 37 on the next run.

`session-mcp` had one test that expected `undefined` from a throwing `hostConfig`. It now expects the pending note; the MCP tool still loads and runs.

### Seen failing first

- Seen failing for the right reason: agent-tools (1), helpers-background (2), server (1), channel-server (1), store-full-disk (1), parallel-ended "stopped" (1).
- memory-session (2): both failed before the code, but the second one failed on a missing approval in the test itself, fixed before the code.
- parallel-ended, the other 3: they failed before the code, but the test also lacked auto-approve (and for the gate case a file to merge), so that run does not prove much.
- background-shell, mcp-pool, mcp-routes, memory-knowl-backend: run before the code, but their output was cut off, so I did not see which tests failed.

## Done differently or not done

- A slot that is `unsupported` also gives its own words instead of "still starting".
- The note after an MCP restart goes to the first chat of the folder that calls the server, not to each chat.
- A playbook asked for in a turn made from queued cards is still dropped with no word.
- The new test file may have LF line ends on disk; git normalizes it on commit.
