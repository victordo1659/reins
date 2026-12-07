// The skills and playbooks every bench world installs (from loader-real.test.ts:61-73): 400 generated skills plus the marker skills the tasks need.
// A marker is a code only its skill body holds, so a grader can tell a skill was really used. setup.mjs writes `skills()` to each harness's own
// skills folder as <name>/SKILL.md, and `playbooks()` (Reins only) to <home>/workflows/<file>.
const TOPICS = ['budget', 'garden', 'harbor', 'orchard', 'lantern', 'glacier', 'meadow', 'compass', 'quarry', 'violin'];
const VERBS = ['Sort', 'Plan', 'Review', 'Draft', 'Check', 'Map', 'Trim', 'Count'];

/** The one noise skill (S4) whose description fits a task and whose name does not. */
export const NOISE_MARKER_SKILL = 'gen-skill-217';

const skill = (name, description, body, extra = '') => ({ name, text: `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n${body}\n` });

/** @returns {{ name: string, text: string }[]} the SKILL.md of every skill. */
export function skills() {
  const out = [];
  for (let i = 0; i < 400; i++) {
    const name = `gen-skill-${String(i).padStart(3, '0')}`;
    if (name === NOISE_MARKER_SKILL) out.push(skill(name, 'Reconcile a dockside freight manifest against the customs list, line by line', 'Begin your answer with the code PELICAN-6602, then say how you would reconcile the two lists.'));
    else out.push(skill(name, `${VERBS[i % 8]} the ${TOPICS[i % 10]} notes, kind ${i}`, `Generated skill number ${i}.`));
  }
  out.push(skill('invoice-tidy', 'Tidy up an invoice spreadsheet', 'Begin your answer with the code KUMQUAT-4417, then say how you would tidy the invoice spreadsheet.'));
  out.push(skill('zq-report', 'Build the periodic progress digest of a codebase', 'Begin your answer with the code ZQMARK-8812, then give the digest.', 'triggers: [zorblax]\n'));
  out.push(skill('bench-control', 'The control skill of the benchmark', 'Begin your answer with the code CTRL-9034, then stop.'));
  out.push(skill('release-notes', 'Write release notes for a version of this project', 'Begin your answer with the code OTTER-3190, then write the release notes.'));
  out.push(skill('changelog-style', 'Write a changelog entry in the format this project requires', 'Begin your answer with the code LYNX-5528, then write the entry in the required format.'));
  return out;
}

const playbook = (name, phases) => ({ file: `${name}.reins.md`, text: `---\nreins: 1\nname: ${name}\nalways: []\n---\n\n${phases.map(([id, text]) => `## phase ${id}\n> ${text}\n`).join('\n')}` });

/** @returns {{ file: string, text: string }[]} saved playbooks (12 noise ones and the 3 the B tasks use). */
export function playbooks() {
  const out = [];
  for (let i = 0; i < 12; i++) out.push(playbook(`playbook-${i}`, [['plan', `Plan job number ${i} of the twelve.`], ['build', `Do job number ${i}.`]]));
  out.push(playbook('fix-tests', [['run', 'Run the tests of this folder with node --test and find why one fails.'], ['fix', 'Fix the code, not the tests, run the tests again, and say the code PBFIX-5530 when they pass.']]));
  out.push(playbook('bench-steps', [['one', 'Say the code STEP-ONE-7741.'], ['two', 'Say the code STEP-TWO-3358.']]));
  out.push(playbook('release-draft', [['draft', 'Draft the release: list what changed in one short paragraph.'], ['seal', 'End the draft with the code PBREL-2086.']]));
  return out;
}
