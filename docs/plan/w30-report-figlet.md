# W30 Task 0: figlet 68 investigation

## Verdict

**The lead is confirmed.** Reins' own figlet submission, with only a 2-line `FIGLET_FONTDIR` read added, scores **80** (864 of 1044 passed). The bar for "confirmed" was 80 or more. It is right on the line, so read it as "confirmed, not a clean sweep": the rest of the gap is sorted in step 2.

Noise check (step 4): **1 of 3** Reins runs read `FIGLET_FONTDIR`. The bar says 0 or 1 of 3 is "a habit worth a fix". A harness change is warranted, as a separate task after W30. The cause is a harness cut, not model luck (step 3).

| Run | Passed of 1044 | Score | Reads `FIGLET_FONTDIR` |
|---|---|---|---|
| Original (`reins-1204-155540`, C++) | 732 | 68 | no |
| Patched copy of it (`reinsfix-1205-210757`) | 864 | 80 | yes (my patch) |
| New run 1 (`reins-1205-211555`, C) | 696 | not read from the log (about 67 by count) | no |
| New run 2 (`reins-1205-212346`, Go) | 982 | 93 | yes, in `main.go` |

## Step 1: patched copy, no model cost

- Unpacked the original `submission.tar.gz` and changed `figlet.cpp:662` only: after `string fontdir = DEFAULTDIR, ...;` added `if (const char *e = getenv("FIGLET_FONTDIR")) fontdir = e;` (`<cstdlib>` was already included).
- Put it in the fake job `cmatsuoka__figlet.202a0a8-reinsfix-1205-210757` and ran `evaljob.sh run` with no script change.
- 312 failures fell to 180: **132 fixed, 0 newly broken**.

## Step 2: what is left (180 failures)

- Claude Code has 155 failures and Hermes 132 (same task, one run each).
- Of the 180: 102 fail in all three harnesses (task hardness or model luck), 125 also fail in Claude Code, 106 in Hermes, and **51 fail only in Reins**.
- The 51 Reins-only failures cluster in a few things:
  - 14 are missing-argument errors for `-C -I -d -f -m -w` (test_argument_parsing, test_args_parsing). Reins prints `invalid option -- 'd'` where the real tool says the option "requires an argument".
  - `-I 2` should print the font directory given by `-d`, but Reins prints `/usr/local/share/figlet`. This is the same family as the env bug: `-I 2` must show the directory in use, and the env var and flag precedence case (`test_info_code_2_with_both_env_and_flag_precedence`) is in the list.
  - The rest is spread over test_externalized_figlet (3), test_basic_invocation (3), test_fonts (2), and single cases (one kerning/centered-paragraph output diff, and others).
- The eval's per-test message was in the `extra` field; the list above was grouped by test name and by sampled messages.

## Step 3: why it was missed (original run)

- Reins ran `cd /workspace; cat figlet.6` as one Bash call (`agent/dot-reins/conversations/...jsonl`, message 3). The output is 21,543 characters.
- The loop kept only the first 8,000 and last 4,000 characters, with `[…]` between (`SPILL_HEAD = 8000`, `SPILL_TAIL = 4000`, `packages/server/src/loop/engine.ts:851`). The full text went to a spill file with a one-line pointer.
- `FIGLET_FONTDIR` sits at characters 17,232 and 17,256, in the cut middle. The model never opened the spill file (no later Read or Grep of it), and then never grepped `figlet.6` for the variable.
- So the miss is a harness effect: **a tool result cut by the spill rule hid the one paragraph that mattered**, and the pointer line did not make the model go back.
- Cheap Bash habit also shows: the whole manual is read through `cat`, not Read, which has a different cap path (Read caps at 2,000 lines).
- The work rule "Find code with Grep and Glob. Read only the parts you need." (`guidance-work/10-work.md:3`) was not shown to be the cause. I did not test it.

## Step 4: two more runs at the W29 bundle

- Bundle: `bench/public/dist/reins-ai-0.3.0.tgz`, built 2026-12-05 08:48, which is the a7d9bd0 build. The tree at 0113d7b has later commits (4218006, 0a07efa, 0113d7b: tool and guard changes, Browse home). I did not rebuild, because other builders are editing source. This is close enough for the question, but not exact.
- **Run 1** (`reins-1205-211555`, $0.75): `cat README FAQ | head -150; ...; cat figlet.6` (cut again, spill file has the variable, not opened), then `sed -n 95,560p` and `sed -n 560,760p figlet.6`. It stopped at line 760; the variable is at line 934. Missed. 696 of 1044 passed.
- **Run 2** (`reins-1205-212346`, $2.48): used **Read** on `/workspace/figlet.6`, saw `FIGLET_FONTDIR`, and implemented it. 982 of 1044 passed, score 93.
- Count: original no, run 1 no, run 2 yes = **1 of 3**.
- Pattern: the two misses read the manual through Bash `cat` or `sed` slices; the hit used Read on the whole file. Three runs is a small sample, so this is a lead, not a measurement.
- Cost: step 4 was about $3.23 in model cost against the ~$2 budget. Run 2 was the costly one (Go from scratch). Token scan on both: not found.

## Is a harness change warranted?

Yes, as its own task after W30. Candidates, smallest first:
1. When a tool result is cut, make the cut visible in the part the model reads: say what was cut and the byte range, and, for a text file, say "N lines hidden, Read offset/limit". The current line is at the very end, after 4,000 characters of tail, and was ignored in 2 of 2 observed cases.
2. Raise `SPILL_HEAD`/`SPILL_TAIL` for a plain `cat` of one file, or spill less often for outputs under about 30k characters. This costs tokens on every long output, so measure first.
3. Guidance: for a reference document that the task says to match (a man page), Read it whole or Grep it for ENV and `getenv` before building.

Not changed in W30: Reins source, the task, the eval, Claude Code and Hermes runs (none were rerun).

## Files

- Scratch and scripts: `E:/bench/w30/` (`run-noeval.sh` is `run.sh` cut before the eval, so the agent phase fits in a 10-minute foreground call; `a*.py` are the analysis scripts).
- WSL: `~/w30fix/` (patched copy), jobs `cmatsuoka__figlet.202a0a8-reinsfix-1205-210757`, `...-reins-1205-211555`, `...-reins-1205-212346` in `~/jobs-pb`.
- Note: run 2 hit the 10-minute foreground limit and the tool moved it to the background; I waited for it to finish before continuing, so nothing ran when I stopped.
