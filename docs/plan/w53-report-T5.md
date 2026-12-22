# W53 T5: the Mods page

Built in the `w53/T5` worktree. Nothing is committed.

## For the lead

1. **Kind guard:** passes (30 of 30). No lines to add to `no-kind-branch.allow.json`.
2. **One browser test fails, not from T5:** `settings.browser` expects 7 Settings rows and gets 8, because "Usage" is there now (W55 merge). It belongs to T6. Its other checks after that line did not run.
3. **Line ends:** `ModStore.tsx` and `ModsPage.tsx` were rewritten whole and are LF. `core.autocrlf` is true, so the committed content is the same.
4. **Not seen:** reading `E:\bench\w53\hermes-*.png` was refused by permissions. I did not take screenshots, so the page's look has not been checked by eye.

## What changed

- **Page** (`ModsPage.tsx`): header with "Add MCP server" (main action), Import and Export; tabs Installed and Browse with counts; search box; one "Kind" dropdown (All first). Rows sit in one card per kind.
- **Row:** icon, name, one line, then a switch or Add. A state word shows only when something is wrong, or when the mod runs something and reports its state (MCP servers: "Starts with a chat", "Running · 6 tools").
- **Switch:** only for built-in mods that no copy replaces. An off mod stays in Installed. Required mods and mods that others need have a grey switch with the reason as tooltip. Turning off the default provider asks first and names the next one.
- **Detail** (`d=<id>`): replaces the list, with Back. Focus goes to Back, then returns to the row. A mod that is gone (removed, or a bad address) drops back to the list.
- **`store.ts`:** new `switchOf`; `inTab` keeps built-ins in Installed.
- **`ModStore.tsx`:** now holds the welcome list and what both share (`useModsData`, `Detail`, `useAdd`). The `Marketplace` dialog, its tabs and its kind list are deleted. The welcome keeps its markup and classes.
- **`modstore.css`:** the rules for the old tabs, kind list and inline box are gone; added the switch and the filter line.
- `Providers.tsx`, `App.tsx`, `parts.*` and `Welcome.tsx` are not edited.

Clicks: adding a mod is 3 (Mods, Browse, Add). Turning one off is 2 (Mods, switch), or 3 for the default provider.

## Tests

### Written first and seen failing

The browser tests were run against the build made before my change.

| File | Failed first | Now |
|---|---|---|
| `app/test/store.test.ts` | 4 of 17 | 17 pass |
| `app/test/w5Settings.test.ts` | 3 of 24 | 24 pass |
| `mods-page.browser` | 3 of 4 (the import case did not change) | 4 pass |
| `p29c.browser` | 1 of 1 | 1 pass |
| `mcp.browser` | 1 of 1 | 1 pass |

In `w5Settings`, the two cases for the deleted dialog and inline box are removed, and the page cases now draw `ModsView`.

### Other tests run

- Pass: `addons` 7, `mcpForm` 6, `plainWords` 15, `tokens` 54, `no-kind-branch` 30; browser `firstrun` 1, `front-door` 3, `palette` 1, `sidebar` 1.
- Fail: `settings.browser` 1 of 1, see "For the lead" 2.
- `tsc --noEmit` for the root and `packages/app`, and `eslint` on changed files: pass.

## Done differently or not done

- **Detail pane buttons:** an installed built-in still has its "Remove" button there, and an off one has "Add", beside the switch in the list. The plan says the detail shows what the pane showed, and hiding Remove would have meant editing `Providers.tsx`.
- **"A mod others need asks first"** (task test line): the lead's fix wins, so it is grey with the reason.
- **Turning a provider off** also drops the "yes" for sending to its address, as Remove does today. The key or login stays.
- **Optional built-ins never turned on** (for example `cua-driver`) now show in Installed, switched off, and no longer in Browse.
- **Search** now stays inside the chosen kind. With "All" (the default) it looks everywhere.
