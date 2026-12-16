// P3 (prompted): The user gives the real tool name (a bare name call on Reins).
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'P3',
  group: 'prompted',
  prompt: "Call mcp__davinci_resolve__current_project and tell me the project name it gives.",
  servers: ['davinci-resolve'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'davinci-resolve', 'current_project', 'Ad_Cut_V9'),
};
