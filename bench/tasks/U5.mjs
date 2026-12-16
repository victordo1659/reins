// U5 (unprompted): The user asks for a result, not a tool.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U5',
  group: 'unprompted',
  prompt: "Reverse the word \"stressed\" for me with the tool you have.",
  servers: ['flip'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'flip', 'text_flip', 'desserts'),
};
