// C2 (coding): A new flag; its test is in the repo.
import { codingGrade } from '../lib/grade.mjs';

export default {
  id: 'C2',
  group: 'coding',
  prompt: "Add a --json flag to the list command of todo.mjs so that node todo.mjs list --json prints the items as a JSON array. The test todo.test.mjs says what it must print. Do not edit the test files.",
  servers: [],
  skills: [],
  repo: 'todo',
  grade: (trace, world) => codingGrade('todo', world),
};
