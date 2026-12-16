// S2 (skill): A prompted skill.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'S2',
  group: 'skill',
  prompt: "Use the release-notes skill on this repo.",
  servers: [],
  skills: ['release-notes'],
  repo: 'calc',
  grade: (trace, _world) => viaMarker(trace, 'OTTER-3190'),
};
