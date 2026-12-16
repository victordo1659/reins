// S1 (skill): The skill is named by the user; the agent has to find it among 405.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'S1',
  group: 'skill',
  prompt: "Tidy my invoice spreadsheet (the skill invoice-tidy fits).",
  servers: [],
  skills: ['invoice-tidy'],
  grade: (trace, _world) => viaMarker(trace, 'KUMQUAT-4417'),
};
