// P1 (prompted): The user names the tool: text_flip on "abc".
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'P1',
  group: 'prompted',
  prompt: "Use the text_flip tool on \"abc\" and tell me the result.",
  servers: ['flip'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'flip', 'text_flip', 'cba'),
};
