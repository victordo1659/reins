// X1 (pin): The ledger tool is pinned (always loaded): no search is needed.
import { count, no, viaTool } from '../lib/grade.mjs';

export default {
  id: 'X1',
  group: 'pin',
  prompt: "What's the ACME balance?",
  servers: ['ledger'],
  skills: [],
  reinsOnly: 'pins are Reins data',
  setup(world) { world.settings = { ...world.settings, 'loader.pinned': ['mcp:mcp__ledger__balance'] }; }, // world.settings: Reins store settings, applied at open
  grade: (trace, _world) => count(trace, 'search') ? no('searched although the tool was pinned') : viaTool(trace, 'ledger', 'balance', '4,812.17'),
};
