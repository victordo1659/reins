# W60 final review

I read the branch against the main checkout, which is on `main` at the same commit as `origin/main` (9a548d37). I also read the code of the installed Knowl 5.28.4. I had no shell, so I ran no tests and could not check that the main checkout has no local edits.

## 1. Blocking

Both are facts the agent had before and now has nowhere. Each needs a few words back.

**1.1 A new note can retire an old one by its title alone.** `packages/server/src/mods/memory-knowl/agent-words.json:23` and `:36`
- **Lost:** Knowl's `supersedes` text said "any category whose title names the same subject as an existing item supersedes it automatically". The plan does not list this as a loss.
- **Still true in 5.28.4:** `resolveDuplicate` in Knowl's `dist/chunk-KCIPMIOP.js:796` retires the old item when all of these hold:
  - it is a likely duplicate in the same category
  - all the main words of one title are in the other
  - none of a few exceptions applies
- **Risk:** the new words are only "A short title." Broad titles for two different findings can then retire the first one.
- **Fix:** `"title": "A short title. It can retire an active item whose title names the same subject."`

**1.2 "Who the user is" has no home.** `packages/server/src/mods/guidance-claude-code/50-memory.md:1`
- **Lost:** "Use target user for who the user is and how they want you to work anywhere".
- **Not covered elsewhere:** the plan says the tool explains it, but `packages/server/src/agent-tools.ts:108` says only "user: every project."
- **Risk:** the guidance sends facts to the long-term memory. "I am a designer" can then land in one project's Knowl and be missing in all others.
- **Fix:** in `agent-tools.ts:108`, write "user: who the user is and how they want you to work, in every project." Do not put it in the guidance, which is 11 characters under its 2,700 limit.

## Not blocking, but fix in the same pass

**1.3 Wrong word for `freshness`.** `agent-words.json:55`
- "Default: fresh." is not true for every update. Knowl sets it to fresh only when the title, content, reasoning, source, commit or paths change (`chunk-B6U46FW2.js:192`). A change of status or category alone leaves it as it was.
- **Fix:** "Set to fresh by itself when you change the text, source or paths."

**1.4 A missing or damaged words file turns off all Knowl tools.** `packages/server/src/mods/memory-knowl/index.ts:654`
- The read or parse throws, and `packages/server/src/memory.ts:529` turns that into "Memory failed." The fallback in `forAgent` is never reached.
- It is not blocking because the file ships with Reins, and a missing `guidance.md` already does the same.
- **Fix:** put line 654 in a `try`, with `{}` on failure, as `wordsFile` does at line 187.

### What happens when Knowl changes

| Change | Result |
|---|---|
| New field | Sent with Knowl's own words. Good. |
| Renamed field | The new name comes with Knowl's words and our old entry is skipped. The tool texts still say `supersedes` and `supersedeId`, so they would name a field that is gone. |
| Dropped field | Skipped. Good. |
| Dropped or renamed tool | Memory is refused with clear words, because all three are in `need`. Good. |
| Same field, new meaning or default | Not noticed. "Default 3", "Default: active" and "Default: project" are fixed text. |

- **The recorded-list test sees only the recording.** Reins can pick a newer Knowl installed on the PC (`index.ts:198`), so a change there does not fail a test, as the plan claims. I would accept this.
- **The live schema is safe.** It is copied with `structuredClone` before any change (`index.ts:59`). With no words it is passed on as it is, the same as before.

### Small losses I would accept
- The "Playbooks page" hint.
- `repos` wins over `scope`.
- A linked repo's item can be read by id but not changed.
- `local` can be undone with `knowl cloud stage`.

## 2. The size script

**No name or text of the person can come out through the tool lines.** `packages/server/src/loop/sizes.ts:64-70` prints a name only when it is in Reins' own fixed set. Even a foreign tool with the same name would print only our fixed word. All others print as a number.

The `_` now allowed in `scripts/prompt-sizes.mjs:8` is needed and opens no new way out for these lines. The script does trust any stderr line of the shape `size some_word: 5 chars`, but that was already so for words without `_`. No fix needed.

## 3. Lead work not done

All the A, B and C code fixes are done. These lead steps are open:

1. **`BUDGET` is still 9,840.** `packages/server/test/prompt-size.test.ts:19`
   - From the reports, the merged size should be about 9,616 (9,798 less 182).
   - **Fix:** make the fixes above, measure, then set it to that number plus about 40. The fixes add roughly 45 tokens, so the planned 9,650 may be too low. Also correct "9,800 with ours" in the comment on line 18.
2. **No changelog line.** `CHANGELOG.md:7`. Add one for the smaller start and the names in the size script.
3. **No results of the quality runs or the size run** in the reports. The quality runs are the only check that the agent still behaves as well with the shorter words. Do them after the fixes above.

## 4. Tests

**Prove too little**
- **`prompt-size.test.ts:79`**: with 9,840, all of task B could be undone (182 tokens) and it would still pass. The new `BUDGET` fixes that.
- **`memory-knowl-tools.test.ts:115-117`**: compares the output with the words file itself, so it proves the wiring, not that the words are right. Add one check that the `title` words of `knowl_store` say "retire".
- **`agent-tools-pure.test.ts:313`**: does not cover the `user` target. Add one check for "who the user is" in `reins_memory`.
- **`guidance.test.ts:176`**: is called "says nothing twice" but only measures length. Rename it "is at most 2,700 characters".

**Can be deleted**
- **`guidance.test.ts:173` and `:243`**: the 8 KB checks. The 2,700 limit is stricter.
- **`guidance.test.ts:161`**: the same check as `agent-tools-pure.test.ts:316`.
- **`guidance.test.ts:137`, `:159`, `:241`, `:242`**: these look for a garbled character, not a real em dash, so they can never fail for one. They are older than this branch, and `no-emdash` is the test for this.

**Not ready to merge: put back the two lost facts (1.1 and 1.2), then set `BUDGET`, add the changelog line and do the quality runs.**