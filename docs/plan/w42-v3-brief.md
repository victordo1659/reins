# W42 v3: the owner's answers

Update docs/plan/w42-plan.md and docs/plan/w42-roadmap.md in place. Write only those files. No code, commits, pushes or paid runs. Re-check file:line in the real code where you change a task.

The owner answered the six choices:
1. Ctrl+T new chat in the current chat's folder: yes.
2. Words: "chat" (never "session") stays. For the place and its items he chose **Mods**: the place is "Mods" (the sidebar button and the page title, no "Marketplace" on screen) and one item is "a mod". Change every "Marketplace"/"add-on" wording rule, table row and test name expectation in the plan accordingly (T8, T12 and wherever else).
3. Archive can be undone, Delete is permanent and asks first: yes.
4. Deleting a playbook: yes, removes the file, and it ASKS FIRST (a confirm naming the playbook and saying it cannot be undone). Keep no trash.
5. NOT the four groups plus a "Show built-in parts" switch. The owner does not want parts hidden as "built-in": everything stays addable and editable like any mod. In W42 (T8) the Mods page shows five groups with no hiding switch:
   - Models: provider, protocol.
   - Tools: tool, mcp-source, search, media, channel, delivery, command.
   - Skills: skill-source, guidance, agent-style, vibe.
   - Playbooks: template, block, condition, check, card, goal.
   - Reins itself: memory, scheduler, roles, runner.
   (Check these against the real `kind` values in packages/server/src/mods/*/ manifests and the kinds list; place any kind not named here in the closest group and say which.) Each group lists its mods with Add and Edit where the app can do that today. Drop the `reins-parts` switch and its tests.
   Add a roadmap milestone right after W42: "Fewer kinds": really merge the internal kinds in the code (condition and check become one "test"; card becomes a step that asks you; block becomes "step"; protocol folds into provider; guidance, agent-style and vibe fold into skills), with a migration for existing mod files. Scope it at roadmap level only.
6. Edit replaces unsent text without asking: yes.

Re-state the waves and cost. End by printing what changed.
