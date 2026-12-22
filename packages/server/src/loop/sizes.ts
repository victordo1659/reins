// REINS_SIZES=1 (W59): what the first request of a chat is made of, as `size ` lines of numbers and fixed words. Never a word of the person's: no
// path, file name, item name or text. scripts/prompt-sizes.mjs prints only lines of that shape.
import { AGENT_TOOL_SPECS } from '../agent-tools.js';
import { SOURCES } from '../finder.js';
import { systemPrompt, type PromptParts } from './system.js';
import { toolSpecs } from './tools.js';
import type { ModelRequest, Usage } from './types.js';

const line = (label: string, n: number, more = '') => `size ${label}: ${n} chars, ${Math.ceil(n / 4)} chars/4${more}`;

/** The counts line, the names block by kind, and the pinned texts, as session.ts joins them. `joins`: the blank lines between the three. */
function skillsLines(skills: string): { lines: string[]; joins: number } {
  const open = skills.indexOf('\n<installed>\n');
  let counts = '';
  let block = '';
  let pins = skills;
  if (open >= 0) {
    // The rule in front of <installed> is one paragraph.
    const gap = skills.lastIndexOf('\n\n', open);
    const start = gap < 0 ? 0 : gap + 2;
    const end = skills.indexOf('\n</installed>', open) + '\n</installed>'.length;
    counts = skills.slice(0, Math.max(gap, 0));
    block = skills.slice(start, end);
    pins = skills.slice(end + 2);
  } else if (skills.startsWith('Installed here: ')) {
    const [first = '', ...rest] = skills.split('\n\n');
    counts = first;
    pins = rest.join('\n\n');
  }
  // A head is a line that starts with `<group>:` or `<group> (`; any other line counts to the kind above it.
  const kinds = new Map<string, { chars: number; names: number }>();
  let group: string | undefined;
  for (const row of block.slice(block.indexOf('\n<installed>\n') + '\n<installed>\n'.length, block.lastIndexOf('\n</installed>')).split('\n')) {
    const head = SOURCES.find((s) => row.startsWith(`${s.group}:`) || row.startsWith(`${s.group} (`))?.group;
    group = head ?? group;
    if (group === undefined) continue;
    const at = kinds.get(group) ?? { chars: 0, names: 0 };
    const names = head ? (row.startsWith(`${head}:`) ? row.slice(head.length + 2) : '') : row.startsWith('mcp__') ? row.slice(row.indexOf(': ') + 2) : row;
    kinds.set(group, { chars: at.chars + row.length + 1, names: at.names + (names ? names.split(', ').length : 0) });
  }
  const rows = [...kinds.values()].reduce((n, k) => n + k.chars, 0);
  return {
    lines: [
      ...(counts ? [line('names counts line', counts.length)] : []),
      ...(block ? [line('names frame', block.length - rows), ...[...kinds].map(([g, k]) => line(`names ${g}`, k.chars, `, ${k.names} names`))] : []),
      ...(pins ? [line('pinned texts', pins.length)] : []),
    ],
    joins: 2 * Math.max([counts, block, pins].filter(Boolean).length - 1, 0),
  };
}

/** The lines for the system prompt (from its parts, not from the finished text: a project file can hold the same headings), the tools and the messages. */
export function sizeLines(parts: PromptParts, req: ModelRequest): string[] {
  const bare = { cwd: parts.cwd, platform: parts.platform, tools: parts.tools, nonce: parts.nonce };
  const first = systemPrompt(bare).system.length;
  /** What one part adds to the first line, without the blank line before it. */
  const only = (p: Partial<PromptParts>) => systemPrompt({ ...bare, ...p }).system.length - first - 2;
  const guidance = (parts.guidance ?? []).filter((g) => g.trim() !== '');
  const files = parts.instructions ?? [];
  const skills = parts.skills ? skillsLines(parts.skills) : undefined;
  const pieces = 1 + (parts.workRules ? 1 : 0) + guidance.length + files.length + (parts.skills ? 1 : 0) + (parts.memory ? 1 : 0);

  // Our own names are fixed words (a tool mod may not take one, an MCP tool has a prefix); any other name can be the person's.
  const ours = new Set([...toolSpecs(parts.platform), ...AGENT_TOOL_SPECS].map((t) => t.name));
  let other = 0;
  let allTools = 0;
  const tools = (req.tools ?? []).map(({ name, description, schema }) => {
    const n = JSON.stringify({ name, description, schema }).length;   // as sent: a spec's card words are not
    allTools += n;
    return line(`tool ${ours.has(name) ? name : ++other}`, n);
  });

  return [
    line('first line', first),
    ...(parts.workRules ? [line('work rules', only({ workRules: parts.workRules }))] : []),
    ...guidance.map((g, i) => line(`guidance ${i + 1}`, g.length)),
    ...files.map((f, i) => line(`project file ${i + 1}`, only({ instructions: [f] }))),
    ...(skills?.lines ?? []),
    ...(parts.memory ? [line('memory block', parts.memory.length)] : []),
    line('joins', 2 * (pieces - 1) + (skills?.joins ?? 0)),
    line('trust note', req.systemTail?.length ?? 0),
    ...tools,
    line('all tools', allTools),
    line('all messages', JSON.stringify(req.messages).length),
  ];
}

/** The whole body as the wire sent it. */
export const bodyLine = (body: string): string => {
  const n = Buffer.byteLength(body);
  return `size body sent: ${n} bytes, ${Math.ceil(n / 4)} bytes/4`;
};

/** The provider's own count of the prompt, against characters / 4 of the body sent. */
export function countLine(usage: Usage | undefined, bodyChars: number): string {
  if (!usage) return 'size provider count: unknown';
  const n = usage.input + usage.cacheRead + usage.cacheWrite;
  return `size provider count: ${n} tokens${bodyChars ? `, ${(n / Math.ceil(bodyChars / 4)).toFixed(2)} of chars/4` : ''}`;
}
