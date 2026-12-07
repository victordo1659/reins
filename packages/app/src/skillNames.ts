// The pure parts of the step's `skills` field: the text is `a, b`; at most 5 names, each a skill name as the server reads it.
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const SKILLS_MAX = 5;

export const parseSkills = (v: string): string[] => v.split(',').map((s) => s.trim()).filter(Boolean);

export const removeSkill = (v: string, name: string): string => parseSkills(v).filter((n) => n !== name).join(', ');

/** The text with `name` added, or the words that refuse it. A name already there leaves the text as it is. */
export function addSkill(v: string, name: string): { text: string; error?: string } {
  const have = parseSkills(v);
  if (have.includes(name)) return { text: v };
  if (!SKILL_NAME.test(name)) return { text: v, error: 'A skill name has lowercase letters, digits and hyphens only.' };
  if (have.length >= SKILLS_MAX) return { text: v, error: `A step takes at most ${SKILLS_MAX} skills.` };
  return { text: [...have, name].join(', ') };
}

/** Up to 8 installed names not chosen yet that hold what was typed (all of them when nothing is typed); a name that starts with it comes first. */
export function suggestFor(installed: string[], have: string[], typed: string): string[] {
  const q = typed.trim().toLowerCase();
  const left = installed.filter((n) => !have.includes(n) && n.includes(q));
  return [...left.filter((n) => n.startsWith(q)), ...left.filter((n) => !n.startsWith(q))].slice(0, 8);
}
