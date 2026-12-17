# W40 T1: spike report (Phase A)

## What changed
- `packages/server/test/w40-spike.test.ts` (new, throwaway): spec 2.2 rules inline, Phase A output, Phase B scoring with `W40_SPIKE_LABELS`. Not merged.
- Input: `E:/bench/w40-owner-msgs.jsonl`, chats grouped by `src`.
- **C4 and C6 are not measured** (no `reins.db` copy). The test has no db reader, so a later `REINS_SPIKE_DB` run needs one added.

## Readings of the spec the lead should check
- **C1 word boundary (differs from the spec text).** The spec puts `\b` on `why` and `ko` only, so literally `no` fires on "now" and `sai` on "said". The spike applies a boundary to every alternative. The count of rows the literal regex would add is below. T3 should do the same, or say why not.
- C7 "earlier quote of this chat": the owner text of an earlier fired row. "Shares 50%": half of the weak row's 4+ letter words. `learned.jsonl` is not read.
- "Two weak" counts signals, so one row with C2w and C3 is due alone. Weak signals add up until a pass, then reset.
- C3 compares with the previous row of the same `src`, as the plan says.
- A curly apostrophe (’) is not folded, as in the spec.
- Fired rows are over 300, so 300 are sampled by first pattern id (at least 5 each, the rest by size). Phase B weights each labelled row by the number of fired rows it stands for.
- Recall uses the unfired rows after a reply, which is what the 200 are drawn from.
- The kill rule does not cover every case (for example strong precision passes but recall is 0.3 to 0.5, or due share is over 40%). Phase B then says the lead decides.

## Seen in the counts (before labelling)
- 376 strong and 194 weak rows fired. 136 of 459 chats are due (29.6%, under the 40% bar), with 436 passes due.
- **No Vietnamese pattern fired** (no `vi.*` id), though 114 rows have Vietnamese letters. Check `lang` on the misses when labelling.
- `c3.redo` is the largest id (173). `c7.said-before` raised 67 rows to strong, so it weighs a lot in strong precision. Repeated or templated messages may be behind both. This is a guess: no text was read.

## Checks
- Spike test: 4 passed with `W40_SPIKE_MSGS` set (rules on the spec examples, due and C7, Phase B math on made-up labels, the real run). `tsc --noEmit -p .` and eslint on the test are clean.
- No red-without-change run: the spike changes no source file.

## Phase B
Label into `E:/bench/w40-labels.jsonl` as `{ ref, y, lang? }`, then in PowerShell:
```
$env:W40_SPIKE_MSGS='E:/bench/w40-owner-msgs.jsonl'; $env:W40_SPIKE_LABELS='E:/bench/w40-labels.jsonl'; $env:CI='1'
node node_modules/vitest/vitest.mjs run packages/server/test/w40-spike.test.ts --pool=forks --maxWorkers=1
```
Keep the messages file unchanged between the phases: refs are line numbers.

## Counts and refs
```
=== COUNTS ===
rows 6309; after a reply 5837; chats 459
fired strong 376; fired weak 194; unfired 5739 (after a reply 5271)
chats due 136 of 459 (share 0.296); passes due 436
per pattern id:
  c3.redo 173
  c1.no 104
  c1.why 77
  c7.said-before 67
  c1.nah 43
  c2w.always 36
  c2w.never 32
  c2w.instead-of 26
  c1.nope 15
  c1.dont 13
  c1.stop 10
  c2s.remember 9
  c1.what-the 8
  c2w.rather-than 8
  c1.wtf 8
  c1.thats-wrong 5
  c2s.from-now-on 5
  c2s.i-prefer 3
  c2s.stop-doing 3
  c2s.next-time 3
  c1.still 2
  c1.revert 1
  c2s.every-time 1
rows only the literal C1 regex (no word boundary) would fire: 26
with curly apostrophes folded: fired 570 (now 570)
rows with Vietnamese letters: 114
=== FIRED REFS TO LABEL (300 of 570; S strong, W weak) ===
msgs:35 S c1.what-the
msgs:42 S c1.what-the
msgs:104 S c1.no
msgs:112 S c1.no
msgs:151 S c1.why
msgs:208 S c1.no
msgs:219 S c1.no
msgs:254 S c1.no
msgs:276 S c1.revert
msgs:317 W c2w.rather-than
msgs:340 S c1.no,c2w.always
msgs:376 S c1.nah
msgs:448 S c3.redo,c7.said-before
msgs:455 S c1.why
msgs:460 S c1.why
msgs:519 S c1.wtf
msgs:521 S c1.wtf
msgs:523 S c1.wtf
msgs:560 S c1.thats-wrong
msgs:566 S c1.thats-wrong
msgs:586 W c3.redo
msgs:587 S c3.redo,c7.said-before
msgs:590 S c3.redo,c7.said-before
msgs:592 S c3.redo,c7.said-before
msgs:619 W c3.redo
msgs:621 W c3.redo
msgs:655 W c3.redo
msgs:657 S c1.wtf
msgs:684 S c1.no
msgs:715 S c1.why
msgs:879 S c2s.remember
msgs:903 S c2s.remember
msgs:963 S c1.dont
msgs:966 S c3.redo,c7.said-before
msgs:970 S c1.stop
msgs:1013 S c2s.remember
msgs:1024 S c2s.remember
msgs:1044 S c3.redo,c7.said-before
msgs:1054 S c1.why
msgs:1065 S c1.still
msgs:1122 W c2w.instead-of
msgs:1182 W c3.redo
msgs:1192 W c3.redo
msgs:1193 W c3.redo
msgs:1234 S c1.no
msgs:1284 W c2w.rather-than
msgs:1334 S c1.why
msgs:1347 W c3.redo
msgs:1387 S c1.why
msgs:1439 W c2w.rather-than
msgs:1469 S c1.why
msgs:1499 S c1.stop
msgs:1506 S c1.stop
msgs:1534 W c3.redo
msgs:1590 S c1.why
msgs:1606 S c1.no
msgs:1629 S c2s.from-now-on
msgs:1670 W c2w.always
msgs:1682 S c1.why,c2w.instead-of
msgs:1724 S c1.why
msgs:1743 S c1.why
msgs:1746 W c3.redo
msgs:1755 W c2w.rather-than
msgs:1776 W c2w.rather-than
msgs:1801 W c2w.always
msgs:1810 S c1.no
msgs:1815 S c1.still
msgs:1828 S c1.why
msgs:1835 S c2s.i-prefer
msgs:1875 S c1.why
msgs:1879 S c2s.remember
msgs:1883 S c1.no
msgs:1913 S c1.nah
msgs:1928 S c1.no
msgs:1929 S c1.no
msgs:1964 S c2s.remember
msgs:2003 S c1.nah
msgs:2009 W c3.redo
msgs:2022 S c1.nah
msgs:2029 S c1.dont
msgs:2038 S c1.no
msgs:2094 S c1.nope
msgs:2121 W c3.redo
msgs:2123 S c1.stop
msgs:2141 S c1.wtf
msgs:2179 W c3.redo
msgs:2184 W c3.redo
msgs:2192 W c3.redo
msgs:2196 W c3.redo
msgs:2217 S c1.what-the
msgs:2220 S c3.redo,c7.said-before
msgs:2298 S c1.nope
msgs:2351 W c3.redo
msgs:2392 W c3.redo
msgs:2401 S c1.nah
msgs:2447 S c1.no
msgs:2459 S c1.no
msgs:2473 S c3.redo,c7.said-before
msgs:2475 S c3.redo,c7.said-before
msgs:2482 S c3.redo,c7.said-before
msgs:2484 S c3.redo,c7.said-before
msgs:2494 S c3.redo,c7.said-before
msgs:2516 W c2w.always
msgs:2529 S c1.nah
msgs:2531 W c2w.never
msgs:2576 S c1.no
msgs:2583 S c1.why
msgs:2623 W c3.redo
msgs:2644 S c1.why
msgs:2662 S c1.dont
msgs:2681 W c3.redo
msgs:2686 S c1.no
msgs:2702 S c1.no
msgs:2720 W c3.redo
msgs:2726 W c3.redo
msgs:2812 S c1.no
msgs:2820 W c2w.always
msgs:2822 S c1.no
msgs:2825 S c1.why
msgs:2853 S c1.no
msgs:2855 S c1.no
msgs:2857 S c1.why
msgs:2858 S c1.why,c3.redo
msgs:2863 W c2w.instead-of
msgs:2892 W c2w.instead-of
msgs:2902 S c1.why
msgs:2913 S c1.no
msgs:2918 S c2s.stop-doing
msgs:2925 W c3.redo
msgs:2935 W c3.redo
msgs:2945 W c2w.instead-of
msgs:2948 W c2w.instead-of
msgs:2952 S c1.what-the
msgs:2964 W c2w.instead-of
msgs:2988 S c1.no
msgs:2999 W c3.redo
msgs:3004 S c3.redo,c7.said-before
msgs:3007 S c3.redo,c7.said-before
msgs:3008 S c3.redo,c7.said-before
msgs:3040 S c3.redo,c7.said-before
msgs:3054 W c3.redo
msgs:3063 S c1.dont
msgs:3075 W c2w.never
msgs:3081 S c1.dont
msgs:3097 S c1.why
msgs:3114 S c2w.never,c7.said-before
msgs:3122 S c2s.from-now-on
msgs:3131 S c1.no
msgs:3143 S c1.no
msgs:3162 S c1.no
msgs:3183 S c3.redo,c7.said-before
msgs:3185 S c3.redo,c7.said-before
msgs:3194 S c1.nope
msgs:3201 W c2w.instead-of
msgs:3205 S c1.why
msgs:3216 S c1.no
msgs:3221 S c2s.stop-doing
msgs:3243 S c1.why
msgs:3253 W c3.redo
msgs:3289 W c2w.always
msgs:3295 S c1.nah
msgs:3297 S c1.no
msgs:3311 S c1.why,c2w.instead-of
msgs:3319 S c1.no
msgs:3324 S c1.thats-wrong
msgs:3352 S c1.nah
msgs:3372 S c1.no
msgs:3381 S c1.no
msgs:3401 W c2w.always
msgs:3434 S c1.no
msgs:3453 W c3.redo
msgs:3482 S c1.nah
msgs:3492 S c1.no
msgs:3506 W c3.redo
msgs:3516 S c1.wtf
msgs:3521 W c2w.never,c3.redo
msgs:3533 S c1.stop
msgs:3555 S c1.why
msgs:3556 W c2w.always
msgs:3561 S c2w.always,c7.said-before
msgs:3593 S c1.no
msgs:3628 W c2w.never
msgs:3633 W c3.redo
msgs:3651 W c2w.never
msgs:3654 W c3.redo
msgs:3666 S c1.nope
msgs:3682 S c1.stop
msgs:3708 W c3.redo
msgs:3750 S c1.no
msgs:3786 S c1.thats-wrong
msgs:3787 S c1.nah
msgs:3805 S c1.nah
msgs:3815 W c2w.never
msgs:3848 S c1.nope
msgs:3851 S c2s.from-now-on
msgs:3882 W c2w.always,c2w.instead-of
msgs:3954 S c2s.next-time
msgs:3971 W c3.redo
msgs:3985 W c2w.never
msgs:3995 W c2w.never
msgs:4013 S c1.nah
msgs:4017 S c1.thats-wrong
msgs:4038 S c1.nope
msgs:4059 S c1.nah
msgs:4093 S c1.dont,c2w.always
msgs:4123 W c2w.rather-than
msgs:4147 W c2w.always
msgs:4149 W c2w.never
msgs:4161 W c2w.instead-of
msgs:4194 W c2w.instead-of
msgs:4208 S c1.nah
msgs:4215 S c1.no
msgs:4216 S c1.why
msgs:4224 W c3.redo
msgs:4247 W c2w.always
msgs:4266 W c3.redo
msgs:4279 S c1.stop
msgs:4348 W c3.redo
msgs:4369 S c1.nah
msgs:4379 S c1.why
msgs:4380 S c1.why
msgs:4390 S c3.redo,c7.said-before
msgs:4437 S c1.nah
msgs:4464 W c2w.never
msgs:4507 W c2w.instead-of
msgs:4518 S c2s.from-now-on
msgs:4536 S c2s.i-prefer
msgs:4557 S c1.nah
msgs:4561 S c1.nah
msgs:4590 W c3.redo
msgs:4592 W c3.redo
msgs:4594 S c1.why
msgs:4652 S c1.no
msgs:4657 S c1.no
msgs:4674 W c2w.never
msgs:4684 W c2w.always
msgs:4704 S c1.no
msgs:4735 W c3.redo
msgs:4755 S c1.why
msgs:4770 W c3.redo
msgs:4832 S c3.redo,c7.said-before
msgs:4872 W c3.redo
msgs:4884 S c3.redo,c7.said-before
msgs:4891 S c3.redo,c7.said-before
msgs:4892 S c3.redo,c7.said-before
msgs:4918 S c3.redo,c7.said-before
msgs:4932 W c2w.instead-of
msgs:4992 S c1.no
msgs:5040 S c1.why
msgs:5107 W c3.redo
msgs:5153 S c1.no
msgs:5221 S c1.what-the
msgs:5223 S c1.no
msgs:5262 S c1.no
msgs:5264 S c1.why
msgs:5287 S c2s.next-time
msgs:5299 S c1.nope
msgs:5309 W c2w.always
msgs:5324 S c1.nope
msgs:5338 W c2w.instead-of
msgs:5385 S c1.dont
msgs:5391 W c2w.always,c2w.never
msgs:5415 S c1.why
msgs:5420 W c3.redo
msgs:5451 W c2w.always
msgs:5473 S c2s.from-now-on
msgs:5534 S c1.what-the
msgs:5541 S c1.what-the
msgs:5562 S c3.redo,c7.said-before
msgs:5563 S c3.redo,c7.said-before
msgs:5568 S c3.redo,c7.said-before
msgs:5569 S c3.redo,c7.said-before
msgs:5594 S c1.no
msgs:5609 W c2w.always
msgs:5610 W c2w.never
msgs:5615 S c1.why
msgs:5657 W c2w.always
msgs:5661 W c3.redo
msgs:5666 S c1.why
msgs:5737 S c1.why
msgs:5809 W c2w.always
msgs:5819 S c1.dont
msgs:5825 W c2w.never
msgs:5929 S c2s.i-prefer
msgs:5961 S c2s.next-time
msgs:5971 S c1.nah
msgs:5998 S c1.no
msgs:6013 S c1.nah
msgs:6019 S c1.nah
msgs:6044 W c3.redo
msgs:6052 W c2w.never
msgs:6072 S c2w.never,c7.said-before
msgs:6144 S c3.redo,c7.said-before
msgs:6152 S c2s.every-time
msgs:6242 S c1.no
msgs:6251 S c1.why
msgs:6253 S c1.no
msgs:6268 S c1.nope
msgs:6277 W c3.redo
msgs:6305 S c1.nope
=== UNFIRED SAMPLE TO LABEL (200) ===
msgs:124 msgs:133 msgs:182 msgs:183 msgs:207 msgs:222 msgs:227 msgs:247 msgs:328 msgs:344
msgs:436 msgs:443 msgs:454 msgs:476 msgs:486 msgs:507 msgs:535 msgs:559 msgs:633 msgs:642
msgs:645 msgs:677 msgs:699 msgs:703 msgs:712 msgs:939 msgs:976 msgs:1042 msgs:1062 msgs:1072
msgs:1081 msgs:1084 msgs:1085 msgs:1125 msgs:1140 msgs:1178 msgs:1210 msgs:1228 msgs:1232 msgs:1268
msgs:1286 msgs:1309 msgs:1350 msgs:1367 msgs:1392 msgs:1408 msgs:1424 msgs:1438 msgs:1455 msgs:1462
msgs:1485 msgs:1501 msgs:1511 msgs:1525 msgs:1563 msgs:1640 msgs:1641 msgs:1654 msgs:1658 msgs:1730
msgs:1784 msgs:1785 msgs:1802 msgs:1911 msgs:1919 msgs:1959 msgs:2045 msgs:2063 msgs:2071 msgs:2098
msgs:2129 msgs:2164 msgs:2280 msgs:2291 msgs:2297 msgs:2325 msgs:2335 msgs:2383 msgs:2412 msgs:2434
msgs:2445 msgs:2504 msgs:2556 msgs:2601 msgs:2611 msgs:2637 msgs:2769 msgs:2818 msgs:2832 msgs:2851
msgs:2864 msgs:2871 msgs:2907 msgs:2934 msgs:3002 msgs:3030 msgs:3079 msgs:3129 msgs:3187 msgs:3218
msgs:3274 msgs:3312 msgs:3332 msgs:3380 msgs:3433 msgs:3448 msgs:3501 msgs:3524 msgs:3536 msgs:3601
msgs:3731 msgs:3767 msgs:3792 msgs:3814 msgs:3833 msgs:3834 msgs:3859 msgs:3861 msgs:3864 msgs:3900
msgs:3906 msgs:3907 msgs:4000 msgs:4001 msgs:4032 msgs:4053 msgs:4070 msgs:4083 msgs:4084 msgs:4095
msgs:4125 msgs:4160 msgs:4262 msgs:4284 msgs:4316 msgs:4332 msgs:4430 msgs:4438 msgs:4439 msgs:4454
msgs:4473 msgs:4500 msgs:4529 msgs:4532 msgs:4538 msgs:4567 msgs:4599 msgs:4622 msgs:4767 msgs:4798
msgs:4804 msgs:4808 msgs:4860 msgs:5017 msgs:5156 msgs:5159 msgs:5161 msgs:5167 msgs:5205 msgs:5230
msgs:5236 msgs:5270 msgs:5277 msgs:5307 msgs:5318 msgs:5340 msgs:5358 msgs:5397 msgs:5469 msgs:5477
msgs:5517 msgs:5545 msgs:5566 msgs:5620 msgs:5635 msgs:5672 msgs:5710 msgs:5739 msgs:5751 msgs:5822
msgs:5827 msgs:5830 msgs:5854 msgs:5865 msgs:5937 msgs:5956 msgs:5991 msgs:6028 msgs:6033 msgs:6049
msgs:6075 msgs:6101 msgs:6137 msgs:6143 msgs:6190 msgs:6226 msgs:6249 msgs:6299 msgs:6301 msgs:6307
=== END ===
```
