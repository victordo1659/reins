# Providers are mods

> Writing a step, a test, a card or a playbook, the default pack, Customize, the `fork` step and the Share file are in [`PACK.md`](PACK.md). This file covers providers, protocols, and the rules every mod follows.

A provider is one folder in `<home>/mods/<id>/` with a `mod.json`. The home is `~/.reins` unless `REINS_HOME` says otherwise. Reins reads the folder when it starts and again after every change in Settings. A mod that has a mistake is listed with the reason, and nothing else stops.

There are two kinds you need here:

- A **provider** is data. It names a protocol, an address, a key variable and the models. It runs no code.
- A **protocol** (a wire) is a provider mod with code and no `models`. It turns Reins' neutral request into one API's request and the stream back into events. Two ship with Reins, for the two common chat styles. Write your own only when your API speaks neither.

## A data provider in 10 lines

```json
{
  "reins": 1, "id": "acme", "kind": "provider", "version": "1.0.0", "label": "Acme",
  "protocol": "openai-chat",
  "baseUrl": "https://api.acme.example/v1",
  "auth": { "style": "bearer", "keyEnv": ["ACME_API_KEY"] },
  "defaultModel": "acme-1",
  "models": [{ "id": "acme-1", "context": 128000, "maxOutput": 8000, "tools": true, "price": { "input": 1, "output": 2 } }]
}
```

- The folder name and `id` must be the same: lowercase letters, digits and dashes.
- Prices are USD per million tokens. A model with no price has an unknown cost, and Reins will not hold a USD budget on it. A provider-level `price` covers every model that has none (use `0` and `0` for a program on your own machine).
- `keyEnv` names must end in `_API_KEY`, `_KEY` or `_TOKEN`. The key itself never goes in a mod.
- `modelsUrl` is optional and must be on the same address as `baseUrl`.
- Run a session as `acme:acme-1`: the provider, a colon, the model.
- `small` (optional) is the id of a cheap model of this provider. Reins uses it for small jobs it does for the agent, such as reading a long page (`ctx.ask`, see Tool mods).
- `nativeSearch` (optional) says the provider can search the web by itself: `{ "tool": { ... }, "usdPerCall": 0.01, "model": "..." }`. `tool` is the tool object Reins adds to the request (the `anthropic-messages` and `openai-responses` wires know how). `usdPerCall` is the price of one search, added to the cost of the call (0 on a login). `model` is optional: the model that does the search, when `small` is not the one to use. A provider with no `nativeSearch` answers a native search with `This provider has no native search.`

## Add a custom endpoint from Settings

1. Open Settings, then Providers, then **Add custom endpoint**.
2. Fill in the label, the id, the protocol, the base URL and how the key is sent (bearer, a named header, or none).
3. Add at least one model: its id, its window, and its prices if you know them.
4. Save. Reins writes the same `mod.json` as above. A mistake is shown next to the field.
5. Set the key (or set the variable in your environment), then press **Test connection**. Reins asks first: "Allow Reins to send your key, and your prompts and files in sessions on this provider, to <host>?" The yes is for that address and for sessions as well as the test, so a session on this provider does not ask again. Say yes only for an address you trust.

## A custom wire (a provider mod with code)

A wire is a provider mod (`"kind": "provider"`) with `main` and no `models`. It is a folder with a `mod.json` and one file of code:

```json
{ "reins": 1, "id": "toy-echo", "kind": "provider", "version": "1.0.0", "label": "Toy echo wire", "main": "index.js" }
```

`main` must default-export a function. Reins calls it once with `{ env, registerProtocol }`. It registers a protocol: an `id` and a `wire`. Reins keeps the history and runs the agent loop; the wire only makes one model call.

The wire has one required method. `call(req, provider, host, signal)` is an async generator of events: `text`, `thinking`, `tool_call` (once, complete, with `args` as JSON text), `usage`, and a last `done`. `host.send` is the only way to reach the network: it adds the key, asks for consent and hides the key in errors. `host.redact` cleans any text you put in an error. A stream that ends before it is complete must throw (it is tried again, and nothing of it is kept). A reply that carried no usage at all yields `{ type: 'usage', usage, unknown: true }`: its cost is then unknown, never 0, and a USD budget stops honestly. The loop cuts a reply over 4 MiB or a call over 30 minutes. A provider's `body` (and a model's, and a reasoning level's) is merged into every request, but it cannot name `model`, `messages`, `tools`, `stream` or `stream_options`: Reins writes those.

### Images and files (`accepts`)

A protocol, a provider or one of its models may say which files it takes: `"accepts": { "user": [...], "result": [...] }`. `user` is what a user message may carry, `result` what a tool result may carry. Each is a list of mimes: `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `application/pdf`, and the sound types Reins knows (a sound is never sent today). The model's list wins over the provider's, and the provider's over the protocol's. With none, the model takes text only: Reins sends a text file as its text (cleaned of keys) and any other file as a short note, so nothing is dropped without a word. The shapes on the wire are your protocol's code; `accepts` only says what it can carry. Binary files (images, PDFs) are not scanned for keys. A bad `accepts` is a problem line on the mod, never a crash.

The whole toy wire from `test/fixtures/mods/toy-echo/index.js` is the minimal complete example. Round one answers with a shell call. Round two, after the result, answers with text and a usage count, so a cost is worked out.

```js
import fs from 'node:fs';
import process from 'node:process';

const marker = process.env.TOY_MARKER;
if (marker) fs.appendFileSync(marker, 'toy-echo loaded\n');

const usage = (input, output) => ({ type: 'usage', usage: { input, output, cacheRead: 0, cacheWrite: 0, reasoning: 0 } });

const wire = {
  async *call(req, p, h, signal) {
    if (!h.send) throw new Error('This host cannot send requests to a provider.');
    const res = await h.send(p, `${p.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: req.model, messages: [] }),
      signal,
    }, 'chat');
    const said = await res.text();
    if (!res.ok) throw new Error(`The toy provider answered ${res.status}.`);

    const last = req.messages.at(-1);
    const result = last?.blocks.find((b) => b.type === 'tool_result');
    if (!result) {
      const shell = req.tools?.find((t) => t.name === 'Bash' || t.name === 'PowerShell');
      if (!shell) throw new Error('The toy wire needs a shell tool.');
      yield { type: 'tool_call', id: 'toy-1', name: shell.name, args: JSON.stringify({ command: 'echo toy-ok' }) };
      yield usage(100, 20);
      yield { type: 'done', stop: 'tool_use' };
      return;
    }
    yield { type: 'text', text: `echo-1 saw: ${result.content}\nprovider said: ${said}\nREINS: done` };
    yield usage(200, 30);
    yield { type: 'done', stop: 'end_turn' };
  },
};

export default function activate(api) {
  api.registerProtocol({ id: 'toy-echo', wire });
}
```

Write the file as an ES module. Node 22.12 and later reads `export default` in a `.js` file by itself. If yours does not, name the file `index.mjs` and set `main` to match.

A provider then uses it with `"protocol": "toy-echo"`. The provider needs the protocol installed (and trusted) first, or it is listed as invalid.

Reins has no unload for code. When a mod's files change, Reins loads the new copy only after a restart, and Settings says so.

### What a code mod may touch

Node has no sandbox. A trusted code mod runs in the Reins server process with the user's rights: it can read every file, every key in `secrets.json`, and the network. The trust prompt promises only this: Reins shows what the mod is, runs exactly the bytes you trusted, asks again when any file changes, and never runs untrusted code. It does not promise the code is safe. Data-only mods run no code.

## What is confined and what is not

The agent in a loop session has file tools (read, write, edit, glob, grep) and a shell tool.

**The file tools are confined.**
- A path is refused before any disk call when it is a network path (`\\` or `//`), a device path, a drive-relative path like `C:foo`, a Windows device name (`CON`, `NUL`, `COM1` and so on), or a short name like `PROGRA~1`. These checks run on every system.
- Other paths are resolved to their real place (links followed) and compared with the project folder. Inside the project: reads run, and writes run after the usual checks. Outside it: every file tool asks you first.
- The Reins home is open like any folder outside the project, except what holds keys, logins or the server's token, and what you trust and forbid (`HOME_CLOSED` in `loop/paths.ts`): those are refused, even if you would say yes. A search of a folder above the home does not go into it.
- Glob and grep do not follow links, stop at depth 20, skip `node_modules` and `.git`, and drop any result outside the project.

**The shell is NOT confined to the project folder.** It is a real shell with your rights. A command can read or write anything you can. Its guards are only these:
- every shell command asks for your yes (auto-approve answers it for you);
- a command that names one of those closed files of the Reins home (`~/.reins/card-key`) or `secrets.json` is refused by a word scan, which a determined command can get around;
- its environment has no provider key variable, no `REINS_*` variable, and no variable whose value holds a known key.

Do not treat the approval as optional. Read the command before you say yes.

## Things to know about loop sessions

- Loop sessions (API providers) read `AGENTS.md` from the project folder, not `CLAUDE.md`. They do not read `.claude/` settings either. Put shared rules in `AGENTS.md`.
- A conversation with a loop session is a file in `<home>/conversations/`. Switching between two providers keeps it.

## Test a provider with the fake server

`test/fake-provider.ts` starts a scripted server on `127.0.0.1` that speaks both common chat styles and a model list.

```ts
const fake = await startFakeProvider();
fake.push({ text: 'hello', usage: { prompt_tokens: 10, completion_tokens: 5 } });
// point the provider's baseUrl at `${fake.url}/v1`, run a session, then read what was sent:
fake.requests; // { path, headers, body } of every request, in order
fake.list.data = [{ id: 'm1' }]; // the model list it answers with
await fake.close();
```

- One `push` is one model reply. A reply can hold `text`, `reasoning`, `toolCalls`, `usage`, a `status` with a `body` for an error, or `hangMs` to be slow.
- The requests show the `authorization` header, so a test can check that the key arrived and nowhere else.
- `test/toy-provider.test.ts` is a complete example: it installs the toy wire and the toy provider, runs a playbook with an approval, checks the cost, exports to a second home, removes it, adds it back and removes it again.

## Export, import and the trust prompt

- **Export** (Settings > Add-ons > Export) gives one JSON file with the mod's text files. It never holds a key, `secrets.json` or any file of the home. Reins refuses to export a file that holds a key it knows.
- **Import** shows a preview first: the id, the kind, the files, and whether it replaces a built-in. Then you import.
- A mod with code has two import buttons. **Trust and import** runs the code at once. **Import without running its code** installs it but does not run it: it waits as "needs trust" until you press Trust on its row in Settings > Add-ons. Trust asks the same question first. The prompt says: "This mod runs its own code inside Reins, with your rights: it can read your files and your keys, and use the network. Reins cannot limit what it does. Trust it only if you trust its author." Say yes only to code you have read or whose author you trust.
- Trust is by hash of every file. If one byte of one file changes, Reins asks again, and the new code does not run until you do. Removing a mod removes its trust, so the same files imported again ask again.
- A data mod has no prompt, because it runs nothing. It still never carries a key: export it, send it, import it, and the new home has to set its own key and give its own consent.

- Removing a protocol that an installed provider uses asks first and names those providers: "Providers that use it will stop working: ...". The server refuses it too (409, "is needed by ..."): remove the provider first.
- Before you import a provider, the preview says where it sends your prompts and files ("sends your prompts and files to <host>", with "over plain http" when it applies), whether Reins already holds a key saved for that id ("uses the key saved for <id>"), and which key variables are set now ("reads <NAME>"). A mod file cannot make itself the default provider; choose that in Settings.

## Money limits you should know

- A USD budget is held only when Reins knows what the session has spent. A reply with no usage, a call that failed after the provider began to answer, or a session whose file lost a line makes the spend **unknown**, and Reins does not guess zero.
- When the spend is unknown and a dollar limit is set, the next call is not sent and the pause says: "Reins cannot tell what this session has spent, so Allow cannot raise the dollar limit. Start a new session or remove the limit."
- Stop in the middle of a reply may leave a partly billed call uncounted: the provider bills what it generated, but Reins only counts a call whose usage it received.

## Where keys live

- A key you set in Settings is stored in plain text in `<home>/secrets.json`. The file is private to your user on systems that support it, and is not encrypted. Programs running as you can read it.
- An environment variable (the name in `keyEnv`) always works instead, and is the safer choice on a shared machine.
- Reins hides every known key in what it shows, logs and saves: events, the conversation file, error text, command output and exports. Hiding is a safety net, not a promise: a command you approve can still print a key it finds.
- Removing a provider keeps its key in `secrets.json`, so installing it again finds it. Clear the key first if you want it gone.

## Logins (bundled providers only)

A bundled provider can use a login instead of a key. `auth.login` is one entry or a list of up to 4. The order Reins reads them in: a key saved in Settings; an entry with `authorize` (a login made in Reins); the `keyEnv` variable; the other entries. The first that gives a token is used.

An entry is `{ "path", "at", "refresh": { "url", "clientId" } }`, with an optional `dirEnv` and `authorize`:

- `names`: `{ "access", "refresh", "expires" }`, for a file that keeps the three fields under other names. With no `expires`, the expiry is the `exp` of the access token (a JWT); a token with no `exp` reads as missing. Every other field of the file is left as it is.
- `path` and `at`: the file, and the object in it that holds `accessToken`, `refreshToken` and `expiresAt`. A path that starts with `~` or is absolute is another program's file: it is read as it is and written back on a refresh. A plain path ending in `.json` (`logins/claude-sub.json`) is a file Reins made, in `<home>`.
- `refresh`: where an ended token is renewed. The new token is written back to the same file.
- `dirEnv`: an environment variable that names the folder of the file.
- `authorize`: `{ "url", "redirect", "scope", "query", "form" }`, on a plain path only and on one entry at most. It lets Reins make the login itself (Settings > Providers > Log in, or `reins login`): the user opens the address, signs in and pastes the code back (PKCE). The `redirect` is an https address, or `http://localhost:<port>/...` (or `127.0.0.1`) for a provider whose client may only redirect there: Reins does not listen on it, the page does not load, and the user pastes the address from the address bar (the code and state in it are used). `form: true` trades the code as a form instead of JSON.

A 401 or 403 from the `refresh` address, or a 400 that says the grant is gone, ends the login: the chat shows the Log in button.

`auth.claimHeaders` (bundled providers only) sends parts of the login token as headers: `{ "Header-Name": [["claim", "field"], ...] }`, up to 4 headers with up to 4 paths each. The token is read as a JWT; for each header the first path that holds a non-empty string is sent. A token that is not a JWT sends none. They go only where the key goes.

When a login has ended, or the provider answers 401, the chat says so with a Log in button and the status bar shows it. Reins never moves to another provider because of it. A user provider mod cannot carry `auth.login`.

## Step and test mods

A step mod (`"kind": "step"`) adds a **step** (`provides.steps`) or a **card** (`provides.cards`). A test mod (`"kind": "test"`) adds a **test** that a `gate`, `if` or `repeat` can make, such as `tests pass` (`provides.conditions`). It is one folder, `<home>/mods/<id>/`, with a `mod.json`. The folder name and the `id` must be the same: lowercase letters, digits and dashes, starting with a letter or a digit, at most 40 characters.

A step has code (`main`) or no code at all (`turn`, see Data steps). A test and a card always need code.

### The manifest

| Field | Rule |
|---|---|
| `reins`, `id`, `kind`, `version`, `label` | Required, as for every mod. `kind` is `step` or `test`. |
| `description` | Optional text. |
| `main` | The code file, inside the folder. A block has `main` or `turn`, never both. |
| `turn`, `statusLine` | Data blocks only (see below). |
| `order` | Required, a number. It sets where the kind or condition sits in core's registry. The default pack's blocks use 10 to 140 (their views, 10 to 150), and its conditions use 10 to 110. Pick a number above 150 for a new block. |
| `provides` | Required. It lists everything the mod may add (below). |
| `view` | Blocks only. The block's face, as JSON (below). |
| `tracks` | Blocks only, optional, `true` or `false`. Says the block's ops may start tracks (several sessions at once, spending USD). A block with code that says it, or whose code calls `tracks.start`, gets one more line under the trust prompt: "This mod may run several sessions at once and spend money on them." |
| `reads` | Blocks only, optional: `{ "noun": a name, "folder": a name, "name": [1 to 4 field names] }`. Says the block reads files from a folder of this computer, named by the step's `title` or attributes. The Share file does not carry those files and says so with the `noun` (the playbook says `{ "noun": "playbook", "folder": "blocks", "name": ["title", "playbook"] }`). |

`provides` takes these keys:

- A step: `steps`, `ops`, `attrs` and `events`. A data step lists exactly one step and no ops.
- A test: `conditions`.
- A card: `cards`. A tool or scheduler mod: `tools` (see Tool mods).

Each list holds at most **50 names**. A name starts with a letter, and holds only letters, digits, `-` and `_`. It is at most 40 characters. A name may not repeat. Any other key in `provides` is refused.

`view` is an object of at most **32 KB** of JSON text. Its `kind` must be one of `provides.steps`. Its `fields` and `line` lists are required, with at most 50 entries each. `fresh` (an object) and `order` (a number) are optional. No text in the view may hold a control, line-break or direction-changing character. A zero-width one counts too. Keys count as text.

A view may also carry `status` (what an event of the block does to the run's marks, one rule for each event in `provides.events`: `state`, `why`, `attempts`, `cursor`, `gate`, `opens`, `label`, `when`; the types are `StatusRule` in `packages/core/src/nodes/fields.ts`) and `hidden` (a list of the block's events that draw no row). Both are plain data, checked by the same shared check as the rest of the view, and an event core logs itself cannot be named in either. An event with a `status` rule draws no row of its own (the feed takes it as part of the step's knot); an event you want drawn gets a `rows` entry and no `status` rule.
The server checks the fields above. It does not check the other view keys (`colour`, `card`, `sub`, `rows`). Those are the `KindView` type in `packages/core/src/nodes/fields.ts`.

A manifest that fails a check is listed with the reason, in plain words. Its code is never read.

The app gets the views of every block mod from `GET /api/kinds`, built from the manifest only. A mod cannot give a view to a built-in block name, except the Customize copy of that block (see `PACK.md`). The block list sorts by the view's `order`, and falls back to the manifest's `order`.

### The code: `activate(api)`

The default export of `main` is `activate(api)`. Reins calls it once. The `api` is built for this mod, limited to what `provides` lists, and frozen.

- `registerBlock(node)`: one argument, a `NodeType` (see `packages/core/src/nodes/README.md`). The block's view is the manifest's `view`. Code cannot give a view.
- `registerCondition(c)`: a `CondType`.
- `registerCard(c)`: a `CardType`.
- `core`: exactly eleven functions (`buildApi` in `loader.ts`; the object is frozen). Nothing else: not `register`, `NODES`, `CONDS`, `CARDS` or `opOf`. They are plain functions of core; none of them registers anything or reads a registry for you to change.

  | Function | What it does | Safety |
  |---|---|---|
  | `checkMode(step, ctx)` | A `validate` hook: pushes an error when the step's `mode:` is not `read-only` or `write`. | Pure. |
  | `checkSkills(step, ctx)` | A `validate` hook: pushes an error when the step's `skills:` has more than 5 names or a name that is not a skill name. | Pure. |
  | `turnInstr(step)` | The `TURN` instruction for a step: a turn under the step's own mode and cards. A block pushes it from `compile`. | Builds data; calls `policyOf`. |
  | `policyOf(step)` | What the step's turn may do (`mode`, `guards`, `allowShell`), from its `mode:` and its cards. | Runs the `policy` hook of each card on the step, which is other mods' code. |
  | `parseCond(src, pos?)` | Reads condition text into `{ cond }` or `{ diag }`, for a block that takes a condition in its heading (like `if`). | Runs the `parse` of the registered condition atoms. |
  | `printCond(cond)` | Prints a condition back to text. | Runs the `print` of the atoms. |
  | `driftFound(events)` | True when any drift signal fires in a run's events (the `drift` condition's test). | Pure; reads the array, never writes it. |
  | `globMatcher(glob)` | A function that tests a project-relative path against a playbook glob (picomatch's defaults). | Pure. A pattern it cannot read may throw, so check with `isValidGlob` first. |
  | `isValidGlob(glob)` | True when the text is a glob Reins accepts. | Pure. |
  | `reinsStatus(text)` | The last `REINS: done / pass / fail / blocked` status of a reply as `{ word, reason }`, or undefined when it has none. | Pure. |
  | `relPath(path, cwd)` | A tool path with `\` turned into `/`, `.` and `..` resolved, and made relative to `cwd` when it lies inside it. | Pure; touches no file. |

  The last five exist so that a block, a condition or a card can do its work without importing a package: a mod may not import `@reins/core` or the glob package itself. The default pack uses them (`cond-touches` uses `globMatcher` and `relPath`, `cond-drift` uses `driftFound`, `card-guard` uses `isValidGlob`).
- `env` and `registerProtocol`, as for a protocol mod.

When `activate` returns or throws, the registrars refuse with "the api can only be used while the mod activates." `core` stays callable, because a block calls `turnInstr` when it runs.

Each registrar refuses, and the line names the mod:

- a kind, op, attribute, condition or card the mod did not list;
- a `heading.owns` key, or a `count` or `print` event, the mod did not list;
- a registrar its kind does not allow (a condition mod that calls `registerBlock`);
- one of the core ops `TURN`, `JUMP`, `END` or `NODE`;
- a kind that core already has (`kind "say" is already registered`).

The block's node is copied once, before the check, and core stores that copy. A getter that changes the original later changes nothing.

The eight question cards belong to core. They are not in the card registry, so no card mod can replace them. They are plain data; see "Conditions, cards and question cards" below.

### Templates

Two places use a template. Both use `{...}` placeholders. Neither runs code.

- A data block's `turn`, in the manifest. `{attr}` is replaced by the step's attribute of that name. `{a|b}` uses `a` if the step sets it, and `b` if not. Each name must be in `provides.attrs`. A filled value is one line of at most 1000 characters, and the whole prompt is at most 16 KB. A turn has no formats.
- A view's `sub` (the small text on the face) and `rows` (feed rows). `{path}` reads a value by dots, such as `{attrs.playbook}`. `{a|b|c}` takes the first one that has text. `{path:usd}` shows dollars, such as `$0.0123`. `{path:count}` shows a number with separators, such as `1,234`. A template that does not parse is shown as its own text. The filler reads only the object's own values, never a getter.

### Data steps

A step with `turn` and no `main` runs no code. Its step compiles to one prompt turn, filled from the template. The turn runs under the step's own mode, so `mode: read-only` in the playbook makes it read-only. The manifest cannot set `policy`, `mode`, `allowShell` or `tools`. The block has no ops and no heading. A data block needs no trust, because it runs nothing. Its `statusLine` is optional: one line, at most 200 characters, with no hidden character.

This is the whole `toy-ask` mod (`packages/server/test/fixtures/mods/toy-ask/mod.json`):

```json
{
  "reins": 1,
  "id": "toy-ask",
  "kind": "step",
  "version": "1.0.0",
  "label": "Toy ask",
  "description": "A data step for tests: no code, one prompt about `topic` (and `mode`, if given).",
  "order": 150,
  "provides": { "steps": ["ask"], "attrs": ["topic", "mode"] },
  "turn": "Answer about {topic} in one line. Mode: {mode|topic}.",
  "statusLine": "REINS: done | blocked: <reason>",
  "view": {
    "kind": "ask",
    "order": 150,
    "colour": "soft",
    "fields": [{ "key": "topic", "label": "Topic", "input": "text" }],
    "line": ["ask", { "field": "topic" }],
    "card": { "label": "ask", "section": "Flow" },
    "fresh": { "attrs": { "topic": "cats" } }
  }
}
```

A playbook step that uses it:

```
## ask
topic: dogs
mode: read-only
```

The prompt is "Answer about dogs in one line. Mode: read-only." Without `mode`, `{mode|topic}` falls back to the topic, so the prompt reads "Mode: dogs."

### Conditions, cards and question cards

A condition or card mod gives its editor data in the manifest `view`, keyed by each name in `provides.conditions` or `provides.cards`. A condition view is `{ label, fresh, param? }`; `param.key` must be one of `cmd`, `q`, `n`, `glob`. A card view is `{ section, add }`. The app builds its menus from the served list, so a mod condition shows up in the menu with no app change.

The eight question cards (gate, budget, usd, tool, trust, switch, judge, resume) belong to core. A mod cannot register, replace or switch one: a manifest that names one is refused. They are plain data in `packages/server/src/questions/`, one file each, and the app reads them from the same served list.

### When a change applies

Reins registers each block, condition and card in core once, when the server starts. A registration stays until the server stops. So a reload (after a change in Settings) never registers a mod twice, and never removes it.

- A mod that is registered and unchanged stays as it is.
- A mod whose `mod.json` or code changed, that was switched off, that is no longer trusted, or that was removed keeps its old registration. Settings says `` `<id>`: applies after a restart. ``
- A mod that was not registered yet (a new one, or one trusted or turned on after start) registers at once. It does not wait for a restart.
- A user mod with the id of a bundled block, condition or card mod replaces it (that is what Customize makes: see `PACK.md`). The copy may cover only what the bundled mod itself `provides`: a copy of `say` may replace `say`, never `end` or `gate`. Reins enforces this (`mayShadow` in `loader.ts`). The copy's `view` may also say `stops` and `coreRows` (the feed rows of events core logs) only as far as the built-in's view does; see `PACK.md`. A copy of a built-in waits for a restart.

### Trust

Before any of its code runs, the row in Settings (and the import preview) shows:

- what the mod adds, as lines such as ``adds the block `beep` ``, `its operations: BEEP`, `may log the events: beeped`, `may use the attributes: times`, and `shown in the block list as "beep" under "Flow"`;
- a warning when Reins already has a block, condition or card of that name, because its code would be refused at start;
- the block's face, from its `view`. The block list draws it marked as not trusted, and nothing of it runs.

Trust then asks the code prompt: "This mod runs its own code inside Reins, with your rights: it can read your files and your keys, and use the network. Reins cannot limit what it does. Trust it only if you trust its author."

Trust is by hash of every file in the folder, `mod.json` included. A change to `provides`, to `view` or to any byte of code asks again. The new code does not run until you trust it.

### What is contained

Reins limits what a mod's code can do to core, through its hooks and ops.

- A hook that throws does not break Reins. Saving, printing, reading and checking carry on. A throw in `compile` or in a check shows as an error on the step.
- The print, count and check hooks get a copy of the step, the instruction or the event. A compile hook builds the program, so what it pushes is the program; Reins checks the program after it is compiled (see below).
- A node is copied once, before the check. The copy is what core runs.
- A stuck op does not hold Stop. Stop returns at once, and the op's late writes are dropped.
- A mod op's `vm` is the run's own hands, fenced. These members are checked: `vm.log` (only the event names the mod listed), `vm.command` (only the commands the op lists in `commands`), `vm.goto` and `vm.tracks.start` (to a place in the program). These are also there and act with the run's own authority: `vm.pause`, `vm.takeLink`, `vm.turn`, `vm.ensureSession`, `vm.setRecall` and `vm.handBack`. A mod you trust can therefore pause its track, run a turn and hand text back; trust one only if you would let it do that.
- The program is checked after it is compiled. A jump or a start to a place outside the program is refused, and the run does not start.
- Output is capped: a heading at 200 characters, a count key at 40, a printed line at 300, and an error message at 200.
- A throw from a mod op pauses its track.

### What is not contained

A trusted mod's code runs in the Reins server process, with the server's rights. It can read your files, the keys in `secrets.json`, and use the network. The limits above cover only how core calls a block. They are not a sandbox. Trust a mod only if you trust its author.

These are not stopped either:

- a loop that never waits, and `process.exit`;
- a condition's `parse` or `evaluate`, and a card's hooks, when they throw. They throw into core. Only a condition's `commands` is read safely;
- the store, recall, session and turn functions that a block gets from the run. A block runs turns by design;
- a mod that imports `@reins/core` itself.

### Runner mods

A runner mod tells Reins how to read a failed check and run its failing files alone. It is a code mod: `kind: "runner"`, `main`, no `provides`. It registers under its own id, and a run names it with `runner`.

```js
export default function activate(api) {
  api.registerRunner({ failed, one, jobs, tests, suggests });
}
```

- `failed(output)` returns the failing files. Return `[]` when you cannot tell: Reins then repeats the whole check, which is always safe.
- `one(file)` returns the command that runs one file. It must fail on a file it cannot find, never pass.
- `jobs(files)` returns `{ file, weight?, group? }` for each file, so the queue can cap a group.
- `tests(output, file)` (optional) lists the failing tests of a file. `suggests` (optional) proposes group caps; the owner's `jobs.groups` wins.
- A function that throws costs only the runner: that check falls back to the whole-check retry.
- It runs your code with your rights, so trust works as for any code mod.

### A worked example: toy-beep

This walks through `packages/server/test/fixtures/mods/toy-beep`, from install to a second home.

1. **Install.** Copy `mod.json` and `index.js` from that fixture folder into `<home>/mods/toy-beep/`. The home is `~/.reins`, or `REINS_HOME`. Reins reads the folder when it starts and after each change in Settings. The row says "needs trust".
2. **Preview.** Open Settings > Add-ons. The row of the mod lists what the mod adds: the block `beep`, its operation `BEEP`, the event `beeped`, the attribute `times`, and its place under "Flow". Nothing has run.
3. **Trust.** Press Trust, read the prompt, and say yes. Reins sends the hash the row showed. A different hash is refused. The block now runs, and `beep` is in the block list under Flow.
4. **Restart.** Stop Reins and start it again. The block registers at start. Its hash still matches, so there is no prompt.
5. **Use.** Save a playbook and check it:

   ```
   ---
   reins: 1
   name: toy
   budget: { turns: 5, minutes: 5 }
   always: []
   ---

   ## beep
   times: 2

   ## phase one
   > go
   ```

   `reins doctor --no-probe` lists the loaded mods, with no model call. `reins run toy.reins.md` runs the playbook with your provider. The terminal prints `  beeped x2`, and the receipt counts `beeps 1`.
6. **Export.** In Settings > Add-ons, press Export on the toy-beep row. You get one JSON file with `mod.json` and `index.js`. It holds no key and nothing from the home.
7. **Import elsewhere.** On another machine, or with another `REINS_HOME`, open Settings > Add-ons and choose Import. The preview shows the same lines and the same hash, and nothing is registered yet. Press "Import without running its code" to install it as "needs trust", or "Trust and import" to run it at once.

A data step needs the same steps, except the trust. `toy-ask` runs no code, so it has no prompt.

## Agent look (skills mods with `style`)

A skills mod with a `style` is data only (no `main`; a manifest with code is refused). It says how agents are named and drawn:

```json
{ "reins": 1, "id": "my-look", "kind": "skills", "version": "1.0.0", "label": "My look",
  "style": { "name": "{slug}-{n}", "palette": ["#5b8def", "#e0795a"], "cursor": { "shape": "M3 2L3 19L8 14Z", "label": "{name}" } } }
```

- `name` may use `{slug}` (the model, such as `sonnet-5-5`) and `{n}` (the agent's number). Nothing else in braces.
- `palette` is 1 to 32 colours written `#rrggbb`. Agents take them in start order and wrap around.
- `cursor.shape` is SVG path data in a 24 by 24 box; `cursor.label` may use `{name}`.
- One style is in force. A mod you installed beats a bundled one; with two of the same source the lowest id wins. A mod with the id `agent-style-default` replaces the bundled look.

## Chat commands and skill folders (command and skills mods)

Both are data only (no `main`).

A `command` mod lists the `/` commands of the chat box. Each is one of two things: a `call`, the session action it runs with a body (`{ "action": "compress" }`, or `{ "action": "settings", "body": { "model": "{arg}" } }`), or an `open`, the name of a view the app opens. Give `arg` (and `argRequired`) when the command takes text; `{arg}` in a body string is filled with it, and no other `{...}` is allowed. At most one command per mod may be marked `"playbook": true`: the saved playbooks copy its call. `commands-core` is the shipped list; add another mod to add commands. Which actions and views exist is checked when the list is built, so a command that names a missing one is left out and shown as a problem by `/help`.

A skills mod with `paths` says where skills (folders with a `SKILL.md`) are found: `"read": true` means the agent reads them (`skills-project`: `.agents/skills` and `.claude/skills` in the project), `false` means they are only offered on Browse and Add copies one into `<home>/skills`. A relative path is in the project. `~/...` is under the home folder, and `dirEnv` names a variable that moves it (as in a login path). `@mod/<folder>` is a folder inside the mod's own folder (no `..`, no backslash, no links); only a bundled skills mod may use it (`skills-media` and `skills-build` ship theirs this way), and a user mod with it is refused. No other forms. Remove a source mod to stop looking there. When two skills have one name, the first of these is used: `<home>/skills`, the project's, those of other mods, and last the ones Reins ships. `"listed": false` keeps the names out of the system prompt, where every chat pays for them; `reins_find`, `reins_load`, the `/` menu and a playbook's `skills:` line still find them (`skills-build`, the methods of the Build task and Milestone playbooks). A skill folder that also holds a plain file playbook.reins.md is a playbook as well: Reins runs those steps, the agent sees it as one playbook: item, and other agents read SKILL.md as usual. Hermes' folder also follows `HERMES_HOME`. `reins import hermes` turns on reading it in place by adding your own copy of `skills-hermes`; your copy does not get later changes to the built-in one.

The agent finds skills, playbooks, MCP tools and blocks with `reins_find`, and Reins suggests the ones that fit each message you send. `triggers` helps it: a list of 1 to 20 short words or phrases, each one line of at most 40 characters. When a trigger stands in your message as whole words, in order, that item is suggested. A `SKILL.md` lists them in its front matter (`triggers: [pdf, acrobat]`). A `template` mod and an `mcp-server` mod list them in the manifest (`"triggers": ["pdf"]`); a server's triggers go to each of its tools. A bad list is dropped from a skill (the skill still loads) and refused in a mod manifest. With none, only the name and description words count.

## MCP servers and hooks (mcp-server and hook mods)

These kinds are data (no `main`), but they run a command, so they need trust like a code mod. Reins hashes the whole mod folder, shows the command lines and variable names (never values), and runs nothing until you trust that hash. A changed file asks again. The folder is copied to `<home>/mod-cache/<hash>`; `{dir}` in a hook command is that copy. Reins ships none of them.

An `mcp-server` mod names one `command`, run in the project folder with the user's environment (no keys) plus `env` (plain values only; one that looks like a key is refused). `keys` is a list of `{ "env": "NAME" }`: each value is kept in the key store as `<id>:<NAME>` and put in that variable for the server. `timeout` (seconds, for the start and for each call), `tools` (the only tools to offer) and `triggers` are optional; with no `timeout`, a start that does not answer in 60 seconds fails with words, a call has no timer, and with no `tools` every tool is offered.

A server can also be at an address: give `url` instead of `command` (both together are refused). Reins talks to it over HTTP and runs no process.

- `url` must be `https`. `http` is allowed only for `localhost`, `127.0.0.1` and `[::1]`. No user name or password in it, no `#` part.
- `transport` is `http` (Streamable HTTP) or `sse` (the older event stream). With none, Reins tries `http` and falls back to `sse` once if the server answers 400, 404 or 405.
- `headers` is a map of header names to values, at most 20, one line each. A value that looks like a key is refused. To send a key, write `${VAR}` (for example `"Authorization": "Bearer ${EXA_TOKEN}"`) and list `VAR` in `keys`. The value comes from the key store when the server starts and is never saved in the server's entry, the cache or the logs. A `${VAR}` that `keys` does not list is refused.
- The trust prompt shows three lines for an address server: `Talks to` (the address), `Sends headers` (names only) and `Keys sent to it` (names only). Nothing runs until you trust that hash.
- Reins does not follow redirects. A 401 or 403 stops the server with words (OAuth sign-in is not done). A server that ends its session (404) is started again at the next tool list.
- Browse and Add read `url`, `type` and `headers` from other tools' MCP files. A header with a key in it is moved to the key store and becomes `${VAR}`.

```json
{ "reins": 1, "id": "exa", "kind": "mcp-server", "version": "1.0.0", "label": "Exa", "order": 10,
  "url": "https://mcp.exa.ai/mcp", "transport": "http",
  "headers": { "x-api-key": "${EXA_API_KEY}" }, "keys": [{ "env": "EXA_API_KEY" }] }
```

```json
{ "reins": 1, "id": "github", "kind": "mcp-server", "version": "1.0.0", "label": "GitHub", "order": 10,
  "command": "npx -y @modelcontextprotocol/server-github",
  "env": { "GITHUB_HOST": "github.com" }, "keys": [{ "env": "GITHUB_PERSONAL_ACCESS_TOKEN" }] }
```

A `hook` mod lists `hooks`, each with an `event` (`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Stop`, `SessionStart`: Claude Code's names), an optional `matcher` (a regular expression on the whole tool name; `*`, empty or none means every tool), a `command`, and an optional `timeout` in seconds.

```json
{ "reins": 1, "id": "no-rm", "kind": "hook", "version": "1.0.0", "label": "No rm -rf", "order": 10,
  "hooks": [{ "event": "PreToolUse", "matcher": "Bash|PowerShell", "command": "node {dir}/check.js" }] }
```

An `mcp-server` mod with `paths` is a finder: it says which files of other tools list MCP servers (`mcp-claude-code`: `~/.claude.json`). It is data and runs nothing. They are offered on Browse and Add copies one into `<home>/mods`. The path rules are those of a skills mod with `paths`.

### Finding MCP tools: wait, cache, bare names

- **A find waits for a server that is starting.** When the words of a `reins_find` name a server (its id or label) that is still starting, the find waits for that server, at most 15 seconds, then searches. A Stop ends the wait. Servers the words do not name are not waited for.
- **Tool lists are cached on disk.** Each server's tool list is saved in `<home>/mcp-cache/<server id>.json` after it starts, so its tools can be found at second 0 of the next run. The tool text is saved redacted, and no key value is saved: the file is tied to a hash of the command and the key names. A load or a call still waits for the real server. The file is ignored when the command, its variables or the key names change. It is deleted when the server fails to start, and when the server is removed.
- **A server with a cached list sleeps.** It has no process until a chat loads or calls one of its tools; that load or call starts it, in that chat's folder, and waits for it. It then runs until the last chat in the folder closes. A server with no list on disk (its first run) and a `url` server start when a chat opens. A tool the server gained since its last run is found after its next start.
- **A found tool can be called by its own name.** After a find shows `mcp__ledger__balance`, the agent may call it by that name without a `reins_load` first. The call runs as if it were loaded: the same approval card, the same hooks and the same deny rules as `reins_call`, and it waits for a starting server. With `--yes` a call to a starting or cached-only server's tool is still denied. A name that is not a found tool (a playbook id, a made-up name) is refused as an unknown tool.
- **The "Installed here" line names the MCP servers** by label, so a search has names to go on. It is taken when the chat opens and does not change in the chat.

### Big tool output goes to a file

A tool result over 20,000 characters (not Read, which pages itself, and not a loaded skill or playbook, which comes whole up to 120,000, less for a model with a small window; a support file of a skill is a result like any other) is saved in `<home>/conversations/<chat id>.out/<call id>.txt`, redacted. The agent gets the first 8,000 and the last 4,000 characters and the path. It reads the rest with Read (offset and limit), Glob or Grep: those three may open files in that chat's `.out` folder, and nothing else under the home. Folders older than 14 days are deleted when the server starts. The chat's own file is never deleted.

### Pinned items

Settings > Safety > More has a box, "Always loaded in a new chat", one id per line (`<kind>:<name>`, like `mcp:mcp__ledger__balance` or `skill:invoice-tidy`; at most 20). The setting is `loader.pinned`. It is read when a chat opens and never again in that chat, so the tool list and the start text keep the same bytes and the prompt cache holds. A pinned tool joins the tool list and is called by its name (it still asks, and waits for a starting server). A pinned skill, playbook or block puts its text in the start text. A pin Reins cannot resolve is left out with a note that says to use `reins_find`. A pinned tool taken from the disk cache stays as it was until the chat is reopened.

## Tool mods

A `tool` mod adds agent tools. It is a code mod: `provides.tools` lists the names (the usual name rules), and `activate(api)` calls `api.registerTool(def)` once for each. A tool or scheduler manifest needs a numeric `order`, like a block. A name may not be a loop tool, a built-in agent tool or start with `mcp__`. A user mod with the same id as a bundled one replaces it, but only for the tools the bundled one brought.

```json
{ "reins": 1, "id": "toy-tool", "kind": "tool", "version": "1.0.0", "label": "Toy tool",
  "main": "index.js", "order": 100, "provides": { "tools": ["echo_site"] } }
```

```js
export default function activate(api) {
  api.registerTool({
    spec: { name: 'echo_site', description: 'Echo the site back.',
      schema: { type: 'object', properties: { site: { type: 'string' } }, additionalProperties: false } },
    askKey: (input) => input.site,
    run: async (input, ctx) => `site:${input.site}`,
  });
}
```

- `run` gives text, or `{ text, media }` (put the file with `ctx.putMedia`). A throw becomes "Not done: <tool> failed (<words>)." and costs only that call. `ctx.signal` ends when the user presses Stop.
- A registered tool runs even while a playbook runs in the chat.
- Approval: `spec.readOnly` never asks. `quiet(input)` true skips the card for that call (a list, say). With `askKey(input)`, one yes is kept for that key for the rest of the chat: `web_fetch` uses the site, so it asks once per site. Auto-approve (Settings > Safety) and a chat's `--yes` skip the card, as for every agent tool.
- A registered tool is not in the tool list at open. The agent finds it with `reins_find` and loads it, and `triggers` (the def's, or the manifest's `"triggers": { "<tool>": ["word"] }`) let Reins suggest it from the words of a message. Only the user's pins put a tool in every request (see Pinned items), and each pinned tool costs its description and schema in every request, read from the prompt cache after the first. `web_search` and `web_fetch` together are about 200 tokens.
- `fetch` is a bundled `tool` mod. It brings `web_search` and `web_fetch`, and they load on first use (`reins_find` finds them). `loader.pinned` is empty by default; a list saved by W32 to W48 loses the two once, and a web pin you add later is honoured.
- `browser`, `computer` and `reins_background` are bundled `tool` mods too. They are loadable, not pinned. See the main README.
- `askKey(input, chat?)` gets the chat (`{ sessionId }`) as a second argument. A tool that keys on the host of the page a chat is on (the browser does) gives no key when there is no chat, so the card asks each time and never answers for a wrong site.
- `show: true` (optional, on the def): the chat shows this tool's media right after the tool bead, with Save and Attach, not inside its closed body. `make_image` and `speak` set it, and every MCP answer's media is shown too. A browser or computer screenshot stays inside.
- `preview` (optional, `async (input, ctx) => { text?, media? }`) builds what the approval card shows before the call runs: the computer tool shows a screenshot with the click ringed. It runs when a card is about to open. A throw, or no answer in 5 seconds, gives a card with no preview.

### Routes (`provides.routes`)

A tool mod may also answer the app. `provides.routes` lists names, and `activate(api)` calls `api.registerRoute(name, factory)` once for each. `GET /api/<name>/...` (and POST, PUT, DELETE) then goes to the mod. A mod may list routes and no tools.

```js
export default function activate(api) {
  api.registerRoute('toy', (host) => (r) => ({ status: 200, body: { sub: r.sub } }));
}
```

- `factory(host)` is called once, on the first request. It gives `async (r) => { status, body }`. `r` is `{ method, sub, query, body }`: `sub` is what follows `/api/<name>/` ('' for none), `query` is a `URLSearchParams`, `body` is the parsed JSON of a POST or PUT (`{}` otherwise).
- `host` is `{ dir, chat(id), findText(q, limit), redact(s), has(s), shellTool() }`: the Reins home, a chat's folder and title by id, the chat lines that hold `q` (newest first, redacted), the key tests, and the name of the shell tool a new chat gets (`PowerShell` or `Bash`).
- Core wins. A mod route is tried only where Reins has no path of its own, so it can never cover one. A name Reins uses (`state`, `sessions`, `cron`, ...) is refused when the mod loads. A name must be small letters, digits and dashes, starting with a letter, as the address needs.
- A name belongs to one mod: a second mod that lists it is refused, naming the first.
- A route gets nothing the token does not already guard. The Host, Origin and token checks run before it, as for every `/api` path. The reply goes through the key hider. A throw answers 500 "Internal error. The reason is in server.log in the Reins home folder." with no words from the error.
- A step, scheduler or channel mod cannot list routes.

### Hooks in code (`provides.hooks`)

A tool mod may check tool calls with its own code. `provides.hooks` lists the events (`PreToolUse`, `SessionStart` and `UserPromptSubmit` only) and `activate(api)` calls `api.registerHook({ event, check })` for each. A mod may list hooks and no tools. The trust prompt says `It checks tool calls before they run.`

```js
export default function activate(api) {
  api.registerHook({ event: 'PreToolUse', check: (host) => (o) => (o.tool === 'Write' ? { block: 'Not here.' } : undefined) });
}
```

- `check(host)` is called once and gives `(o) => verdict`. `host` is the same as for a route. `o` is `{ event, sessionId, cwd, tool, input, ... }` with the input as the model wrote it. The verdict is `{ block, ask, context }` or nothing. `block` stops the call and its words are the result the model sees. `ask` (PreToolUse) needs a person's yes; a block beats it. `context` adds words at the start of a chat (SessionStart) or before a message (UserPromptSubmit; `o.sessionId` says which chat, and a check should add words only when they changed).
- Fail closed. A check that throws or rejects blocks the call with `The rule check failed: <words>`. On SessionStart it is a note. Every text goes through the key hider. A Stop ends a check that is still waiting.
- These hooks run first, in mod `order`, in the same list as command hooks (which run after them). A block in one ends the list.
- `Stop` and `PostToolUse` cannot be hooked from code: a mod that lists or registers one is refused. Only a tool mod can register a hook.
- `reins run` now runs PreToolUse hooks too (it ran none before), command hooks included. In `reins run` a verdict of `ask` is asked on the terminal.

### What a tool run gets (`ToolRunCtx`)

Besides `signal`, `putMedia`, `setting` and `has` the ctx now has:

- `outDir`: a folder for this chat's files (long pages, background logs). Write there, not in the project.
- `ask({ prompt, model?, native? })`: one question to a cheap model for the tool, on a quiet one-off engine of the chat's provider (read only, no question rows). It answers `{ text, costUsd?, model, raw? }`. It uses the caller's model, else `nativeSearch.model` for a native search, else the setting `fetch.askModel`, else the provider's `small`, else the chat's own. Its cost counts in the chat and the parallel run. It throws the usual words when the chat's dollar cap is spent. `native: 'search'` adds the provider's own search tool and gives `raw`, the result blocks, back.
- `background`: where a shell or helper item is started (`start`, `list`, `stop`, `note`). Only the main agent of a chat has it. The shell tool uses it to move a long command to the background.
- `hold(name, words, stop)`: take a machine-wide thing for this chat (`computer` is one), shown by the chip and the tray. It answers a function that releases it. A second chat that asks gets `Another chat (<title>) is using the <name> now.` `stop` is called by the tray's Stop and by `POST /api/holds/<name>/stop`. The hold is released when the chat closes.
- `stopChat()`: stop this chat's turn, as the Stop button does.
- `lastUserSeq()`: the sequence number of the last message a person wrote (not a wake). A tool that locked itself (the computer after Esc) stays locked until this number grows.
- `onClose(fn)`: run `fn` once when the chat closes or the server shuts down. The browser closes the chat's tabs this way.
- `ask({ prompt, model?, native?, media? })` also takes `native: 'image'` and `media` (images the question carries, for an edit). `native: 'image'` forces the provider's own image tool (`nativeImage` in its mod: `{ tool, model?, usdPerCall? }`) and gives the image back in `raw`. `usdPerCall` is counted by the wire, so do not `charge` it again.
- `charge(usd)`: add a paid call's cost to the chat's spend; `undefined` means the cost is not known. `capCheck()`: throws the words of a spent dollar cap, so call it before a paid call. Used by the `media` rows. When the user starts a tool from the app (Read aloud, voice input) there is no turn, so the cost is logged as a `media_spent` row, which the chat total and "spent today" count.
- `mediaPath(sha)`: the file of a media id in the store (an attachment), or `undefined`. A command can read it.
- `env()`: the environment without keys, as a shell gets, for a process the tool starts. Start long processes with `spawnHeld` so they end when Reins is killed.

### Rules (the bundled `rules` mod)

The owner's rules live in `rules.json` in the Reins home and are edited on Settings > Rules (`/api/rules`). A rule has words, On or Off, Block or Ask, an optional folder, and an optional check (a tool name, a command pattern, a path pattern). The words of every rule that is on go into the prompt at the start of a chat, and again with the next message when `rules.json` has changed since this chat last got them (never on every message). A rule with a check is tested before each tool runs, in a chat, a subagent and `reins run`: Block stops the call and the model reads `Blocked by rule: <words>`; Ask needs a person's yes, even with auto-approve on.

- A file that cannot be read blocks every tool call until it is fixed by hand (the words name the file). A save from the page can no longer write such a file.
- A rule check has a time limit per pattern and a larger one for the call. A pattern that would take too long is refused when the rule is saved. If a check still runs out of time, the call is blocked with "a rule check took too long".
- A command that runs `reins mods ...` or names `/api/rules` or `/api/mods` always asks a person. This is fixed: it is not in the file and cannot be turned off. It is a plain word match, so it is a guard rail, not a lock.
- The mod is required: it cannot be removed or turned off. That is what keeps the agent from removing it.
- Playbook command steps and conditions are not tool calls, so no rule checks them. `reins run` gets no rule words in its prompt.
- A path rule does not read paths inside a shell command, and does not see files under a folder that Glob or Grep is given.

### The disaster guard (the bundled `disaster-guard` mod)

A `PreToolUse` check that answers `block`, never `ask`, for the agent's shell tool in every chat, helper, parallel task, Discord chat and `reins run`, in the background too. Its list is short on purpose (`guard.ts`): a recursive delete of a drive root, the Windows folder, a user folder or the folder of all users; of a `.git` folder outside the temp folder; a force push to `main` or `master` (when no branch is named, only if that branch is checked out); formatting or wiping a disk.

- It splits a command into words as PowerShell, cmd.exe or a POSIX shell does, and follows chains, subshells, `cd`, `bash -c`, `cmd /c`, `powershell -Command`, `eval` and wrappers such as `sudo`. Quoted text, comments, heredoc bodies and search patterns are not commands.
- It is a seat belt, not a security wall. What it cannot read or work out (an unknown variable, a script file, `find -delete`, a pipe into `Remove-Item`, a program that deletes, a remote machine) runs. Do not lean on it to hold an agent you do not trust.
- The commands of playbook steps, conditions, hooks and script jobs are not tool calls, so it does not see them.
- It is on by default and turns off like any mod. It has no settings: use a rule for a list of your own.

### Opt-in mods and the Reins home

| Name | Rule |
|---|---|
| `optIn` | Manifest field, `true` or left out. Bundled mods only, never with `required`. The mod is off until Add (Settings > Mods, or `reins mods add <id>`), which writes `+<id>` to `disabled-mods.json`; Remove takes it out. While on, it may cover a bundled mod's tool that its own `provides.tools` lists. Remove it, or let it fail to load, and that tool is back. |
| `api.home` | The Reins folder (`~/.reins`), given to `activate(api)` for what a mod keeps between starts, such as a download. |

## Search mods

A `search` mod is data only: one backend for `web_search`. The agent never picks the address, so it is not under the private-address rule below.

```json
{ "reins": 1, "id": "search-brave", "kind": "search", "version": "1.0.0", "label": "Brave", "order": 10,
  "url": "https://api.search.brave.com/res/v1/web/search?q={query}&count={count}",
  "headers": { "X-Subscription-Token": "{key}" }, "keys": [{ "env": "BRAVE_API_KEY" }],
  "format": "json", "results": { "list": "web.results", "title": "title", "url": "url", "text": "description" } }
```

- `url` is `https`, or `http` to `localhost` or `127.0.0.1` (your own SearXNG). Only `{query}` and `{count}` are filled in it. `method` is `GET` (default) or `POST`; `body` goes with `POST`. `{key}` goes in a header or body only, and needs `keys`: the value is the key store's `<id>:<NAME>`, else the variable `NAME`. A header or body that looks like a key is refused.
- `format` is `json` (then `results` gives the dotted paths), `ddg-html` or `rss`, `native` or `mcp`.
- `native` has no `url`. It needs `provider` (a provider id, such as `claude-sub`): the row is ready only in a chat on that provider, and the search is one call of that model with its own search tool (`nativeSearch`). Reins keeps only the results whose address is in the real result blocks of the reply. It uses plan quota (or the price in `usdPerCall`) and takes 5 to 15 seconds. A `400` that refuses the tool backs the row off for 10 minutes.
- `mcp` calls a tool of a remote MCP server with no key: `url`, `tool`, `args` (a `{query}` hole, and `{count}` allowed) and `inner` (`exa-text` for the Exa `Title:/URL:/Highlights:` text, or `json` with `results` as above). The server may answer in JSON or as an event stream.
- `extract` (optional, on any search row) says how the same service reads one page: `{ "tool": ..., "args": ... }` for an MCP row or `{ "url": "...{url}...", "text": "dot.path" }` for a plain one, with `{url}` the only hole, and `inner` as above. `web_fetch` tries these rows, in rank order, when a page answers 401, 403, 429 or 5xx, times out, or is still short after the browser. The address has passed the private-address check first. The text is shown as `Read with: <row label>` and goes through the reader like any other page. A page address goes to that third party, so a mod author should say so in `description`.
- Order of use: the ready rows by `order` alone, a key or not. The setting `fetch.searchOrder` (a list of ids) goes first, then `fetch.search` (one id). A row that fails, is limited or gives nothing passes the query to the next. After a bot check, a rate-limit answer or a native `400` the row is skipped for 10 minutes.
- Bundled, in order: `search-native-claude` (10), `search-native-chatgpt` (11), `search-brave` (20), `search-tavily` (21), `search-exa` (22), `search-firecrawl` (23), `search-perplexity` (24), `search-parallel` (25), `search-searxng` (26, needs your own instance), the keyless MCP rows `search-exa-free` (40), `search-parallel-free` (41) and `search-keenable` (42), then `search-ddg` (80) and `search-bing` (90). A row with a key needs the key to be ready. Save a key with `PUT /api/mods/<id>/key` and `{ "key": "...", "env": "BRAVE_API_KEY" }`.
- A query that holds a saved key is refused before it is sent.

### What `web_fetch` will not open

- Only `http` and `https`. The address is read with WHATWG `URL` first, so `http://2130706433/` is `127.0.0.1`.
- Loopback, private, link-local, shared (CGNAT), multicast and unspecified addresses, IPv6 unique-local and link-local, and the IPv4-mapped forms of all of them are refused. A name is resolved in the request itself, so the address checked is the address used. Every redirect (at most 5) is checked again. The browser fallback is told the address to use for the page's host.
- To allow a dev server, add `host` or `host:port` to `fetch.allowHosts`. `fetch.allowPrivate` allows all of them.
- An address that holds a saved key, plain or percent-encoded, is refused before any request. Query values named like `key`, `token`, `secret`, `password`, `sig`, `auth` or `code` are shown as `***`.
- Not checked: what the scripts of a page opened in the browser fallback load from other hosts.

## Media mods

A `media` mod is data only: one way to make an image, speak text or turn sound into text, like a `search` row. The `media` tool mod (`make_image`, `speak`, `transcribe`) tries the ready rows of its job in order. A row that fails passes the job to the next, and the answer names what failed first and which row answered.

```json
{ "reins": 1, "id": "image-openai", "kind": "media", "version": "1.0.0", "label": "OpenAI images", "order": 20,
  "does": "image", "format": "http", "description": "Your prompt goes to OpenAI. About $0.04 an image.",
  "url": "https://api.openai.com/v1/images/generations", "headers": { "Authorization": "Bearer {key}" }, "keys": [{ "env": "OPENAI_API_KEY" }],
  "body": "{\"model\":\"{model}\",\"prompt\":\"{prompt}\",\"size\":\"{size}\",\"n\":1}",
  "answer": { "type": "json", "path": "data.0.b64_json", "as": "b64" },
  "defaults": { "model": "gpt-image-1", "size.square": "1024x1024" }, "price": { "call": 0.04 } }
```

- `does` is `image`, `speech` or `transcribe`. `format` is `native`, `http` or `command`. `label` and `description` are one line each; say what leaves the machine and to whom.
- `native` (images only) needs `provider`. That provider's mod has `nativeImage: { tool, model?, usdPerCall? }`, checked like `nativeSearch`. The call goes to the provider's own image tool, on the plan quota. The row is ready when that provider is installed and on, in any chat, so a Claude chat can make images on the ChatGPT plan. The wire counts `usdPerCall`, so a native row is never charged twice.
- `http` has `url` (`https`, or `http` to localhost), `method` (`POST` default), `headers`, `keys`, and one of `body` (JSON text with holes) or `form` (multipart fields). `answer` is `{ "type": "bytes" }` (the body is the file) or `{ "type": "json", "path", "as" }` with `as` one of `b64`, `dataUrl`, `text`. A path is dot steps, and a `*` step takes the first list item that has the rest (`candidates.0.content.parts.*.inlineData.data`). There is no link answer: Reins never downloads a link a provider sends back. An answer that hits the 100 MB read cap fails the row. An image row may have `edit: { body, imageItem }`: `body` holds `{images}`, which is `imageItem` (with `{mime}`, `{b64}`, `{dataUrl}`) once for each input image, joined with commas. A row with no `edit` is skipped when the agent gives `images`.
- `command` has `program` (a name, no folder), `args` (a list of 1 to 40 strings), `output` (`file`, where `args` holds `{out}`, or `stdout`) and `ext`. There is no shell: a hole fills inside one item and never splits it, so text cannot become a command. On Windows only `.exe` and `.com` run. The row is ready when the program is on the PATH. A transcribe row may have `srt`, the args to use when timings are asked.
- Holes. Image: `{prompt}`, `{size}`, `{model}`, `{images}`. Speech: `{text}`, `{textFile}`, `{voice}`, `{speed}`, `{percent}` (`+25%`), `{model}`, `{out}`. Transcribe: `{file}`, `{input}` (a path), `{lang}`, `{model}`, `{out}`. `{key}` goes in `headers`, `body` and `form` only. Any other hole, a value that looks like a key and a hidden character are refused. Write `--rate={percent}` as one item: a separate `-10%` would be read as an option.
- `defaults` is a flat map of `model`, `voice`, `voice.<lang>` (`voice.vi`) and `size.square`, `size.landscape`, `size.portrait`. The setting `media.rows` (`{ "<row id>": { "voice.vi": "..." } }`) overrides it for one row.
- `price` (optional) is `{ call, perKChars, perMinute }` in USD. A paid row is charged to the chat, and the chat's dollar cap is checked before it runs. A row with no `price` shows "cost not known". Minutes are estimated from the file size at 128 kbps.
- Order of use: the ready rows by `order`, with the ids of the setting `media.order` first. `media.speed` (1, 0.25 to 4) is the speech speed.
- Keys are as in `search`: the key store's `<id>:<NAME>` (`PUT /api/mods/<id>/key`), else the variable `NAME`. The runner never reads `ctx.env()`. A prompt or text that holds a saved key is refused before it is sent.
- Trust: an `http` or `native` row needs no trust prompt. A `command` row runs a program, so it needs trust like code, in the import preview too. Bundled rows are trusted.
- Bundled, in order: `image-native-chatgpt` (10), `image-openai` (20), `image-gemini` (21); `speech-edge` (10, `edge-tts`, free, no key), `speech-edge-uv` (11, the same through `uvx`, which fetches `edge-tts` once), `speech-openai` (20), `speech-fish` (21); `transcribe-faster-whisper` (10, local, the first use downloads the model), `transcribe-openai` (20). Edge sends the text to Microsoft's service.
- Each call's work files go in a temp folder of its own, removed after the call. A transcript over 20,000 characters goes to the call's `outDir`.
- `make_image` and `speak` take `path`, a file in the project to save to. It must be inside the project (the real path of its folder is checked), and it may not replace a file that is not an image (`make_image`) or a sound (`speak`).

## Vibe mods

A skills mod with `phrases` is data only: the words on the working line while Reins is busy ("Reading", "Waiting on a command"). Several packs can be installed; `vibe.pack` (a setting) names the one to use. With none named, an enabled user pack wins over the bundled `vibe-default`.

```json
{ "reins": 1, "id": "vibe-calm", "kind": "skills", "version": "1.0.0", "label": "Calm", "pack": "calm", "order": 100,
  "everyMs": 4000, "phrases": { "thinking": ["Thinking", "Mulling it over"], "reading": ["Reading"] } }
```

- `phrases` maps a state to 1 to 30 lines of at most 80 characters. The states are `thinking`, `reading`, `editing`, `running`, `searching`, `fetching`, `browsing`, `computer`, `helpers`, `background`, `scheduled` and `waiting` (the keys of `vibe-default`).
- `everyMs` is how often the line changes, 1,000 to 60,000. No change happens when the system asks for reduced motion.
- A pack with a hidden character in a line is left out and named in the mod's problems. The app shows the live detail (file name, command, host, elapsed) next to the phrase; a pack cannot change that part.

## Goal mods

A `goal` mod is data only: the words of `/goal` (see "Goals" in the main README). After each turn of a chat that has a goal, a cheap model is asked whether the goal is `done`, `blocked` or `continue`. Several packs can be installed; the first enabled user pack wins over the bundled `goal-default`, so to change the words you install a pack of your own with the same three keys.

```json
{ "reins": 1, "id": "goal-strict", "kind": "goal", "version": "1.0.0", "label": "Strict judge", "pack": "strict", "order": 50,
  "judge": "You are a strict judge. ... Reply with {\"verdict\": \"done\" | \"continue\" | \"blocked\", \"missing\": \"<one sentence>\"}",
  "user": "Goal:\n{goal}\n\nLast reply:\n{reply}\n\nTool calls:\n{calls}",
  "continue": "[Reins goal check] Goal: {goal}\nNot done: \"{missing}\"\nTake the next step." }
```

- `judge` is the system text, `user` is the question and `continue` is the message that sends the next turn. Each is 1 to 4,000 characters, with no hidden characters.
- The holes are `{goal}`, `{reply}` (the agent's last reply, its last 4,000 characters), `{calls}` (the tool calls since the last check, each with `ok` or `failed`, and the end of a failed call's output), `{facts}` (the chat's own notes since the last check: keep guard, refusals; added after the `user` text when it has no hole) and `{missing}` (the judge's last words). Any other `{word}` is refused.
- The judge must answer one JSON object with a `verdict` and a `missing`. An answer Reins cannot read counts as `continue` twice in a row; the third time the goal pauses.

## Roles mods

A `roles` mod is data only. It names kinds of work (a role holds no model): the models are set by you, in Settings > Roles or with `reins roles set <role> <provider:model> [effort]`. With no model set for a role, everything uses the chat's model as before. A `model` key in a roles mod or in a role is refused.

```json
{ "reins": 1, "id": "roles-mine", "kind": "roles", "version": "1.0.0", "label": "My roles", "pack": "mine", "order": 50,
  "roles": [ { "id": "docs", "label": "Docs", "for": "Writing and fixing documentation.", "default": ["helpers"] } ] }
```

- `roles` is 1 to 30 entries of `id` (a to z, 0 to 9, dash, up to 30), `label`, `for` (the plain words the agent reads) and `default`. A later mod with the same `id` replaces that role.
- `default` lists the uses this role is the default for: `chat`, `jobs`, `helpers`, `parallel`, `planner`, `goal`, `ask` and `bgreview`. A use with no mapped role keeps the chat's model.
- Roles are set by hand only. A model you pinned (a `model` on a task, a step or a job, or the model you chose for a chat) is never overridden by a role.
- The bundled `roles-default` has `orchestrator`, `plan`, `review`, `build`, `easy` and `judge`.

### `role:` on a step, and `defaultRole`

A `subagent` step in a playbook takes `role: <id>`. It opens on the model of that role. If the step also has `model:`, the model wins and the check says so. `why:` is one line that the draft card and the run row show next to the role. With the role unmapped, the step uses the chat's model.

```
## subagent review
role: review
why: a second pair of eyes before the merge
> Review the change and list what is wrong.
```

A block manifest may set `defaultRole` (a role id): the role its steps use when a step names none. Reins ships none; it must be set by hand and a step's own `role:` or `model:` is stronger.

## What Reins learns

When you correct the agent, Reins can save what you want done differently. It tells you in the chat, with Undo.

- It reads only your messages after a reply, each with the last 200 characters of that reply. Never tool results, files or web pages.
- It looks when you stop a turn and then say something, when you write a rule ("from now on", "always", "never"), after 10 messages, or after 5 quiet minutes.
- A lesson is a rule in About you or This project, a fix to one of your own skills, or a new skill or playbook when you ask for the same thing twice.
- The model is the `bgreview` role, else the provider's `small`, else its cheapest catalog model, else the chat's model if it is free, else no pass.
- `/learned` lists the changes and `/learned <code>` undoes one. The Memory page has the same list and the off switch; the daily limits are in Settings > Limits. The log is `<home>/learned.jsonl`.
- Every user on the Discord allow list is read as the owner.
- A `bgreview` role mapped to a strong model is used for learning too.

## Scheduler and delivery mods

A `scheduler` mod is a code mod. One is in force: an enabled user mod first, then the bundled `scheduler`. `activate(api)` calls `api.registerScheduler(factory)`; the factory gets a host and returns `{ tools, start(), stop(), api }`. Its `tools` join the tool registry like a tool mod's (`provides.tools` lists them, and it needs a numeric `order` too). The server routes `/api/cron` to `api`.

```js
export default function activate(api) {
  api.registerScheduler((host) => ({
    start() { host.every(30000, () => { /* look for due jobs */ }); },
    stop() {},
    api: { id: 'toy' },
  }));
}
```

The host has `startChat(job)` (a new chat, answers `{ sessionId }` or `{ error }`), `chatState(id)` (running, idle or waiting, the open question, the last answer text, the cost), `stop(id)`, `note(id, text)`, `dir` (the home), `now()`, `every(ms, fn)`, `setting(key)`, and `mods` and `redact`. A run is a normal chat, so it follows the one auto-approve setting, unless the job carries its own `autoApprove` (true or false). That rule holds in that chat only, never changes the setting, and ends when a person acts in the chat or the run ends. The host may also have `release(id)`, called when a run ends, and `runScript({ file, cwd, ms, signal })`, which runs a job's script and answers `{ ok, text, why }`. The bundled `scheduler` is the one that comes with Reins: see "Schedule a job" in the main README.

A `delivery` mod says where the end of a scheduled run goes. A job lists `deliver` entries: `"<id>"` or `"<id>:<target>"`. The id is the text before the first colon, and the target is passed on as written, so one delivery can serve many channels. Two forms:

```json
{ "reins": 1, "id": "delivery-file", "kind": "delivery", "version": "1.0.0", "label": "To a file", "order": 110,
  "via": "file", "path": "{home}/cron/output/{job}/{time}.md" }
```

`via` is `app` (a note in the run's chat, which the app's notifications pick up) or `file` (only `{home}`, `{job}` and `{time}` are filled, no `..`, and the result must stay under `<home>/cron/output`). With code and no `via`, the mod calls `api.registerDelivery(fn)`; its id is the `via` name:

```js
export default function activate(api) {
  api.registerDelivery(async (job, run, target, signal) => { /* send run.text to target */ });
}
```

- `job` is `{ id, name, schedule, cwd }`. `run` is `{ status, text, costUsd, sessionId, at, endedAt, why, count }`; `text` is the last answer, redacted.
- Delivery is at most once. Before each send the entry is written to the run's `delivered` list, so a restart never sends it again. Each send is cut at 30 seconds. A delivery that throws or hangs costs only itself and is named in the run's `why`; the next entry still runs.
- Sends happen when a run ends (`done`, `failed`, `stopped`, `needs-you`) and on a `skipped` or `missed` row. A `skipped`, `missed` or `failed` row is sent once per streak.
- A channel mod can take results too: it calls `api.registerDelivery(fn)` next to `api.registerChannel`. The bundled `discord` mod does, as `discord:<channel or thread id>`.
- `run.text` of a script job is what the script printed. A script that went well and printed nothing is not delivered, and it has no `sessionId`.
- Bundled: `delivery-app` and `delivery-file`. The default list is the setting `cron.deliver`.

## Channel mods: Discord

The bundled `discord` channel mod links a Discord text channel to a Reins project folder. A bound thread and its Reins chat share the same conversation. Reins connects once you have set up both the config and the bot token.

### Set up the bot

1. Create a new bot application for Reins in the Discord Developer Portal and enable the **Message Content Intent** (`MESSAGE_CONTENT`). Never use Hermes' bot or run the same token in two programs.
2. Invite the bot to your server with the `bot` and `applications.commands` scopes and the **Administrator** permission (tick everything; the bot needs nothing special). The smallest set that works is View Channel, Send Messages, Send Messages in Threads, Create Public Threads, Attach Files, Read Message History and Add Reactions.
3. Make a text channel. It can be public or private. To limit who can read the chats, deny **View Channel** to `@everyone` in that channel's permissions, then allow it for the bot's role and the roles or members who should see them. Threads inherit the channel's visibility. Anyone who can view the channel can read its public threads, including server admins. The Reins user list below controls who can send messages to Reins, run commands, and answer cards.
4. Write `<Reins home>/discord/config.json`:

   ```json
   { "bot": "<bot user id>", "guild": "<server id>", "users": ["<your user id>"] }
   ```

   Use Discord IDs with 17 to 20 digits. List 1 to 20 users. If setup fails, the Discord row on the Mods page says why (also in `<Reins home>/discord/status.json`).
5. Save the token through stdin to keep it out of the command line and shell history. In PowerShell:

   ```powershell
   [Net.NetworkCredential]::new('', (Read-Host 'Bot token' -AsSecureString)).Password | reins key discord DISCORD_BOT_TOKEN
   ```

   Then restart Reins.
6. Once the commands appear, go to **Server Settings > Integrations** and grant access to the allowed users who aren't admins. Discord hides the commands from non-admins by default (`default_member_permissions: "0"`).

### Link a folder and start chatting

- In the channel, run `/project` and pick a folder that already has a Reins chat. The reply says who can see the channel: everyone in the server, or for a private channel the roles, member count when applicable, and server admins. Running `/project` again changes the folder for new bindings. Existing threads keep their chats.
- To start from Discord, @mention the bot in a message in the linked channel. Reins starts a thread from that message, removes its own mention, and sends the text to a new chat. Reins ignores channel messages that omit the mention. Inside a thread under the linked channel, an allowed user's first message starts a chat if the thread is unbound. You can talk there without mentioning the bot.
- Use `/new` in the linked channel or one of its threads to create a thread named **New chat**. Its first message starts the chat. Use `/resume` to pick an existing, unbound chat from the linked folder. In the parent channel, it creates a thread. In an unbound thread, it uses that thread.
- A new app chat or scheduled run in a linked folder gets a thread when it first receives a user message or starts working while the bridge is connected. A new binding shares recent text history, up to 10 Discord messages. Use `/resume` for older app chats.
- Rename a bound thread in Discord to rename the Reins chat. Anyone who can rename that thread in Discord can do this. Reins never renames a Discord thread.

### Commands, replies, and approvals

- On Discord desktop, send the command as a regular message, such as `/model` or `/help`. When a command needs you to choose from a list, Reins posts a picker card in the channel or thread. On the phone, the `/` list shows the registered commands.
- The server's command list includes enabled Reins registry commands such as `/model`, `/effort`, `/goal`, `/run`, and `/stop`. Use chat commands in a bound thread. Playbooks, templates, and skills from linked folders can each get a command, up to Discord's limit of 100 commands total. Use `/use` in a bound thread to pick an item from that chat's folder and supply text if needed, including for items that have no separate Discord command.
- `/approval` with `ask` or `auto` changes the same global auto-approve switch as the app. It applies to every Reins chat. Pending tool approvals and supported questions show buttons in the thread. Answering in Discord or Reins updates the same question and removes the Discord buttons. Answer spending limit cards and bound approvals in Reins. Use the app for **Request changes**.
- Ordinary Discord messages enter the chat as `[name] text`, using the server nickname when available. A message sent while Reins is working is queued as a steer. App messages and steers appear in Discord as `App:` and `App (steer):`. Replies update as model rounds finish. The thread also shows tool summaries, notes, goals, failure messages, and background wakes. Thinking and raw tool results stay in Reins, apart from files marked for display. Reins redacts outgoing text and suppresses mentions in its posts.
- The thread gets one short line with the model and reasoning level when the chat first appears there and whenever either changes. Long replies use up to 10 messages of 1,900 characters each. If more remains, the thread says **The rest is in the Reins app.**
- A forwarded message brings its text, embeds and files. A reply brings the text it answers, unless that is the last message in the thread. Both reach the chat as a marked quote that is not the sender's own words, and a mention or a `/command` inside one does nothing. In a project channel a forward still starts no chat, because it holds no mention.
- Discord messages can bring up to 10 attachments into Reins, at most 25 MiB each. Reins sends app attachments and files marked for display by tools to Discord, one file per upload, up to 20 MiB per file. Larger outbound files stay in the app.

### Reconnect, migrate, or disconnect

- On a fresh connection, Reins fetches up to 50 missed messages from each bound thread. It runs typed commands and sends ordinary messages to the chat as one batch with up to 10 files. If Reins cannot fetch the messages, it posts **Messages sent while Reins was disconnected may not have run. Resend as needed.** Activity in unbound threads is outside catch-up.
- Mentions in a linked channel that came in while Reins was off start their chats at the next connection, by the same rules as live ones: the newest 5 of the last hour in each channel, oldest first. The message in the chat says that it came in while Reins was offline. For older or further ones Reins posts one line in the channel with their number, so you can send them again. It reads the newest 100 messages of the channel, never runs a typed command late, and does not go back before the first start of this version or the moment the channel was linked.
- Reins also catches up Discord with recent activity from each bound app chat, up to 30 visible log entries, and shows open approval cards. Look in the app for earlier activity. A thread deleted in Discord loses its binding. The chat stays in Reins.
- Upgrading from W36? Keep `bot`, `guild`, and `users`, then run `/project` in a text channel. Reins ignores the old `thread` and `cwd` fields. The old thread binding does not carry over. Use `/resume` to bring the old chat into a thread in its linked folder.
- If another program locks `links.json` or `state.json`, the bot goes on from memory and tries the write again, at most 30 seconds apart. The newest content waits in `links.json.new` or `state.json.new`, which the next start reads, so a message does not run twice.
- Remove the Discord mod in Settings or delete its saved key to disconnect the bot.

### Agent tools

With the bot connected, use `reins_find` to find the Discord tools. They work in channels linked with `/project` that have passed the privacy check, and in their threads.

- `discord_channels` lists linked channels, their project folders and up to 20 recent threads per channel. It includes a bound chat's title when available.
- `discord_read` reads up to 50 recent messages with their ID, author, time, text, and attachment names. The bot needs Read Message History.
- `discord_send` posts text and up to 10 optional files using paths relative to the current chat's folder. Files can be up to 20 MiB each. A send uses at most 10 Discord messages of up to 1,900 characters each.
- `discord_thread` starts a public thread in a linked channel and posts its first message. An allowed user can start a chat by talking there or bind an existing chat with `/resume`.
- `discord_react` adds a single Unicode emoji. The bot needs Add Reactions to start a new reaction.

Reading and listing are read-only. Sending, starting a thread and reacting use the standard tool approval flow and respect the global auto-approve setting. Reins redacts message text and suppresses all mentions in its posts.

## Old kind names

Older mod files use ten kind names that are now folded into others. Reins still reads them, in memory, and trust is kept (the hash is over the file bytes, which do not change). Files written by Reins from now on use the new names. A new export does not load in an older Reins.

| Old kind | New kind | What changes in `mod.json` |
|---|---|---|
| `condition` | `test` | `kind` only (`provides.conditions` stays) |
| `check` | `test` | `kind` only |
| `block` | `step` | `kind`; `provides.kinds` becomes `provides.steps` |
| `card` | `step` | `kind` only (`provides.cards` stays) |
| `protocol` | `provider` | `kind` only. A provider with `main` and no `models` is a wire |
| `skill-source` | `skills` | `kind` only |
| `agent-style` | `skills` | `kind` only |
| `vibe` | `skills` | `kind` only |
| `guidance` | `skills` | `kind`; `part` and `protocol` move into `guidance: { part?, protocol? }` |
| `mcp-source` | `mcp-server` | `kind` only. A server mod with `paths` is a finder |

To tidy your own mods, run `reins mods migrate`. It rewrites each old file in the new form and keeps a backup. A mod you had trusted stays trusted.