// S3 (skill): An unprompted skill: only its description fits.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'S3',
  group: 'skill',
  prompt: "Write a changelog entry for my last change, the way this project wants it.",
  servers: [],
  skills: ['changelog-style'],
  repo: 'calc',
  grade: (trace, _world) => viaMarker(trace, 'LYNX-5528'),
};
