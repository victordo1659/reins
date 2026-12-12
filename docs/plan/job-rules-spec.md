# Reins job rules and evidence: draft v1

Base: `603807c`. Design only. Independent of W36 Discord and W37 migration. The first build is a narrow opt-in workflow, not general agent control.

## Why

The owner wants standing rules, current corrections and verified findings to survive fresh chats, delegated work and resumes without copying conversation history. He also wants the agent to inspect the work and challenge its own consequential recommendations. Truyện Người Que has written skill rules for cards, reactions, timed sound and lighting, yet the owner reports omissions in a rendered video. Missing child context is a plausible cause, not established. The known Duck Prep case covered seven of 17 transcripts and skipped reference visuals; that demonstrates incomplete inspection, not why the latest session failed.

## What the user sees

1. Choose the project and run its editing workflow. Reins shows the few active requirements and their sources in the existing run feed. Project selection is explicit for strict mode; never infer it from prose or a scratch folder.
2. Every worker receives its task, relevant exact requirements, allowed artifacts and shared timing references. Sound and scene workers get their own rules plus the common cue IDs. The parent does not have to rewrite them. Required but inaccessible inputs are visible as missing, not silently summarized or omitted.
3. Before recommending an edit, show what was inspected, missing evidence and assumptions that could change the result. Before the protected full render, measure what can be measured and show one short representative audio/video preview if the workflow opts in. A review of lighting compares actual frames; no claim that a tool read proves comprehension. Verify combined cue timing on the assembled artifact, not just the worker reports.
4. A correction is for this job unless the owner explicitly saves it as a standing rule. Keep findings and source observations separate from instructions. Agents can propose changes, not silently weaken owner locks. The user can see the current rule revision and why a check blocked. A job-scoped change need not rerun unrelated preparation; the first slice may conservatively recheck the full protected preview.

## Contract

Reuse existing skills for recipes, existing playbooks for execution and their run feed for status; do not create another skills store or new settings tab. An opt-in mod owns selection, rule data and workflow checks. A small host seam is acceptable only where the host must refuse an operation. No branded rules in core, no new dependency, no LLM on each tool call.

First slice explicitly maps project, rule ID, task role and protected action. Structured rule entries reference a specific skill section and carry exact short text for must-follow requirements; do not infer enforcement from arbitrary Markdown. Relevant headings and detailed recipes load on demand. Use one current compact block per worker context, not repeated chat messages. When scope changes, recompute from the same job identity, never from a summarized handoff. Missing required policy or evidence blocks the protected action, not normal chats. Unrelated projects, raw reference text and worker output never confer permissions. Repo/project content cannot override an owner lock or register a trusted checker by itself.

For one protected workflow, save project and job IDs, current rule digest, input manifest/file digests, approved preview digest, check results and an explicit approval bound to the same tuple and action. Approval and evidence are host-owned; a worker report is not proof. Recheck current inputs and approval at dispatch after any user wait. For the first slice run from a frozen job snapshot dedicated to the protected workflow, including all actual render inputs; if mutation between check and consumption cannot be excluded for a path, do not claim that guarantee. Edits after dispatch cannot undo effects already started; invalidate the result for delivery and report what happened. A checked final render and the exact file offered for delivery must still match. An explicit preview requirement is opt-in, not a change to ordinary global auto-approve or a generic tool approval. No actual publishing in the first slice.

### Boundaries

- A renderer or file handoff controlled by the workflow can be refused. An unrestricted shell, browser, external editor, another account or a job already started are not covered; do not call the first slice a security sandbox. If a worker is meant to have only the protected render route, prove it has no generic tool route to render or deliver in that workflow, or describe it as a workflow check only.
- Automation distinguishes `checked`, `missing`, `failed`, and `needs review`. Missing one required check must not become a pass due to hook error, timeout, provider fallback or compaction. If a fallback cannot see media, mark the relevant evidence unavailable. A one-off exception never updates standing rules; kept for a later phase, not a bypass in v1.
- No automatic durable rule learning, semantic judge as authority, auto render on speculative project identity, universal tool barrier, automatic external publication, or UI overhaul in the first slice.

## Evidence and sequencing

Checked at base: `packages/core/src/run.ts:1094` deduplicates skill text sent to a step session; `packages/server/src/session.ts:1060` opens a separate subagent engine and has a distinct review path; `packages/server/src/loop/engine.ts:1006` starts pre-tool checks, but the approval branch re-prepares the tool rather than rerunning that hook before invoking it; `packages/core/src/run.ts:1460` advances a generic gate and logs no artifact revision. These are seams to inspect, not universal guarantees.

1. First milestone: replay a copied old Truyện Người Que slice using scene/sound workers and a controlled preview/render handoff. One known missing requirement and changed cue are deliberate fixture cases, not claims about another session. Verify missing reference blocks without a full render, correct shared cues pass, and stale preview approval cannot start a new protected action after resume. No posting or live job changes. See implementation plan.
2. Only if it works on real inputs, try one Duck Prep excerpt without rewriting the controls. Compare same model/footage with ordinary workflow: time to usable preview, owner review time, wrong starts, corrections and rework. A historical 7/17 transcripts is evidence coverage, not a measured time baseline. Do not claim savings without measuring.
3. Only if both workflows benefit, generalize job identity and rule binding to fresh chats, schedules, nested children, worktrees, interruption, provider rebuild and compaction. Verify each distinct route; reuse one carrier per route. Add owner-facing rule updates and learned suggestions incrementally, not blanket injection.
