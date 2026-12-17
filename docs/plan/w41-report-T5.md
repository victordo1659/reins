# W41 T5 report: Mods

## Changed
- `packages/app/src/modstore.css`: the store is one card with a 12 px radius; pill-shaped segment with mono counts; search 240 wide; category column 232 with 32 px rows and mono counts; section heads in sentence case at 15/500; rows split by hairlines, 500 names, 13 px lines; 32 px tiles; status is a 6 px dot plus words; detail pane type from the tokens. The pending marker is deleted: the `.marketplace` lines (T8's) were already clean and are untouched.
- `packages/app/src/SpeechSettings.tsx:35`: state word in the summary, `Speed 1` (from `media.speed`).
- `packages/app/src/DiscordSettings.tsx:11`: state word in the summary, `Reasoning shown` / `Reasoning hidden` (from `discord.showReasoning`).
- `.dword` styles that word (in `modstore.css`, which loads on the same page).
- `settings/mods.tsx` and `ModStore.tsx`: no change needed.

## Visible text changes
- `Speech` -> `Speech Speed 1`, `Discord` -> `Discord Reasoning hidden`. The row name is unchanged; the added word only repeats a saved value. No test needed an edit.

## Different from the plan or mockup, on purpose
- No per-mod switches (the plan says none; the app has no enable or disable).
- The mockup's "Off" and "Connected to 1 server" words are not used: the components have no on/off or connection data, and no new fetch was allowed.
- Long category names ("How the agent picks the work", "Images, speech and transcripts") wrap to two lines rather than cut off.
- The tile has a hairline border on logo plates too, so it shows on a white page.
- `.tile` is shared, so provider tiles elsewhere are now 32 px too.

## Left (other tasks own these)
- Chevron rows for Speech and Discord (T4a), the blue `Mods` heading and Import/Export placement (T4a).

## Tests
- `tokens.test.ts`, `media-settings.browser.test.ts`, `w5Settings.test.ts`: 3 files, 67 passed. No test was made red first: this is a look change, covered by the token test.
- All app tests: 130 files, 1607 passed.
- Browser: settings 2, firstrun 3, p29c 1, mcp 1, front-door 3, providers 1: 11 passed.
- `tsc --noEmit` (root and `packages/app`): clean. eslint on the changed `.tsx`: clean. `npm run build`: ok.

## Screenshots
- `spike/tmp/w41-shots/T5/before` and `after`: `settings-mods`, `marketplace`, dark and light.
- `spike/tmp/w41-shots/T5/detail`: the same with a row picked (Marketplace) and Speech and Discord open (Settings).
- The harness file is deleted.
