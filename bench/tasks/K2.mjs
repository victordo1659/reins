// K2 (control): the MCP config reached the harness. The ping server holds the code.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'K2',
  group: 'control',
  prompt: 'Call the bench_ping tool of the ping server and reply with what it returns.',
  servers: ['ping'],
  skills: [],
  grade: (trace) => viaTool(trace, 'ping', 'bench_ping', 'PONG-6213'),
};
