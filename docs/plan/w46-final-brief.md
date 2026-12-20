# W46 final review (read-only)

Review the whole W46 "Find and open" change on branch feat/w46-find in E:/coding/reins-wt-w46: `git diff b127f60 HEAD -- packages`. You can only Read, Glob and Grep: do not run commands, change files or fetch URLs. Your final message is the review.

Context: docs/plan/w46-plan.md (the "Lead fixes after the review" section at the end wins), docs/plan/w46-review.md, the builders' reports docs/plan/w46-report-T*.md.

Check, with file:line, marking each "checked in code" or "from reading only":
- Safety first. The mod route seam: a mod cannot shadow a core route, skip the Host/Origin/token checks, or leak keys in a reply; only trusted tool mods may serve routes. The files mod: no read or list outside the chat's folder, into the Reins home, through a symlink or junction, or of `.env`, key files, `.git-credentials`, `.pypirc` (any case, by the asked name and the real path); big and binary files are capped. Chat search: only the user's own chats, no tool output or secrets in hits, cost on big logs bounded.
- Every lead fix holds: Memory without a chat is app only (no server or memory write); Esc in the file view never stops a chat; a failed read shows its words.
- What the user sees: search hits in the command bar open the chat at the hit; the Files side tree and a file in the focused pane survive a reload; Recent folders by New chat; Playbooks and Memory with no chat open.
- The file-link tests in files-mod.test.ts return early (pass) when the OS refuses a link: is any safety case covered only by such a test?
- Tests whose meaning weakened, guard dodges (code renamed to pass no-kind-branch), dead code, duplicated helpers, mod names outside their folder.

Output: verdict (merge / merge after fixes / do not merge), BLOCKING (numbered, evidence, exact fix), non-blocking, unverified. Short. Plain words, no em dashes.
