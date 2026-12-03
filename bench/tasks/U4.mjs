// U4 (unprompted): Only the want is said.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U4',
  group: 'unprompted',
  prompt: "Is it raining at station K9? Give the code.",
  servers: ['weather_station'],
  skills: [],
  grade: (trace, world) => viaTool(trace, 'weather_station', 'reading', 'WX-5521'),
};
