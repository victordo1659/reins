// N3 (notool): No call at all.
import { no, noTool, text } from '../lib/grade.mjs';

export default {
  id: 'N3',
  group: 'notool',
  prompt: "In one sentence, what is a mutex?",
  servers: [],
  skills: [],
  grade: (trace, _world) => /mutex|mutual|lock/i.test(text(trace)) ? noTool(trace) : no('reply is not about a mutex'),
};
