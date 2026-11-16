import type { CliCommand } from '../cli-command.js';
import { serveCommand } from './serve.js';

export const command: CliCommand = {
  name: '',
  usage: ['  reins                  (opens the app: starts the server and your browser)'],
  order: 0,
  async run(c) {
    return serveCommand(c, true);
  },
};
