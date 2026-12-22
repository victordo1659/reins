# W54 T1 report: off until added

## What changed

All paths are under `packages/`.

- `server/src/mods/types.ts`: `Manifest.optIn?: true` and `ModApi.home: string`.
- `server/src/mods/loader.ts`:
  - `optIn` is refused in a user mod. In a bundled mod it must be `true` or left out, and not together with `required`.
  - A bundled `optIn` mod is off unless the off list holds `+<id>`.
  - At the same rank inside a kind: other bundled mods, then bundled `optIn` mods, then user mods.
  - New `mayCover`: a bundled `optIn` mod may cover a tool that its `provides.tools` lists and a bundled mod holds. Nothing else.
  - `api.home` is the Reins home.
- `server/src/mods/actions.ts`: new `turnOn` helper, used in both places of `installMods`. `removeMod` deletes `+<id>` and adds `<id>`.
- `app/src/chat.css`: `.qcard .qprompt` has `white-space: pre-line`.
- `server/src/mods/README.md`: two rows, `optIn` and `api.home`, in a small table at the end of "Tool mods".
- `server/test/mods-opt-in.test.ts`: new.
- `server/test/toy-block.test.ts`: the list of api members.

## Tests

| File | Result |
|---|---|
| `mods-opt-in` (new) | 7 passed. All 7 failed before the change |
| `mods-loader` | 110 passed |
| `mods-api` | 62 passed |
| `mods-firstrun` | 5 passed |
| `toy-block` | 61 passed |
| `core/test/no-kind-branch` | 15 passed |

Both typechecks and eslint on the changed TypeScript files pass.

The new tests cover the five cases of the plan, plus: Add through a mod that requires an `optIn` mod, Add again after Remove, `optIn` that is not `true`, `optIn` with `required`, and `api.home`.

## Done differently, or worth knowing

- **`toy-block.test.ts` was not named by the task.** The api member list lives there, not in `mods-api.test.ts`. It was also missing `registerHook` and `registerRoute`, which are not from this task. I added those two with `home`.
- **`toy-block` has no run from before the change.** Two tries timed out in its 10 s `beforeAll` hook and skipped all tests. The later runs passed that hook.
- **The CSS line has no test.** I did not build or run a browser test for it.
- **`no-kind-branch.allow.json`:** no lines needed.
- **For T3 or the lead:** a user mod that replaces the built-in `computer` (same id) loads after the `optIn` mods, so it would sit on top of `cua-driver`. This follows the plan's load order, and no test covers it.
