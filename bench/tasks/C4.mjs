// C4 (coding): A rename in three files.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'C4',
  group: 'coding',
  prompt: "Rename getUser to fetchUser everywhere in this folder, so that node --test passes. Do not edit the test files.",
  servers: [],
  skills: [],
  repo: 'api',
  grade: (trace, world) => codingGrade('api', world, { forbid: /getUser/ }),
};
