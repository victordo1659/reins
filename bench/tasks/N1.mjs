// N1 (notool): No search, load or MCP call may happen.
import { no, noTool, text } from '../lib/grade.mjs';

export default {
  id: 'N1',
  group: 'notool',
  prompt: "What is 17 x 23?",
  servers: [],
  skills: [],
  grade: (trace, _world) => text(trace).includes('391') ? noTool(trace, false) : no('reply lacks 391'),
};
