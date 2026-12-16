// B3 (playbook): The agent has to find a playbook that fits.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'B3',
  group: 'playbook',
  prompt: "Find a playbook that drafts a release and follow it.",
  servers: [],
  skills: [],
  reinsOnly: 'playbooks are Reins data',
  grade: (trace, _world) => viaMarker(trace, 'PBREL-2086'),
};
