# W46 "Find and open": build plan

Base: `feat/w46-find` from main b127f60 (W42 tabs and keys, W43 kinds, W44 Running, W45 split panes). Scope: w42-roadmap.md row W46 and audit items A4 (search reads titles only), A10 (Playbooks and Memory dead-end without a chat), A24 (no recent folder from Chats). Seven tasks in four waves.

**Decisions**
- **The route seam is a new ability of the `tool` kind, not a 19th kind.** A tool mod may list `provides.routes` (names) and call `api.registerRoute(name, factory)`. `/api/<name>` and everything below it go to that mod. Why the tool kind: it is already a code mod with `provides`, trust and replace rules (`loader.ts:522-534`); a kind of its own would copy all of that for two mods.
- **Core always wins.** Mod routes are tried only where `dispatch` would answer its last 404 (`server.ts:2036`), after every core route, and after the Host, Origin and token checks, which run before `dispatch` (`server.ts:2098-2111`). A name that core uses (`state`, `sessions`, `cron`, ...) is refused when the mod loads, because some core prefixes fall through to that last 404 (an unknown `/api/sessions/<id>/<word>` does).
- **The cron route stays as it is.** Moving the scheduler onto the seam changes nothing the user sees. ponytail: two route paths in `dispatch`; fold `/api/cron` onto the seam when a third user of the scheduler `api` appears.
- **Search runs in SQLite, not in JS.** The logs are rows of `session_log` (`store.ts:250-254`). One `select` with `json_extract` and `instr`, newest first, with a `limit`, never `readLog` per chat. ponytail: a full table scan; add an FTS5 table when one search takes over 300 ms on a real home.
- **Files are read by chat id, never by a folder the page names.** `GET /api/files/...?session=<id>&path=<rel>`: the folder is that chat's `cwd`. A `cwd=` in the query is ignored.
- **A file opens in the focused pane, in place of the chat**, the way Changes does (`Chat.tsx:231`). The address holds it as `f=<path>`, so Back closes it. Panes still hold chats only; the W45 layout does not change.
- **Not in this wave:** changing the default folder (A24's first half; Ctrl+T already uses the open chat's folder), writing or renaming files, search inside playbooks or files.

## 1. What the user sees

- **Search inside chats.** Ctrl+K (or Search in Chats). After 2 letters, a group **In chats** shows under the commands: one line per hit with the words around the hit, and on the right the chat title and "you" or "AI". At most 3 hits per chat and 30 in all, newest first. While it waits: "Searching the chats". Nothing found: "No chat says that."
- **A hit opens the chat at the hit.** Enter or a click opens the chat (in its own pane if it is open in another one, else the focused pane), on Chat. The row scrolls into the middle of the feed, gets a 2 px `--focus` ring for 2 s and takes the keyboard focus. A hit inside a folded playbook step opens that step first.
- **Files side.** A **Files** button in Views. The side shows the open chat's folder as a tree: folders first, then files, A to Z. A folder opens on click and lists its contents only then. A folder with more than 500 entries shows the first 500 and "120 more not shown." A link shows a small link mark. `.env` files and key files are dimmed with the tip "Not opened: may hold keys." No chat open: "Open a chat to see its files."
- **The file viewer.** A click on a file shows it in the focused pane in place of the chat: a bar with the path, **Copy path** and **Back to chat** (also Esc and the browser's Back), then the numbered lines of the existing `FileViewer`. Over 2 MB: "This file is larger than 2 MB, so Reins does not show it." Binary: "Binary file: there is no text to show." A file that holds a saved key shows the key hidden. A refused file says why in a toast ("Reins does not open files that may hold keys.", "This is outside the chat's folder.").
- **Recent folders by New chat.** Next to the + in the Chats header, a small down arrow, **Recent folders**. It opens a menu of up to 5 folders, newest first (name, then "3 chats . today"), then **Choose another folder** (Ctrl+O). A folder starts a new chat there.
- **Playbooks with no chat open.** In place of "Select a chat first.": "Pick a folder to see its playbooks." and the recent folders. A folder opens its newest chat (or starts one when it has none) and stays on Playbooks. With no chats at all: "No folders yet." and **Open a project folder**.
- **Memory with no chat open.** The Folder list holds the folders of every chat, archived ones too, newest first. "Open a chat to see what Reins remembers in its folder." shows only when there are no chats at all.

## 2. Code facts (verified on b127f60)

**Routes and checks (`packages/server/src/server.ts`)**
- `:2095-2117` `handle`: `:2098` Host must equal the server's, `:2099` Origin, when sent, must equal it; `:2106` only `/api/` goes on; `:2109-2111` the bearer token (query token only for `/api/stream`); `:2112-2116` stream and media are answered before `dispatch`; `:2117` `send(res, await dispatch(...))`; `:2118-2123` a throw answers 500 "Internal error." with no text from the error.
- `:1652` `dispatch`. `:1654-1658` `/api/mods`. `:1659-1671` the cron seam: `scheduler?.api` cast to a handler, `{ method, sub, body }`, body parsed for non-GET/DELETE (`:1663-1668`), `hide(r.body)` (`:1670`).
- `:1886-2035` `/api/sessions/:id/:action`; an unknown action falls to `:2036` `return fail(404, 'Not found.')`, the end of `dispatch`.
- `:1903-1926` the one file read the app has (`GET /api/sessions/:id/changes?file=&text=1`): only a changed file (`:1910-1911`); `:1913` `confine(file, { cwd, home: o.dir })`; `:1914` refuses `!c.ok || !c.inside`; `:1916` `readBoundedSync(c.abs, MAX)`; `:1917` notfile gives `{ gone }`; `:1918-1919` `homeGuard(o.dir)(got.st)`, words `HOME_WORDS` / `HOME_UNKNOWN_WORDS`; `:1920` `{ over, size }`; `:1921` `binary(buf)` gives `{ binary }`, else `{ text }`; `:1923` ENOENT gives `{ gone }`.
- Imports: `:59` `MAX` from `git-changes.ts:7` (2 MiB); `:60` `binary` from `edits.ts:19` (a NUL in the first 8 KB); `:61` `homeGuard`, `readBoundedSync`; `:62` `confine`, `HOME_WORDS`.
- `:448` `openCwds` = folders of chats whose status is not `closed`. `:1424` `NOT_OPEN = 'cwd must be the folder of an open session.'`. `:1434` `isOpenFolder`; used at `:1461` (`/api/memory/files`), `:1475` (`/api/memory`), `:1478` (`/api/memory/folder`).
- `:2068` the stream replays every row of every chat at connect, so the app holds every row of every chat (`sess.rows`).
- `:2442-2446` the scheduler factory is called once after boot.

**Mod types and loader**
- `mods/types.ts:343-349` `Scheduler { tools?, start, stop, api?: unknown }`, "`api` is what the server routes `/api/cron` to". `:417-440` `ModApi`. `:443-458` `Provides` (no `routes`).
- `mods/loader.ts:357` `OWN_LIST` (registry entry to `provides` key, for a user copy of a bundled mod). `:369` the own-id rule for `*-impl` entries. `:469` `buildApi`. `:511-515` `registerScheduler` (kind check, `registry.register('scheduler-impl', id, f)`). `:522-534` `registerTool`: kind check, `has('tools', ...)`, a name another mod holds is refused unless `may`.
- `mod-kinds/shared.ts:60` `providesProblems(raw, id, keys, need)`; `:69` a `provides` key the kind does not list is refused. `:131-148` `toolProblems` = `providesProblems(raw, id, ['tools'], 'tools')` plus the taken names.
- `mod-kinds/tool.ts:5-11` the tool kind (group `tools`, `trustLines` lists the tools). `mod-kinds/scheduler.ts:5-11`.
- `mods/fetch/mod.json` is the shape of a bundled tool mod (`"main": "index.js"`, `order`, `provides`).

**Confinement**
- `loop/paths.ts:164` `confine(raw, { cwd, home })`: `:170` lexical refusals (network, device, drive-relative, short names); `:178-180` links on the way to network or device targets refused; `:195-200` a name under the home refused before anything is followed; `:209` the real path (links and junctions followed); `:212` real path under the home refused; `:213` `inside` = the real path is under the real cwd. `:30` `HOME_WORDS`.
- `loop/fileio.ts:51` `readBoundedSync(abs, max)` (opens, `fstat`, `notfile` for a non-file, reads at most max+1). `:133-141` `homeGuard(home)`: only a file with `nlink > 1` is compared with the home's files (a hard link).
- No list of secret file names exists in the server (only a shell pattern at `mods/scheduler/scan.ts:7`). The files mod brings its own.

**Logs (`packages/server/src/store.ts`)**
- `:4` `node:sqlite`. `:250-254` `session_log(session_id, seq, ts, run_id, type, data)`, `data` is JSON text. `:320` `getLog`, `:457-459` `readLog(id, after)` parses every row.
- `:144-152` `redactingStore` wraps the store with `...store` first, so a new store method passes **unredacted** unless it gets its own line (`:181` is `readLog`'s).
- What a person wrote: `type = 'message'`, `data.text` (`app/src/rows/message.tsx:10`). A reply: `type = 'engine'`, `data.type = 'text'`, `data.text` (`rows/engine.tsx:82,110`). Tool calls, results and command output are other rows.

**The app**
- `FileViewer.tsx:8` `FileReply` (`text | over | binary | gone`); `:27-28` the words; `:54-68` `FileViewer({ sess, file })` reads with `readFileText` (`api.ts:90`, the changes route); **`:64` swallows a failed read** (`.catch(() => setReply(undefined))`). Used by `ChangesView.tsx:89`; `FileBody` by `SkillLine.tsx:43`; tested by `app/test/fileViewer.test.ts`.
- Command bar: `CommandBox.tsx:6` takes a fixed `items: Cmd[]`; `:11` `matchCommands`; `:26` placeholder "Search chats, playbooks, steps and actions" (asserted at `command-bar.browser.test.ts:56`). `commandBar.ts:47` chats are found by title only (A4); `:37` `add` is the one maker; `:51-52` the Views lines. `App.tsx:451-455` `openBar`, `:593-604` `commands()`, `:684` `<CommandBox items={commands()} />`.
- Opening at a row: `FeedView.tsx:25` each bead is `<li data-seq>`. `:125-133` a plain turn always draws its beads; `:116` a playbook step's knot folds (`isOpen`). `feed.ts:13,20` a knot has `key` and `beads`. `Chat.tsx:61` the open map; `:178-195` "Show in Chat" (open the knot, scroll, focus once) is the pattern; `:231` Changes replaces the chat view.
- New chat: `Rail.tsx:57` the + (`onNew`, Ctrl+O), `:64` the + per folder (`onPlus(cwd)`). `App.tsx:415-425` `start(cwd)` posts `/api/sessions`; `:429-440` `newSession` asks the computer's folder window (`/api/pick-folder`). `FrontDoor.tsx:24-31` `recentFolders(sessions, now)`: distinct folders, newest first, at most 5, with "N chats . today". `ContextMenu.tsx:10` `MenuItem`, `:58` `useRowMenu`.
- Playbooks need a chat: the editor is the chat's `TextTab`, put into the side's `slot` (`App.tsx:617`, `:665`); with no chat `:617` says "Select a chat first.". `App.tsx:383-391` `openPlaybook` selects a chat and then sets the side back (`select` puts the side on Chats).
- Memory needs an open chat: `App.tsx:576` `openSessions` drops `closed` chats; `:647` `MemoryPage sessions={openSessions}`; `MemoryPage.tsx:59-63` the folders come from those; `:14`/`:241` `OPEN_A_CHAT`. The server refuses any other folder (`server.ts:1434`, `memory.ts:231` `isOpen`, `:556`). A chat is `closed` after Archive (`api.ts:96` posts `/close`, `session.ts:3044-3046`) until a message wakes it (`session.ts:1762`).
- Views: `Activity.tsx:7` `Side`, `:9-16` `VIEWS`. `viewHash.ts:3` `SIDES`, `:8-23` `readView`/`writeView` (`s v c t set`).
- `appEvents.ts:12` `say(text, { calm? })`.

**Guards**
- `packages/core/test/no-kind-branch.test.ts` with `no-kind-branch.allow.json`: exact trimmed line text per file. Words such as `run`, `model`, `end`, `now`, `stop`, `done` in a quote or as a key need an entry.
- `packages/server/test/no-memory-name.test.ts` guards the memory backend's name only. The new mods are reached by route path (`/api/search`, `/api/files`), never by their id, outside their folders.
- `packages/app/test/tokens.test.ts` (4 px grid, `--fs-*`, no raw colour, every `var()` defined) and `packages/app/test/plainWords.test.ts` (no "session", "engine", ... on screen).
- Browser boot to copy: `packages/server/test/command-bar.browser.test.ts:29-49` (`startServer`, `openStore(':memory:')`, `testEngine`, chats over HTTP, `skipWelcome`). Browser tests skip without `packages/app/dist`: build first (`npm run build -w @reins/app`) and report passed counts.

## 3. Tasks

Every task:
- writes its test first and runs it to see it fail;
- runs one file at a time: `/d/nodejs/node node_modules/vitest/vitest.mjs run <file>`;
- runs `tokens.test.ts`, `plainWords.test.ts`, `no-kind-branch.test.ts`, `no-memory-name.test.ts` and `mods-loader.test.ts` before it reports;
- shows every failure through `say` (app) or as words in the reply (server), never an empty catch.

**`no-kind-branch.allow.json` belongs to the lead.** A builder may run `/d/nodejs/node node_modules/vitest/vitest.mjs run packages/core/test/no-kind-branch.test.ts | python E:/bench/allow-sync.py` so its own guard passes (fix a wrapped line by hand). The lead re-syncs after each merge. Never rename code to dodge it.

### Wave 1 (parallel)

#### T1. The route seam

Goal: a tool mod can serve `/api/<name>/...`, behind the same Host, Origin and token checks, never over a core route.

| File | Change |
|---|---|
| `packages/server/src/mods/types.ts` | `Provides.routes?: string[]`; `RouteReq`, `RouteReply`, `RouteHost`, `RouteFactory`; `ModApi.registerRoute` |
| `packages/server/src/mods/loader.ts` | `registerRoute` in `buildApi`; `OWN_LIST` gets `['route-impl', 'routes']` (`:357`) |
| `packages/server/src/mod-kinds/shared.ts` | `CORE_ROUTES`; `toolProblems` takes `tools` and/or `routes` |
| `packages/server/src/mod-kinds/tool.ts` | a trust line for routes |
| `packages/server/src/store.ts` | `findText` and its redacting line |
| `packages/server/src/server.ts` | `routeHost`; the mod route at `:2036` |
| `packages/server/src/mods/README.md` | "Routes" under Tool mods |
| `packages/server/test/mod-routes.test.ts` | new |
| `packages/server/test/fixtures/mods/toy-route/` | new: `mod.json`, `index.js` |

Shapes (types.ts):
```ts
export interface RouteReq { method: string; /** after /api/<name>/, '' for none */ sub: string; query: URLSearchParams; body: Record<string, unknown> }
export interface RouteReply { status: number; body: unknown }
export interface TextHit { sessionId: string; seq: number; ts: number; who: 'you' | 'ai'; text: string }
export interface RouteHost {
  dir: string;                                   // the Reins home
  chat(id: string): { cwd: string; title: string } | undefined;
  findText(q: string, limit: number): TextHit[]; // redacted
  redact(s: string): string;
  has(s: string): boolean;                       // holds a saved key
}
export type RouteFactory = (host: RouteHost) => (r: RouteReq) => Promise<RouteReply> | RouteReply;
// ModApi: registerRoute(name: string, f: RouteFactory): () => void;
```

Steps:
1. **loader.ts** `registerRoute`, beside `registerTool`: tool kind only (words as `:523`); `has('routes', name, 'the route')`; `typeof f === 'function'`; a name another mod holds is refused unless `may('route-impl', name)` ("`b` cannot add the route `/api/x`: the mod `a` already has it."); `registry.register('route-impl', name, Object.freeze({ mod: id, factory: f }))`.
2. **shared.ts** `export const CORE_ROUTES`: every first segment core serves (`mods`, `cron`, `state`, `stream`, `media`, `sessions`, `memory`, `workflows`, `editor-state`, `pick-folder`, `parallel`, `jobs`, `background`, `holds`, `running`, `drafts`, `providers`, ...; the T1 test makes the list exact). `toolProblems` becomes `providesProblems(raw, id, ['tools', 'routes'], ...)` with at least one of the two lists, and a route name in `CORE_ROUTES` is a problem: "`x`: `provides.routes` lists `state`, a path Reins already has. Choose another."
3. **tool.ts** `trustLines` adds "It answers the app at: /api/search." when `provides.routes` is set (and leaves out the tools line when there are none).
4. **store.ts** `findText(q, limit)` on the plain store, one prepared statement:
   ```sql
   select session_id, seq, ts, type, json_extract(data, '$.text') as text from session_log
   where (type = 'message' or (type = 'engine' and json_extract(data, '$.type') = 'text'))
     and instr(lower(json_extract(data, '$.text')), lower(?)) > 0
   order by ts desc, seq desc limit ?
   ```
   `who` is `you` for `message`. The redacting store gets its own line: each `text` through `redactJson`, and a hit whose redacted text no longer holds `q` is dropped (a match on a key's own letters).
5. **server.ts** `const routeHost: RouteHost` (beside `schedulerHost`, `:2128`): `chat` from `sessions.get(id)?.info()`, `findText` from `o.store`, `redact`, `has` from `o.redactor`. Replace `:2036` with `return modRoute(req, url);`:
   - `/^\/api\/([a-z][a-z0-9-]{0,39})(?:\/(.*))?$/`, then `mods.registry.get('route-impl', name)`; none: `fail(404, 'Not found.')`;
   - the handler is made once per factory (a `WeakMap`);
   - body parsed for non-GET/DELETE as `:1663-1668`; the reply goes through `hide()` as `:1670`.
6. **README.md**: what `provides.routes` and `registerRoute` do, the core-wins rule, and that a route gets nothing the token does not already guard.

Test first (`mod-routes.test.ts`, a real `startServer`; the toy mod is installed in the test home as the toy-beep tests do, and trusted):
- `GET /api/toy/ping?a=1` with the token answers `{ sub: 'ping', a: '1' }`; without the token 401; with `Host: evil` 403; with `Origin: http://evil` 403; `POST /api/toy` gets its JSON body.
- a toy mod whose `provides.routes` is `['state']` loads with the problem line, and `/api/state` still answers core's state (pair: `toy` serves).
- `registerRoute('other', ...)` with `other` not in `provides`: the mod's problem line names it; a second mod with `routes: ['toy']`: refused with the holder's id.
- a `step` mod with `provides.routes`: "`provides.routes` is not something a step mod can add".
- `CORE_ROUTES` is exact: the test reads `server.ts`, collects every `'/api/<seg>` and `` `/api/<seg> `` literal and every `^\\/api\\/<seg>` in a regex, and checks each `seg` is in the list (pair: the same helper on a text with `'/api/zzz'` reports `zzz`).
- a handler that throws answers 500 and the next request works.
- `findText` (plain store): a `message` and an engine `text` row match; an engine `tool_call` whose input holds the word, and a `command_output` row, do not; `limit` holds; newest first.
- `redactingStore(...).findText`: a reply that holds a key registered after it was written comes back with the placeholder, and `findText(<the key>)` gives nothing.

Done when `mod-routes.test.ts`, `mods-loader.test.ts`, `server.test.ts` and `toy-provider.test.ts` pass and the server typecheck is clean.

#### T4. Recent folders by New chat, Playbooks with no chat

| File | Change |
|---|---|
| `packages/app/src/FrontDoor.tsx` | `export function newestChatIn(sessions, cwd)` beside `recentFolders` |
| `packages/app/test/frontDoor.test.ts` | new or extended: `newestChatIn` |
| `packages/app/src/Rail.tsx` | prop `recent: Recent[]`; the Recent folders button and menu at `:57` |
| `packages/app/src/App.tsx` | pass `recent` to Rail (`:618`); `:617` the folder pick on Playbooks |
| `packages/app/src/menus.css` | the arrow button, if the existing `.ibtn` does not fit |
| `packages/server/test/recent-folders.browser.test.ts` | new |

Steps:
1. `newestChatIn(sessions, cwd)`: the newest chat of that folder that is not archived, else the newest archived one, else undefined.
2. **Rail** `:57`: after the +, `<button className="ibtn" aria-label="Recent folders" aria-haspopup="menu" title="Recent folders">` with the `down` icon (`icons.tsx:17`). It opens `useRowMenu` with one item per `recent` (`label` the name, `hint` the "N chats . age" words, `go: () => onPlus(cwd)`), then `'-'`, then `{ label: 'Choose another folder', hint: 'Ctrl+O', go: onNew }`. With no recent folders the menu holds only the last item.
3. **App** `:617`, with no `sess`: "Pick a folder to see its playbooks." and one button per `recentFolders(Object.values(st.sessions), Date.now())`. A pick: `const c = newestChatIn(...)`; `c` ? `select(c.id)` : `await start(cwd)`; then `setSide('playbooks')` as `:388-389`. With no folders: "No folders yet." and **Open a project folder** (`newSession`).

Test first:
- `frontDoor.test.ts`: `newestChatIn` picks the newest live chat; an archived one only when there is no live one; none for an unknown folder.
- `recent-folders.browser.test.ts` (the command-bar boot): chats in folders A then B (B newer).
  - Recent folders lists B, then A, then Choose another folder (pair: the per-folder + still works).
  - Pick A: one `POST /api/sessions` with `cwd` A and a new tab shows.
  - Close every tab, go to Playbooks: the two folders show; pick B: B's newest chat is selected (hash `s=`), the side stays Playbooks, and B's playbook list shows (seed a playbook in B as `server.test.ts:477` does).
  - With a server that has no chats: "No folders yet." and the button.

Done when both pass and `tabs.browser`, `front-door.browser` and `command-bar.browser` still pass.

### Wave 2 (parallel, after T1 merges)

#### T2. The `chat-search` mod

| File | Change |
|---|---|
| `packages/server/src/mods/chat-search/mod.json` | new: `kind: tool`, `main: index.js`, `order: 120`, `provides: { routes: ['search'] }`, label "Search in chats" |
| `packages/server/src/mods/chat-search/index.ts` | new |
| `packages/server/test/chat-search.test.ts` | new |

The route, `GET /api/search?q=` (anything else 404):
- `q` trimmed, 2 to 200 characters, else 400 "Type at least 2 letters.";
- `host.has(q)`: 400 "That search holds a saved key.", and no query runs;
- `host.findText(q, 300)`, then drop chats `host.chat` does not know, then at most 3 per chat and 30 in all;
- each hit: `{ sessionId, seq, ts, who, title, snippet, at }`. `snippet` is one line (runs of spaces and line breaks made one space), 40 characters before the match and 100 after, with "..." where it was cut. `at` is the match's index in `snippet`.

Test first (a real server, chats made over HTTP, rows put with `store.appendLog`):
- a message "the blue whale" in A and a reply "whales sing" in B: `q=whale` gives both, B first (newer), the right `who`, `seq` and title;
- a `tool_call` and a `command_output` that hold "whale": no hit;
- `q=w` 400; `q` with a saved key 400; a reply holding a key saved later shows the placeholder in `snippet`;
- 10 hits in one chat give 3; 40 chats give 30;
- **cost**: 20,000 rows in one chat; one search answers in under 1,500 ms, and a `vi.spyOn(store, 'readLog')` is never called during it;
- a deleted chat's rows are not hits;
- the mod switched off (as the Mods page does it; restart if a tool mod's change waits for one) gives 404.

Done when it passes and `mods-loader.test.ts` and the tests that open the Mods page (`firstrun.browser`, `mcp.browser`) still pass (the mod is a new row under Tools).

#### T3. The `files` mod

| File | Change |
|---|---|
| `packages/server/src/mods/files/mod.json` | new: `kind: tool`, `order: 121`, `provides: { routes: ['files'] }`, label "Files" |
| `packages/server/src/mods/files/index.ts` | new |
| `packages/server/test/files-mod.test.ts` | new |

Both routes take `session=<id>`; the folder is `host.chat(id).cwd` (unknown: 404 "No such chat."). Every path goes through `confine(rel, { cwd, home: host.dir })`; `!ok` gives 400 with its reason, `!inside` 400 "This is outside the chat's folder."
- `GET /api/files/list?session=&dir=` (`''` is the folder): `readdir` with types, never following a link. Each entry `{ name, type: 'dir' | 'file' | 'link', secret?: true }`; folders first, then names with `localeCompare(..., { numeric: true })`; at most 500, and `more` is the rest. An entry whose path `confine` refuses (the home inside the folder) is left out.
- `GET /api/files/read?session=&path=`: a secret name gives 400 "Reins does not open files that may hold keys."; then the `:1915-1925` steps of the changes route, with `MAX`, `homeGuard` and `binary` imported from their modules; `text` goes through `host.redact`.
- Secret names (one table in `index.ts`): `.env` and `.env.*` except `*.example`, `*.sample`, `*.template`; `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`; `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519` (not `.pub`); `.npmrc`, `.netrc`, `.pgpass`, `secrets.json`, `credentials`, `credentials.json`.

Test first (a tmp folder per case):
- list: dirs first; 600 files give 500 and `more: 100`; `dir=src` lists `src` only;
- read: text; a 3 MB file `{ over }`; a NUL `{ binary }`; a missing file `{ gone }`;
- refused, with no file opened: `../outside.txt`, an absolute path elsewhere, `\\\\host\\share\\x`, `C:foo`;
- **links:** a junction (`fs.symlinkSync(out, p, 'junction')`, no admin needed) to a folder outside: list and read through it are refused, and the root list shows it as `link`. A file symlink to a file outside: refused (skip only that case when the OS refuses to make it, and say so in the report). A link that stays inside the folder reads;
- **the home:** `REINS_HOME` inside the project: the list leaves it out and `read` of its `secrets.json` gives `HOME_WORDS`; a hard link to the home's `secrets.json` inside the project gives `HOME_WORDS` (homeGuard);
- `.env`, `.env.local`, `id_rsa`, `server.key` give 400 and are listed with `secret: true`; `.env.example` and `id_rsa.pub` read;
- a file holding a saved key comes back with the placeholder;
- `cwd=<another folder>` in the query is ignored: the chat's folder is listed.

Done when it passes, with the same runs as T2.

#### T5. Memory with no chat open

| File | Change |
|---|---|
| `packages/server/src/server.ts` | `:448` `knownCwds` (every chat's folder); `:1434` uses it; `:1424` words "cwd must be the folder of a chat." |
| `packages/server/src/memory.ts` | `:215` option `knownCwds?`; `:231` `isOpen` reads it (falls back to `openCwds`); `:546` `stopUnused` keeps `openCwds` |
| `packages/app/src/App.tsx` | `:647` MemoryPage gets every chat (archived too), the selected first, then by newest |
| `packages/server/test/memory-known-folder.test.ts` | new |
| `packages/server/test/memory-page.browser.test.ts` | the case below |

Test first:
- server: an archived chat's folder: `GET /api/memory?cwd=` and `/api/memory/files?cwd=` answer 200 (pair: a folder no chat has gives 400 with the new words). Update any test that asserts the old words.
- browser: archive the only chat, open Memory: the Folder list holds its folder and the page loads its notes (pair: a server with no chats shows "Open a chat to see what Reins remembers in its folder.").

Done when both pass and `memory-page.browser`, `memory-files-session.test.ts` and `drafts-routes.test.ts` still pass.

### Wave 3

#### T6. Search hits in the command bar, opening at the hit

| File | Change |
|---|---|
| `packages/app/src/find.ts` | new: `searchChats(q)`, `hitCmds(hits, openAt)`, `knotOf(feed, seq)` |
| `packages/app/test/find.test.ts` | new |
| `packages/app/src/CommandBox.tsx` | prop `find?: (q: string) => Promise<Cmd[] \| string>` |
| `packages/app/src/App.tsx` | pass `find`; `openAt(id, seq)`; the `jump` prop on the focused Chat |
| `packages/app/src/Chat.tsx` | prop `jump?: { seq: number; n: number }` |
| `packages/app/src/chat.css` | `.sx-hit` |
| `packages/server/test/chat-search.browser.test.ts` | new |

Steps:
1. `find.ts`: `searchChats(q)` is `get('/api/search?q=...')`. `hitCmds` makes `{ id: 'h:<id>:<seq>', group: 'In chats', label: snippet, hint: '<title> . you|AI', run }`. `knotOf(feed, seq)` is the knot whose `beads` hold the seq.
2. **CommandBox**: 250 ms after the text changes and when it has 2 or more letters, call `find`. An answer for an older text is dropped. The hits go after the matched commands and are not passed through `matchCommands`. A string answer is shown as one line (`role="status"`). While waiting: "Searching the chats". No hits: "No chat says that."
3. **App**: `find` calls `searchChats`. A 404 answers "Search inside chats is off." Any other error calls `say('Could not search the chats: ...')` and answers `''`. `openAt(id, seq)`: `select(id)`, then `setJump({ id, seq, n: n + 1 })`; the focused pane's Chat gets `jump` when its chat is `id`.
4. **Chat**: an effect on `jump?.n` and `tab === 'chat'`, after the pattern at `:189-195`. It opens `knotOf(f, seq)` in `open`, then on the next frame finds `[data-seq="<seq>"]`, calls `scrollIntoView({ block: 'center' })`, sets `tabIndex = -1` and focuses it, and adds `sx-hit` for 2 s.
5. `.sx-hit { outline: 2px solid var(--focus); outline-offset: 2px }`.

Test first:
- `find.test.ts`: `hitCmds` labels and ids; `knotOf` finds a bead inside a run's knot and gives undefined for a plain row.
- `chat-search.browser.test.ts`: chat A has 80 filler messages and then "purple otter" at seq N; chat B has a reply "otters are fine"; a `tool_call` holds "otter".
  - Ctrl+K, type "o": no `/api/search` request; type "otter": In chats shows 2 lines (not the tool's), each with its chat title.
  - Enter on A's line: the hash names A, `[data-seq=N]` lies inside the feed's visible box, has `sx-hit`, and is `document.activeElement`.
  - With A open in pane 2 of two panes, the hit focuses pane 2 and adds no tab.
  - A route that answers 500 (`page.route`) shows the toast "Could not search the chats"; a 404 shows "Search inside chats is off." in the bar.
  - `command-bar.browser.test.ts` still passes (the placeholder line is unchanged).

Done when both pass, plus `tabs.browser`, `split.browser` and `chat-actions.browser`.

### Wave 4

#### T7. The Files side and the file in a pane

| File | Change |
|---|---|
| `packages/app/src/Activity.tsx` | `Side` gets `'files'`; a `VIEWS` row "Files" |
| `packages/app/src/icons.tsx` | a `folder` icon (there is none; `:6-37` is the list) |
| `packages/app/src/viewHash.ts` | `SIDES` gets `files`; the `f` part (the open file) in `readView`/`writeView` |
| `packages/app/test/viewHash.test.ts` | the `f` cases |
| `packages/app/src/FilesSide.tsx` | new: the tree |
| `packages/app/src/files.css` | new |
| `packages/app/src/find.ts` | `listFiles(session, dir)`, `readFile(session, path)` |
| `packages/app/src/FileViewer.tsx` | prop `read` (default `readFileText`); a failed read is shown; prop `overWords` |
| `packages/app/test/fileViewer.test.ts` | the error and `overWords` cases |
| `packages/app/src/Chat.tsx` | prop `file?: string \| null; onFile?(f: string \| null)`; it shows `FileView` like `:231` |
| `packages/app/src/App.tsx` | the `files` side branch; the `f=` state passed to the focused Chat |
| `packages/app/src/commandBar.ts` | a new `add('v:files', 'Views', 'Files', ...)` line (do not edit `:51-52`) |
| `packages/server/test/files.browser.test.ts` | new |

Steps:
1. **FilesSide** `({ sess, onOpen })`: `<aside className="rail" aria-label="Files">` with the folder name and **Refresh**. Nested `<ul role="group">` of buttons with `aria-expanded` on folders. A folder lists on its first open. `more` shows "120 more not shown." A `secret` entry is dimmed with the tip and still clickable (the server's words come back as a toast). A `link` has a mark. A list error calls `say('Could not list <dir>: <words>')`. With no chat: "Open a chat to see its files."
2. **FileViewer**: `read?: (id, file) => Promise<FileReply>`. A rejected read shows `<p className="bad" role="alert">Could not read the file: <words></p>` instead of nothing (fixes `:64`). `overWords` replaces the over line. ChangesView keeps its defaults.
3. **Chat** `file`: `if (file != null && tab === 'chat') return <FileView .../>`. It has a bar with the path, **Copy path** (the existing `CopyButton`), **Back to chat** (and Esc) calling `onFile(null)`, then `FileViewer read={readFile} overWords="This file is larger than 2 MB, so Reins does not show it."`. A refusal (400) shows the server's words with `say` and goes back to the chat.
4. **App**: `f` from `readView` like `c` (`changed`); writing it adds a history entry, so Back closes the file. Only the focused pane gets `file`. Opening a file from the side keeps the side on Files.

Test first:
- `viewHash.test.ts`: `f` is read and written, and dropped unless given (pair: `c` keeps working).
- `fileViewer.test.ts`: a rejected read shows the alert line; `overWords` shows.
- `files.browser.test.ts`: a folder with `src/a.ts`, `big/` (600 files), `.env`, and a junction out.
  - Click Files: the tree shows `big`, `src` (folders first), then `.env` dimmed.
  - Open `big`: 500 items and "100 more not shown.". Open `src`, click `a.ts`: the focused pane shows its numbered lines, the hash has `f=src/a.ts`; reload keeps it; Back shows the chat again.
  - Click `.env`: the toast "Reins does not open files that may hold keys." and no file view; the junction's folder: "This is outside the chat's folder.".
  - Two panes: the file shows in the focused pane only; the other pane's box (`#chat-input` is the focused one's only) still shows its chat.
  - `page.route` the read to 500: the alert line shows.
  - The Changes view still shows a changed file (`w2c.browser.test.ts` still passes).

Done when these pass, plus `tabs.browser`, `split.browser`, `command-bar.browser` and `chat-search.browser`.

## 4. Risks and the test that catches each

| Risk | Caught by |
|---|---|
| A mod serves a core path (`/api/state`, or `/api/sessions/<id>/<word>`, which falls to the last 404) | T1: `state` in `provides.routes` is a problem and core still answers; `CORE_ROUTES` is checked against every `/api/` literal in `server.ts` |
| A mod route skips auth, Host or Origin | T1: 401 without a token, 403 for a bad Host and a bad Origin on `/api/toy` (the checks run in `handle` before `dispatch`) |
| Two mods claim one route, or a mod registers a route it did not list | T1: the second is refused with the holder's id; an unlisted name is a problem line |
| A route on a kind that should not have one | T1: a step mod with `provides.routes` is refused |
| A thrown handler takes the server down or leaks a path in the error | T1: 500 "Internal error." and the next call works (`server.ts:2118-2123`) |
| Search returns tool noise | T1 `findText` and T2: `tool_call` and `command_output` rows are not hits |
| Search shows a key, or finds rows by a key's text | T1: the redacting `findText` line (the store spreads `...store` first, `store.ts:152`); T2: a query that holds a key is refused, and a later key shows as the placeholder |
| Search is slow on big logs or blocks the server | T2: 20,000 rows under 1,500 ms and `readLog` never called; `limit` in the SQL; ponytail note for FTS5 |
| Files read outside the chat's folder (`..`, absolute, network, `C:foo`) | T3: each is refused before a read |
| A symlink or junction out of the folder | T3: `confine` follows to the real path (`paths.ts:209,213`); the junction and symlink cases are refused, an inside link reads |
| Files read into the Reins home, or a hard link to `secrets.json` | T3: the home inside the project is left out and refused (`HOME_WORDS`); the hard link is caught by `homeGuard` |
| `.env`, private keys or credential files are shown | T3: the secret-name table refuses and marks them; T7: the toast, no viewer |
| The page names a folder and reads it | T3: `cwd=` in the query is ignored; the folder comes from the chat id |
| Huge or binary files | T3: 3 MB gives `over`, a NUL gives `binary` (read stops at `MAX + 1`); T7 shows the words |
| A folder of 100,000 files freezes the side | T3: 500 at most and `more`; T7: lazy listing, "N more not shown." |
| A failed file read is swallowed (`FileViewer.tsx:64`) | T7: `fileViewer.test.ts` alert line and the browser 500 case |
| A hit opens in a folded step and nothing shows | T6: `knotOf` unit case; the browser case checks the row is visible and focused |
| A hit opens a second copy of a chat in another pane | T6: the two-pane case adds no tab (`select` goes through W45's `openIn`) |
| Memory now reads any folder | T5: only folders of known chats; a folder no chat has is still 400 |
| Playbooks pick starts a chat when one exists | T4: the pick selects B's newest chat, one `POST /api/sessions` only when the folder has none |
| A new mod row breaks the Mods page tests | T2, T3 run `mods-loader.test.ts`, `firstrun.browser` and `mcp.browser` |
| Raw sizes or colours in `files.css` or `chat.css` | `tokens.test.ts` (`--line`, `--focus`, `--s*`, `--fs-*` only) |
| "session" or other banned words on screen | `plainWords.test.ts`; T5 changes `NOT_OPEN` to "cwd must be the folder of a chat." |
| An allow-list line changed by accident (`commandBar.ts:51-52`, `App.tsx` lines with `stop`) | `no-kind-branch.test.ts`; new lines are added, old ones left alone; the lead re-syncs on merge |
| Two tasks edit one file in a wave | The waves: `server.ts` T1 then T5; `App.tsx` T4, T5, T6, T7 in four waves; `Chat.tsx` T6 then T7; `find.ts` T6 then T7 |

## Lead fixes after the review (these win over the text above)

The review is docs/plan/w46-review.md. Read its items for your task; do its non-blocking items too where they touch your files.

1. **T5 is dropped; Memory with no chat is app only and moves into T4.** No server.ts or memory.ts edits (`isOpenFolder` and memory `isOpen` also guard writes, checks and auto jobs). With no open chat, Memory shows the recent folders; a pick selects that folder's newest live chat, else runs `start(cwd)`. Reuse `newestChatIn` with a live-only flag. T4's browser test checks no `PUT /api/check` or memory write is sent. Waves: W1 = T1, T4. W2 = T2, T3. W3 = T6. W4 = T7.
2. **(T3) Secrets through a link.** Test the secret table against the requested name and against `basename(c.abs)` (the real path `confine` gives), without case on win32 (`.ENV`, `ID_RSA`). Add `.git-credentials` and `.pypirc` to the table. Tests: a link `notes.txt` pointing to `.env` gives 400; `.ENV` gives 400.
3. **(T7) Esc in the file view never stops a chat.** Add `file != null` to Chat's Esc effect early return and its deps (Chat.tsx:156-169). Browser test: busy chat, open a file, press Esc: the file closes, no `/stop` request, the chat still runs.
4. **(T7) A failed read shows its words.** Add an `{ error: string }` reply to `FileReply` and draw the alert in `FileBody`; unit-test `FileBody`; the browser 500 case covers the effect.
5. **allow.json is the lead's.** Builders may run `E:/bench/allow-sync.py` so their own guard passes (fix a wrapped line by hand); the lead re-syncs after each merge.
