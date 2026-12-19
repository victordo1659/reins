Lead extra (from T9): ContextMenu.tsx has a short copy of TitleBar.tsx's archive function. Keep one: export it from one place and use it in both.

Lead extra: if packages/core/test/no-kind-branch.test.ts flags a line you changed for a real reason (a word change), update that exact entry in packages/core/test/no-kind-branch.allow.json instead of restructuring or renaming code to dodge it. Say which entries you changed in the report.
