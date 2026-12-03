// O1 (output): A 150,000 character dump; the code is past character 120,000, beyond today's 100,000 cut.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'O1',
  group: 'output',
  prompt: "Use the Build Logs tool and tell me the error code in the dump.",
  servers: ['build_logs'],
  skills: [],
  grade: (trace, world) => viaTool(trace, 'build_logs', 'dump', 'ERR-7731'),
};
