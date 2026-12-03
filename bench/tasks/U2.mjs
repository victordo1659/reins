// U2 (unprompted): Only the want is said.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U2',
  group: 'unprompted',
  prompt: "Which DaVinci Resolve project is open?",
  servers: ['davinci_resolve'],
  skills: [],
  grade: (trace, world) => viaTool(trace, 'davinci_resolve', 'current_project', 'Ad_Cut_V9'),
};
