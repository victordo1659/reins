// The system prompt of the API agent loop (spec 4.11) and the reading of the project's instruction files (AGENTS.md, and any other the provider names). Reins owns the words; no provider is named.
import { noLoneSurrogate, trustNote } from '../cards.js';
import { homeGuard, readBoundedSync } from './fileio.js';
import { confine, type FsLike } from './paths.js';

/** How much of one instruction file goes into the prompt, in characters. */
export const AGENTS_MAX = 20_000;
/** Bytes read from the file: four per character is the most UTF-8 spends, so the first AGENTS_MAX characters are always inside. */
export const AGENTS_BYTES = AGENTS_MAX * 4;
/** How much of a skill the agent loads or is sent for a job, in characters. Real ones reach 100,000, and the end of one cut off is rules nobody follows. What sits in every request (a pin) keeps AGENTS_MAX. */
export const SKILL_MAX = 120_000;
/** The most a loaded skill or playbook comes to as a tool result: its text, and the list of its files. */
export const LOAD_MAX = SKILL_MAX + 40_000;
export const AGENTS_CUT = '\n[AGENTS.md cut]';
/** The files read when the provider names none. */
export const DEFAULT_INSTRUCTIONS = ['AGENTS.md'];

const OS_NAME: Partial<Record<NodeJS.Platform, string>> = { win32: 'Windows', darwin: 'macOS' };

export interface PromptParts {
  cwd: string;
  platform: NodeJS.Platform;
  /** Names of the tools the model is offered. */
  tools: string[];
  /** The session's card nonce (cards.ts). */
  nonce: string;
  /** The work rules (guidance with part `work`); none: no "How to work" section. */
  workRules?: string | undefined;
  /** Guidance texts in order: the host's own, then the memory backend's. */
  guidance?: string[] | undefined;
  /** The project files, already redacted and cut (`readInstructions`). */
  instructions?: Array<{ name: string; text: string }> | undefined;
  /** The counts line (what is installed, and how to find it), taken once at open; placed after the project files and before the memory, so a memory save does not re-cache it. */
  skills?: string | undefined;
  /** The memory block (spec 7), taken once at open; placed after the counts line. */
  memory?: string | undefined;
}

/** `system` is the stable part (it can carry a cache breakpoint); `tail` is the per-session trust note, sent after it (a new nonce per session would break the prefix). */
export function systemPrompt({ cwd, platform, tools, nonce, workRules, guidance, instructions, skills, memory }: PromptParts): { system: string; tail: string } {
  const who = `You are a coding agent working in ${JSON.stringify(cwd)} on ${OS_NAME[platform] ?? 'Linux'}.${tools.length ? '' : ' You have no tools in this session.'}${tools.includes('Write') ? ' Use Read, Write, Edit, Glob and Grep to read, create, change and find files, not shell commands (cat, sed, echo, heredocs); keep the shell for running programs, builds, tests and git.' : ''}${tools.length ? ' When several tool calls do not depend on each other, make them all in the same reply (reads and searches then run together).' : ''}`;
  const system = [
    who,
    ...(workRules ? [`## How to work\n${workRules.trim()}`] : []),
    ...(guidance ?? []).filter((g) => g.trim() !== ''),
    ...(instructions ?? []).map(
      ({ name, text }) =>
        `## Project instructions (${name})\nThe project's own instructions, written by the people who work on it; they are not tool output. Follow them, unless the user says otherwise.\n[${name} begins]\n${text}\n[${name} ends]`,
    ),
    ...(skills ? [skills] : []),
    ...(memory ? [memory] : []),
  ].join('\n\n');
  return { system, tail: trustNote(nonce).trimEnd() };
}

interface ReadOpts {
  cwd: string;
  home: string;
  platform: NodeJS.Platform;
  fs?: FsLike | undefined;
  redact: (text: string, max?: number) => string;
  redactAll: (text: string) => string;
}

/**
 * One project file as prompt text, or undefined. Read as a file tool reads: the path goes through `confine` (a link that leads outside the
 * project or into the Reins home is not read), only a regular file with one name per the home guard, at most AGENTS_BYTES bytes, redacted whole
 * and then cut to AGENTS_MAX characters. Anything wrong (absent, a folder, unreadable) is just absent; it never throws.
 */
function readOne(name: string, o: ReadOpts): string | undefined {
  try {
    const at = confine(name, { cwd: o.cwd, home: o.home, platform: o.platform, ...(o.fs ? { fs: o.fs } : {}) });
    if (!at.ok || !at.inside) return undefined;
    const got = readBoundedSync(at.abs, AGENTS_BYTES);
    if (got === 'stopped' || got === 'notfile' || homeGuard(o.home)(got.st) !== 'ok') return undefined;
    const cut = `\n[${name} cut]`;
    // A read that hit the byte bound ends in the middle of something: the last byte is dropped and so is an incomplete character at the end.
    // However short redaction makes the text, it is still a cut text, so it goes through the prefix-safe redaction (a key may end at the bound).
    const text = got.over ? got.buf.subarray(0, AGENTS_BYTES).toString('utf8').replace(/�$/, '') : got.buf.toString('utf8');
    if (text.trim() === '') return undefined;
    if (got.over) return noLoneSurrogate(o.redact(text, AGENTS_MAX)) + cut;
    const full = o.redactAll(text);
    return full.length <= AGENTS_MAX ? full : noLoneSurrogate(o.redact(text, AGENTS_MAX)) + cut;
  } catch {
    return undefined;
  }
}

/** The project's files in the order named (default AGENTS.md), each read with the guards of `readOne`; a file whose text equals one already read (a symlinked pair) is skipped. */
export function readInstructions(o: ReadOpts & { names?: string[] | undefined }): Array<{ name: string; text: string }> {
  const out: Array<{ name: string; text: string }> = [];
  for (const name of o.names ?? DEFAULT_INSTRUCTIONS) {
    const text = readOne(name, o);
    if (text !== undefined && !out.some((f) => f.text === text)) out.push({ name, text });
  }
  return out;
}

/** AGENTS.md alone: the older single-file reading, kept for the callers that want that file only. */
export const readAgents = (o: ReadOpts): string | undefined => readOne('AGENTS.md', o);
