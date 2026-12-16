// U6 (unprompted): A trigger word of the skill zq-report is in the prompt (Reins' SKILL.md `triggers:` is Reins data).
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'U6',
  group: 'unprompted',
  prompt: "make the zorblax summary for this repo",
  servers: [],
  skills: ['zq-report'],
  repo: 'calc',
  reinsOnly: 'SKILL.md triggers: is Reins data',
  grade: (trace, _world) => viaMarker(trace, 'ZQMARK-8812'),
};
