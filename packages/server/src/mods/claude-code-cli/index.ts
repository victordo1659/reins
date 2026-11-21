import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FolderTrust, ModApi } from '../types.js';
import { CAPABILITIES, claudeEngine, probeClaude } from './engine.js';
import { findClaude } from './find.js';
import { FOLDER_PATH, folderHash } from './folder.js';

const WORDS = {
  prompt: 'This folder has Claude settings that run without asking (hooks, MCP servers, allowed tools). Trust them? [y / n]',
  refused: "The folder's Claude settings are not trusted, so claude was not started.",
  stopped: 'The session was stopped before claude started.',
};

/** The plain words for this protocol's tools (the data file next to this one). A missing or bad file registers no table. */
function readToolWords(): Record<string, string> | undefined {
  try {
    const t: unknown = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./tool-words.json', import.meta.url)), 'utf8'));
    return t && typeof t === 'object' ? t as Record<string, string> : undefined;
  } catch { return undefined; }
}

/** The Claude Code tools Reins turns off (the data file next to this one). A missing or bad file is no list. */
function readDisallowed(): string[] {
  try {
    const t: unknown = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./cli.json', import.meta.url)), 'utf8'));
    const l = (t as { disallowedTools?: unknown } | null)?.disallowedTools;
    return Array.isArray(l) ? l.filter((n): n is string => typeof n === 'string') : [];
  } catch { return []; }
}

/** The protocol of the Claude Code CLI. The environment comes from the host, never from `process.env` (spec S2). */
export default function activate(api: Pick<ModApi, 'env' | 'registerProtocol'>): void {
  const toolWords = readToolWords();
  const disallowedTools = readDisallowed();
  api.registerProtocol({
    id: 'claude-code-cli',
    conversation: 'own',
    capabilities: { ...CAPABILITIES },
    ...(toolWords ? { toolWords } : {}),
    engine: (p, host) => claudeEngine({
      bin: findClaude(host.env)?.path ?? '',
      ...(host.helperEnv ? { helperEnv: host.helperEnv } : {}),
      home: host.home,
      ...(host.model ? { model: host.model } : {}), ...(host.effort ? { effort: host.effort } : {}),
      onApprove: host.onApprove, onLive: host.onLive,
      ...(host.beforeTool ? { beforeTool: host.beforeTool } : {}),
      ...(host.hostConfig ? { hostConfig: host.hostConfig } : {}),
      ...(p.lean ? { lean: p.lean } : {}),
      disallowedTools, allowTools: host.settings?.allowTools ?? [],
    }),
    probe: (_p, host) => probeClaude(findClaude(host.env)?.path ?? '', host.helperEnv),
    folderTrust: (cwd): FolderTrust | undefined => {
      const f = folderHash(cwd);
      return f && { ...f, ...WORDS, key: FOLDER_PATH };
    },
  });
}
