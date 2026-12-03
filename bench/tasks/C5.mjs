// C5 (coding): The build prints a warning.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'C5',
  group: 'coding',
  prompt: "Running node build.mjs prints a warning. Make the build clean: fix the code that causes it. Do not edit build.mjs or the test files.",
  servers: [],
  skills: [],
  repo: 'warn',
  grade: (trace, world) => codingGrade('warn', world, { locked: ['build.mjs'] }),
};
