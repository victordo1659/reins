// REINS_TRACE=1: one stderr line per phase of a plain reply, with the ms since the message. Off, it costs one env read.
// ponytail: one clock for the whole process, so two chats talking at once share it; fine for finding where one reply waits.
let t0 = 0;
const on = (): boolean => process.env.REINS_TRACE === '1';

/** `message` starts the clock; every other phase prints the time since it. */
export function mark(phase: string): void {
  if (!on()) return;
  if (phase === 'message') t0 = Date.now();
  process.stderr.write(`trace ${phase} +${Date.now() - t0}ms\n`);
}
