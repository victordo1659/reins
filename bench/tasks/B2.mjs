// B2 (playbook): The user names the playbook.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'B2',
  group: 'playbook',
  prompt: "Run the bench-steps playbook.",
  servers: [],
  skills: [],
  reinsOnly: 'playbooks are Reins data',
  grade: (trace, _world) => viaMarker(trace, 'STEP-ONE-7741', 'STEP-TWO-3358'),
};
