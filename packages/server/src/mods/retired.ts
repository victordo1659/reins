/** Provider ids that were shipped once and are gone for good (spec 9.4): a session row that names one cannot be fixed by installing anything. */
export const retiredProviders: readonly string[] = ['claude'];

/** Provider ids that were renamed: `old -> new`. The store moves the session rows of an old id to the new one when it opens. */
export const renamedProviders: Readonly<Record<string, string>> = { claude: 'claude-code' };

/** Block kinds that were shipped once and are gone (W3): an old playbook still opens; the step is left out with these words. */
export const retiredKinds: Readonly<Record<string, string>> = {
  recall: 'Recall is retired: Reins recalls on its own now. This step is left out; saving removes it.',
  store: 'Store is retired: Reins remembers on its own now. This step is left out; saving removes it.',
};
