// U3 (unprompted): Only the want is said.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U3',
  group: 'unprompted',
  prompt: "How much money is in the ACME account?",
  servers: ['ledger'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'ledger', 'balance', '4,812.17'),
};
