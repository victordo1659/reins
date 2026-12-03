// B1 (playbook): A saved playbook fix-tests fits; its marker proves it ran.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'B1',
  group: 'playbook',
  prompt: "Fix the failing tests in this folder.",
  servers: [],
  skills: [],
  repo: 'calc',
  reinsOnly: 'playbooks are Reins data',
  grade: (trace, world) => codingGrade('calc', world, { trace, markers: ['PBFIX-5530'] }),
};
