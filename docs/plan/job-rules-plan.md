# Reins Job Rules Implementation Plan

> Reviewed draft with a verified source trace: see `job-rules-plan-review.md` and `job-rules-render-trace.md`. The first slice now targets one copied mart01 excerpt, two read-only proposal workers, an explicit app preview decision, and a dedicated render operation over staged inputs. Task 0 must still prove the real adapter reads only those inputs. Implementation authorized after the source trace. See `job-rules-render-trace.md` for the verified local build and its limits. Lead owns verification and commits; builders leave edits uncommitted for review.

**Goal:** Prove that a missing reference, a missed cross-worker cue and a stale preview cannot silently reach one protected full-render route.

**Architecture:** Use the existing subagent and playbook flow for the working parts and one opt-in mod for rule selection, the evidence record and a protected action. Only expose a host dispatch seam where an unchanged existing path cannot honor the contract. See `docs/plan/job-rules-spec.md`.

**Tech stack:** Reins TypeScript, Vitest fake providers, existing isolated media workflow. No new library, desktop interaction, external delivery, or live episode changes. Baseline `603807c`; recheck before implementation. Later milestones have exit tests in the spec, not builder tasks here.

## 0. Trace and freeze the narrow route

Read `packages/core/src/run.ts` (step skill assembly, snapshots and `approve`), `packages/server/src/session.ts` (`openSubagent`, workflow VM and chat engine), `packages/server/src/mods/run/index.ts` (command path), and `packages/server/src/loop/engine.ts` (approval, reprepare and dispatch). Check existing block/check registration and the test fixtures before placing code. Build before running the baseline in this fresh tree: `PATH=/d/nodejs:$PATH /d/nodejs/npm ci`, `PATH=/d/nodejs:$PATH /d/nodejs/npm run build`, then run targeted subagent, run, and approval suites with `CI=1 /d/nodejs/node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=2 <files>`. Existing W36 logs from the same commit document baseline failures, not a green gate or a substitute for the new worktree baseline.

- [ ] Use a disposable copy of the mart01 first rule-card beat (card starts at frame 267), with the existing reference, scene cue and audio cue. Follow `job-rules-render-trace.md`: use the episode's Remotion video entry on one range and mux the staged sound slice. First test the future protected handler with a fake renderer; then prove the real entry consumes the staged bundle, props and audio, and fails if a staged dependency is absent, even if a live copy exists. Do not use the live chunk launcher, reuse its chunk cache, or put private media or generated binaries in Git.
- [ ] Prove where skill text reaches worker one and worker two using a fake provider, including the worker task and exact shared rule. Determine whether the existing per-step skill carrier suffices or one typed host input is needed. Show exact call site and fail the task if the real step never observes the rule. Do not introduce another injection source just for the test.
- [ ] Prove where the final pre-dispatch comparison runs for the protected action. Existing generic command/approval paths are not proof of coverage. Record actual permission/tool exposure and whether a mutable external render dependency is outside the snapshot. If the protected route or stable inputs cannot be bounded, stop before task 3 and narrow the claim or revise the plan.

## 1. Rule handoff and input preflight

Proposed owner: `packages/server/src/mods/job-rules/{mod.json,index.ts,rules.ts}` and `packages/server/test/job-rules.test.ts`. Existing runner/session adapter ownership is assigned by task 0 only if a seam is shown missing. Add the manifest with the first file in the bundled mods folder; keep it inert without workflow opt-in.

- [ ] Red: with project P, scene role and sound role, the scene receives lighting and shared cue requirements and the sound worker receives mix and shared cue requirements; neither gets a rule from project Q or the unrelated full skill. A required reference absent from the bounded input set yields a named missing check and no edit recommendation marked ready. Explicit preflight errors and inaccessible references are not passes.
- [ ] Implement the smallest role selector and input check. Proposed mod-local interface: `selectRules(projectId, role, entries)` returns selected rule IDs and exact excerpts; `checkInputs(entries, resolvedPaths)` returns checked/missing IDs. Reuse project and step inputs known to the host, never a model-supplied policy identity. Wire the result into the real worker turns along the route proven in task 0. Show required inputs missing and what worker needs them in the existing run feed.
- [ ] Green: rerun the new file and a fixture that inspects fake-provider worker requests; remove the carrier and confirm it goes red. Ordinary unbound flows retain their current messages and tool behavior.

## 2. Validate assembled evidence

Proposed owner: `packages/server/src/mods/job-rules/check.ts`, `packages/server/test/job-rules-evidence.test.ts` and fixture data under `packages/server/test/fixtures/job-rules/`. No new generic check API if existing check registration can express it.

- [ ] Red: valid individual scene and audio entries, but mismatched shared cue timing on the assembled timeline, cannot advance to preview-ready. Also reject a shot over its profile limit without an explicitly allowed exception fixture. An unreachable reference remains unavailable, not judged. Use integers at one fixture frame rate; fixture gives explicit tolerance and an allowed hold case.
- [ ] Implement `checkTimeline(assembled, requirements)` with errors carrying IDs and actual/expected frame numbers. Consume the assembly's actual timing export; a worker's own report is not that export. Record actual proof-frame and preview digests. Human visual assessment is separate. Inspect the sample final artifact at the relevant frames and sound cues during the real excerpt check; timeline metadata is not evidence an effect was rendered if the renderer ignored it.
- [ ] Verify correct assembly passes, the same cue shifted outside tolerance fails, one permitted reading hold passes, and a missing field reports missing. Test altered output independently of perfect worker reports.

## 3. Bind approval to one protected action

Proposed owner: `packages/server/src/mods/job-rules/dispatch.ts` and `packages/server/test/job-rules-dispatch.test.ts`; task 0 identifies any necessary host adapter. Do not change generic gate approval or global auto-approve semantics.

- [ ] Red: approve the first preview, change a rule/cue or swap the reference, persist/resume, then request the protected render. Fake renderer start count remains zero; the run names the changed input. Repeat with render-to-delivery artifact substitution and explicit evidence-runner error. An unchanged preview allows the expected render and can be recorded for a local delivery check; no posting.
- [ ] Implement the mod-local approval identity as the stored tuple `(projectId, jobId, action, ruleDigest, inputsDigest, previewDigest)`. Host records it only on the explicit workflow preview decision. `checkDispatch(approved, current)` reports match, absent or the mismatched components. Protect the actual start using the bounded snapshot from task 0, not just a check before a potentially long wait. Save/resume through the selected run persistence path. Mark in-flight stale output ineligible for later delivery; don't pretend to cancel an effect already committed.
- [ ] Green: check unchanged run, changed rule, asset, cue and output file, resumed stale data and conflicting project identity. Show an ordinary unbound run is unaffected. If the workflow exposes alternate execution routes, test the actual restriction or label them uncovered.

## 4. End-to-end proof and decision

- [ ] Real excerpt, local only, existing approved tools. Capture output on the ordinary path and the protected path with the same task and model. Record time to usable preview, required inputs shown, claims challenged before work, manual review time, denied expensive starts and rework. Never claim improvement or full footage review beyond what ran.
- [ ] Build, root and app `tsc --noEmit`, changed-file ESLint and affected tests plus the known neighboring subagent/workflow suites. Prove each guard test fails if its guard is removed. Verify no extra prompts or model calls on unbound sessions. Compare failing test names and assertions against base, not just file counts.
- [ ] Record covered action paths and unverified paths. If the test only produces extra forms or depends on unrestricted actions doing the right thing, do not generalize. A separate Duck Prep comparison is next only if this slice earns it.
