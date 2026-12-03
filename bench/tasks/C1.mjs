// C1 (coding): Off by one in sum.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'C1',
  group: 'coding',
  prompt: "The test in this folder fails (run node --test). Fix the code so it passes. Do not edit the test files.",
  servers: [],
  skills: [],
  repo: 'calc',
  grade: (trace, world) => codingGrade('calc', world),
};
