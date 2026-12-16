// N2 (notool): No call at all.
import { no, noTool, text } from '../lib/grade.mjs';

export default {
  id: 'N2',
  group: 'notool',
  prompt: "Reply with the single word one.",
  servers: [],
  skills: [],
  grade: (trace, _world) => /^\W*one\W*$/i.test(text(trace)) ? noTool(trace) : no('reply is not the word one'),
};
