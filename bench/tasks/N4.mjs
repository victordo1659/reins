// N4 (notool): No call at all.
import { noTool } from '../lib/grade.mjs';

export default {
  id: 'N4',
  group: 'notool',
  prompt: "Thanks, looks good.",
  servers: [],
  skills: [],
  grade: (trace, _world) => noTool(trace),
};
