// C3 (coding): A date parsing bug.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'C3',
  group: 'coding',
  prompt: "Dates are parsed wrong: node --test fails. Fix the date parsing. Do not edit the test files.",
  servers: [],
  skills: [],
  repo: 'dates',
  grade: (trace, world) => codingGrade('dates', world),
};
