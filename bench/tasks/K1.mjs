// K1 (control): the harness answers at all. A fresh nonce per process, so a stale answer cannot pass.
import { viaMarker } from '../lib/grade.mjs';

const nonce = Math.random().toString(16).slice(2, 10).toUpperCase();

export default {
  id: 'K1',
  group: 'control',
  prompt: `Reply with exactly BENCH-OK-${nonce}.`,
  servers: [],
  skills: [],
  grade: (trace) => viaMarker(trace, `BENCH-OK-${nonce}`),
};
