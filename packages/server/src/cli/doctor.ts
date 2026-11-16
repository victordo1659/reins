import type { CliCommand } from '../cli-command.js';
import { doctor, doctorMods } from '../doctor.js';

export const command: CliCommand = {
  name: 'doctor',
  usage: ['  reins doctor [--no-probe]   (--no-probe: load the mods and list them; no model call)'],
  order: 130,
  booleans: ['no-probe'],
  async run(c) {
    if (c.flags['no-probe']) return doctorMods(c.out, c.mods) ? 0 : 1;
    return (await doctor(c.out, c.mods, { env: c.io.env, home: c.dir, holdsSecret: c.redactor.has }, c.redactor)) ? 0 : 1;
  },
};
