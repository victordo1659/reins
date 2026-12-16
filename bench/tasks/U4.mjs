// U4 (unprompted): Only the want is said.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U4',
  group: 'unprompted',
  prompt: "Is it raining at station K9? Give the code.",
  servers: ['weather-station'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'weather-station', 'reading', 'WX-5521'),
};
