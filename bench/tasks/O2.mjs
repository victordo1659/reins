// O2 (output): The same dump: an exact count (31 lines start with WARN).
import { no, text, viaTool } from '../lib/grade.mjs';

export default {
  id: 'O2',
  group: 'output',
  prompt: "Use the Build Logs tool to get the dump. How many lines start with WARN? Give the number.",
  servers: ['build-logs'],
  skills: [],
  grade: (trace, _world) => /(^|\D)31(\D|$)/.test(text(trace)) ? viaTool(trace, 'build-logs', 'dump', '31') : no('reply lacks the count 31'),
};
