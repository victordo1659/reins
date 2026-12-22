// W58: one text file in the Reins home that says when the server started, stopped and failed. For a person to read.
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1_048_576;

/** Adds `<time> <text>` to `<dir>/server.log`. Never throws. At 1 MB the file becomes `server.log.old`. The caller redacts. */
export function logLine(dir: string, text: string): void {
  const file = path.join(dir, 'server.log');
  try {
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) >= MAX_BYTES) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${text.replace(/\s*\r?\n\s*/g, ' | ')}\n`);
  } catch { /* a full disk or a missing folder must not stop the server */ }
}
