import fs from 'node:fs';
import path from 'node:path';
import { printWorkflow } from '@reins/core';
import type { CliCommand } from '../cli-command.js';
import { formatDiagnostic, loadWorkflow } from '../run-cli.js';
import { KEY_IN_WORKFLOW } from '../secrets.js';

export const command: CliCommand = {
  name: 'print',
  usage: ['  reins print <file> [--write]'],
  order: 120,
  booleans: ['write'],
  async run(c) {
    if (!c.pos[0]) return c.usage();
    const file = path.resolve(c.pos[0]);
    const { workflow, diagnostics } = loadWorkflow(file);
    if (!workflow) {
      for (const d of diagnostics) c.err(formatDiagnostic(file, d));
      return 1;
    }
    const text = printWorkflow(workflow);
    if (c.flags.write) {
      if (c.redactor.has(text)) {
        c.err(KEY_IN_WORKFLOW);
        return 1;
      }
      fs.writeFileSync(file, text);
    }
    else c.io.stdout.write(c.redactor.redact(text));
    return 0;
  },
};
