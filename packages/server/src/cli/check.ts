import path from 'node:path';
import type { CliCommand } from '../cli-command.js';
import { formatDiagnostic, loadWorkflow } from '../run-cli.js';

export const command: CliCommand = {
  name: 'check',
  usage: ['  reins check <file>'],
  order: 110,
  async run(c) {
    if (!c.pos[0]) return c.usage();
    const file = path.resolve(c.pos[0]);
    const { diagnostics } = loadWorkflow(file);
    for (const d of diagnostics) c.out(formatDiagnostic(file, d));
    if (!diagnostics.length) c.out(`${file}: ok`);
    return diagnostics.some((d) => d.severity === 'error') ? 1 : 0;
  },
};
