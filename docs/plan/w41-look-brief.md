# W41 "look": audit, direction and mockup (no app code changes)

Write only these files: docs/plan/w41-audit.md, docs/plan/w41-mockup.html, and PNG renders in E:/bench/w41-mock/. Do not edit anything under packages/. Branch feat/w41-look in E:/coding/reins-wt-w41 (base main c60570f). No commits, no pushes. Never read a home folder, `.env`, auth files or tokens.

Owner's words: "our current ui is ass", "like the text size, everything size, layout, even we have a logo but places still js an 'R'". He wants Reins (his agent harness: chats with agents, playbooks, memory, mods, schedules, Discord) to look designed. He uses it for hours a day on a Windows desktop (Electron).

Use the unslop skill: read C:/Users/Admin/.agents/skills/unslop/SKILL.md and its references (signs.md, tokens.md, visuals.md, effects.md, refs.md) and follow its process up to and including step 4 (audit, decide how much, direction), then build the mockup instead of editing code. Keep the credit line the license asks for in the mockup's HTML comment.

What to look at:
- Screenshots of the current app (1440x900, dark, fake data): E:/bench/shots/1-start.png, 2-chat.png, 3-memory.png, 4-settings.png, 5-mods.png, 6-agents.png.
- The app source: packages/app/src (React, plain CSS files, `app.css` holds the tokens; `Activity.tsx:24` draws the letter "R" where the logo should be). Facts the lead measured: 12 different font sizes over 148 declarations (11.5 to 22 px, mostly 12 to 13.5); font `--font: Geist, "Segoe UI Variable Text", ...`.
- The logo (owner-picked, keep as is): packages/app/public/favicon.svg, a horse head with a rein. Brand colours from the owner's logo decision: head #ECECEF, rein #D39A5A (brand), tile #0F0F11; light variant head #18181B, rein #B87A35.

Decisions already made (do not re-open): keep Electron and React; keep every feature, screen and the order of things; dark and light themes with a toggle stay; no accent colour on ordinary buttons (ink buttons) unless the direction gives a strong reason; plain short words in all UI text, no em dashes, no exclamation marks.

Deliver:
1. docs/plan/w41-audit.md:
   - The audit: every sign from signs.md found, one line each, with the file:line or the screenshot that shows it. Include size chaos, spacing, the "R", emphasis problems (red Remove buttons, blue headings), the empty Memory block, the chat bubble vs plain reply mismatch, the cramped status bar.
   - How much to change (heavy, light, none) and why.
   - The five-line direction (product, character, world, moments, signature).
   - The token proposal as exact values: a type scale of about 5 sizes with line heights and weights, the 4 px spacing scale with named steps and where each is used (rail rows, panel padding, page edges, section gaps), the neutral ramp for dark and light, the three text roles, the one accent and where it may appear, hairline borders, radii (control, card, panel), focus ring, one easing and two durations. Say which existing variables in app.css map to which new token, so the build can be a token swap plus per-screen fixes.
   - The list of screens and parts the build must touch, ordered for builder tasks (shell and rail, chat, memory, settings, mods, agents, schedule, playbook, dialogs).
2. docs/plan/w41-mockup.html: one standalone file (inline CSS, the logo SVG inlined) showing four screens at 1440x900 desktop proportions, stacked or tabbed: Chat (a real-looking conversation with a tool call row, a reply, a "Learned a rule..." line with Undo, the status bar with model, context and cost), Memory (the "What Reins learned" list and the Learning settings near the top, no dead block), Settings (providers without loud Remove buttons), Mods. Dark first, with a light-theme toggle. Plausible data only (real model names like claude-sonnet-5-5, plausible costs). The rail shows the real logo, not "R".
3. Render each screen of the mockup to PNG with Playwright headless (node_modules/playwright is installed in this repo; `chromium.launch()` headless only, never a headed window): E:/bench/w41-mock/chat.png, memory.png, settings.png, mods.png, and chat-light.png. Look at each render yourself and fix what looks off (at most three render rounds).

End by printing: the direction lines, the type scale and spacing scale in one line each, the paths of the PNGs, and the 3 choices the owner is most likely to want to change.
