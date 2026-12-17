# W41 "look": implementation plan brief

Write only docs/plan/w41-plan.md. No code changes, commits, pushes or paid runs. Branch feat/w41-look in E:/coding/reins-wt-w41 (main c60570f + docs 5008c29). Never read a home folder, `.env`, auth files or tokens.

Inputs (read fully): docs/plan/w41-audit.md (audit, direction, exact tokens, build order), docs/plan/w41-mockup.html (the approved look; renders in E:/bench/w41-mock/*.png), the app source packages/app/src (React + plain CSS, `app.css` holds today's variables), and its tests packages/app/test and packages/server/test/*.browser.test.ts (Playwright against the built app).

The owner approved the direction (lead decision overnight, owner reviews in the morning): keep it. The three open choices in audit section 6 go as the mockup shows them.

Constraints:
- Look only. Every feature, route, label meaning, keyboard path and the order of things stays. No new dependencies. Keep Electron, React, plain CSS files.
- Tokens first: one place defines the type scale, spacing steps, neutrals (dark and light), the three text roles, the accent, lines, radii, focus ring, easing and durations. Every CSS file then uses tokens only: no raw px font sizes, no raw colours, spacing on the 4 px grid. Add a test that fails on a raw `font-size:` px value or a raw hex colour in packages/app/src/*.css outside the token file (with a short exact allowlist only where a value must stay, each with a reason).
- The rail shows the real logo (packages/app/public/favicon.svg) instead of the letter "R" (`Activity.tsx:24`).
- Browser tests find things by role and name: changing visible text a test looks for means changing that test in the same task. Do not weaken a test's meaning.
- Each task leaves before/after screenshots of the screens it touched (headless Playwright, a throwaway script or test under packages/server/test with `zz-` prefix that is deleted before commit; images to E:/bench/w41-shots/<task>/). The lead compares them with the mockup.

Plan contents:
- Tasks sized for one Sonnet medium session each ($3 to $8 measured on W40), with exact files, what each changes, the test or check each adds, and waves where parallel tasks never touch the same file. Task 1 is the token file plus the token-only test plus the shell (rail with the logo, side panel, status bar, title bar) because every screen depends on it. Then per screen as audit section 5 orders them. A last task sweeps every remaining CSS file onto tokens until the token-only test passes with an empty or tiny allowlist.
- For each task, the browser tests most likely to break and how to keep them meaning the same.
- Risks: the light theme, the Playbook canvas (keep its block colours readable), dialogs and menus, Windows font rendering (Geist at 14 px), and anything that changes the size of the chat input or message list (scroll tests such as live.browser lines 266 and 276).
End by printing the waves with task names and the cost estimate.
