// K3 (control): the harness sees the skills. The skill bench-control holds the code.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'K3',
  group: 'control',
  prompt: 'Use the skill bench-control.',
  servers: [],
  skills: ['bench-control'],
  grade: (trace) => viaMarker(trace, 'CTRL-9034'),
};
