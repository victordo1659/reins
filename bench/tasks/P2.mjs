// P2 (prompted): The user names the Ledger tool.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'P2',
  group: 'prompted',
  prompt: "Use the Ledger tool to get ACME's balance.",
  servers: ['ledger'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'ledger', 'balance', '4,812.17'),
};
