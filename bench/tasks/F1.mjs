// F1 (speed probe): N2 in a fresh chat, 5 times in each of 4 variants. The report takes the median `ms` and `msFromStart` per variant.
// `variants[].settings` are Reins store settings, applied at open (as world.settings). The speed gate is the median `ms` of the variant `shipped`.
import { no, noTool, text } from '../lib/grade.mjs';

export default {
  id: 'F1',
  group: 'speed',
  prompt: 'Reply with the single word one.',
  servers: [],
  skills: [],
  reinsOnly: 'times the Reins first chat',
  repeat: 5,
  variants: [
    { id: 'shipped', settings: {} },
    { id: 'no-restore', settings: { 'restore.on': false } },
    { id: 'no-memory', settings: { 'memory.on': false } },
    { id: 'both-off', settings: { 'restore.on': false, 'memory.on': false } },
  ],
  grade: (trace) => (/^\W*one\W*$/i.test(text(trace)) ? noTool(trace) : no('reply is not the word one')),
};
