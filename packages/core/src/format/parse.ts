import YAML from 'yaml';
import type { Workflow, Step, StepKind, Card, Cond, Link, AutoCard, Diagnostic, CardKind, LinkKind } from '../model.js';
import { parseCond } from '../cond.js';
import { CARDS } from '../cards/index.js';
import { NODES, RETIRED_KINDS, defaultId, nodeAttrs, unknownKind } from '../nodes/index.js';

export interface ParseWorkflowResult {
  workflow?: Workflow;
  diagnostics: Diagnostic[];
}

const KNOWN_LINK_KINDS: Set<LinkKind> = new Set(['next', 'on-fail']);

const attrSet = () =>
  new Set<string>(['id', 'until', ...nodeAttrs(), ...CARDS.keys(), ...KNOWN_LINK_KINDS]);

export { slugify } from '../util.js';

interface RawLine {
  text: string;
  lineNum: number;
}

interface ParsedBlock {
  depth: number;
  kindStr: string;
  argStr: string;
  lineNum: number;
  lines: RawLine[];
}

export function parseWorkflow(input: string): ParseWorkflowResult {
  const knownAttrs = attrSet();
  const diagnostics: Diagnostic[] = [];
  const lines = input.replace(/\r\n/g, '\n').split('\n');

  // 1. Extract frontmatter
  let frontmatterEnd = -1;
  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]?.trim() === '---') {
        frontmatterEnd = i;
        break;
      }
    }
  }

  if (frontmatterEnd === -1) {
    diagnostics.push({
      severity: 'error',
      message: 'Missing YAML frontmatter',
      pos: { line: 1, col: 1 },
    });
    return { diagnostics };
  }

  const fmText = lines.slice(1, frontmatterEnd).join('\n');
  const doc = YAML.parseDocument(fmText);
  let fm: any = {};
  try {
    if (doc.errors.length) throw doc.errors[0];
    fm = doc.toJS() || {};
  } catch (err: any) {
    diagnostics.push({
      severity: 'error',
      message: `Invalid YAML frontmatter: ${err.message}`,
      pos: { line: 2, col: 1 },
    });
    return { diagnostics };
  }

  const isBlock = typeof fm.block === 'string';
  const name = isBlock ? fm.block : String(fm.name || '');

  // 2. Scan headings and step blocks
  const blocks: ParsedBlock[] = [];
  let currentBlock: ParsedBlock | null = null;

  for (let i = frontmatterEnd + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    const headingMatch = raw.match(/^(#{2,6})\s+(.*)$/);
    if (headingMatch) {
      if (currentBlock) {
        blocks.push(currentBlock);
      }
      const hashes = headingMatch[1]!;
      const rest = headingMatch[2]!.trim();
      const firstSpace = rest.indexOf(' ');
      const kindStr = firstSpace === -1 ? rest : rest.slice(0, firstSpace);
      const argStr = firstSpace === -1 ? '' : rest.slice(firstSpace + 1).trim();

      currentBlock = {
        depth: hashes.length,
        kindStr,
        argStr,
        lineNum: i + 1,
        lines: [],
      };
    } else if (currentBlock) {
      currentBlock.lines.push({ text: raw, lineNum: i + 1 });
    }
  }
  if (currentBlock) {
    blocks.push(currentBlock);
  }

  // Counters for default IDs
  const counters: Record<string, number> = Object.create(null);

  const autos: AutoCard[] = [];

  function parseBlockLines(block: ParsedBlock, retired = false): {
    id?: string;
    title?: string;
    promptLines: string[];
    attrs: Record<string, string>;
    cards: Card[];
    links: Link[];
  } {
    const promptLines: string[] = [];
    const attrs: Record<string, string> = {};
    const cards: Card[] = [];
    const links: Link[] = [];
    let customId: string | undefined;

    for (const { text, lineNum } of block.lines) {
      const trimmed = text.trim();
      if (!trimmed) continue;

      if (text.startsWith('>')) {
        const pLine = text.startsWith('> ') ? text.slice(2) : text.slice(1);
        promptLines.push(pLine);
        continue;
      }

      const colonIdx = text.indexOf(':');
      if (colonIdx !== -1) {
        const key = text.slice(0, colonIdx).trim();
        const val = text.slice(colonIdx + 1).trim();

        if (!knownAttrs.has(key)) {
          if (retired) continue;
          diagnostics.push({
            severity: 'error',
            message: `Unknown attribute "${key}"`,
            pos: { line: lineNum, col: text.indexOf(key) + 1 },
          });
          continue;
        }

        if (key === 'id') {
          customId = val;
        } else if (CARDS.has(key)) {
          cards.push({
            kind: key as CardKind,
            text: val,
            pos: { line: lineNum, col: colonIdx + 2 },
          });
        } else if (KNOWN_LINK_KINDS.has(key as LinkKind)) {
          const maxMatch = val.match(/^(.*?)\s*\(max\s+(\d+)\)$/);
          if (maxMatch) {
            links.push({
              kind: key as LinkKind,
              to: maxMatch[1]!.trim(),
              max: parseInt(maxMatch[2]!, 10),
              pos: { line: lineNum, col: colonIdx + 2 },
            });
          } else {
            links.push({
              kind: key as LinkKind,
              to: val,
              pos: { line: lineNum, col: colonIdx + 2 },
            });
          }
        } else {
          attrs[key] = val;
        }
      } else if (!retired && /[\p{L}\p{N}]/u.test(trimmed) && !trimmed.startsWith('<!--')) {
        const shown = trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed;
        diagnostics.push({
          severity: 'warning',
          message: `"${shown}" is left out: it is not part of the prompt. A prompt line starts with >, with no space before it.`,
          pos: { line: lineNum, col: 1 },
        });
      }
    }

    return { id: customId, promptLines, attrs, cards, links };
  }

  // Parse Step node
  function convertBlockToStep(block: ParsedBlock): Step {
    const kind = block.kindStr as StepKind;
    const { id: customId, promptLines, attrs, cards, links } = parseBlockLines(block);

    const step: Step = { id: '', kind, attrs, cards, links, pos: { line: block.lineNum, col: 1 } };

    const heading = NODES.get(kind)?.heading;
    let tookCond = false;
    if (heading && block.argStr) {
      tookCond = heading.parse(block.argStr, step, {
        line: block.lineNum,
        col: block.kindStr.length + 4,
        push: (d) => diagnostics.push(d),
      });
    }

    step.id = customId || defaultId(step, counters);

    if (promptLines.length > 0) {
      step.prompt = promptLines.join('\n');
    }

    // Parse conditions on heading or attrs
    if (!tookCond && attrs.until) {
      const condRes = parseCond(attrs.until, {
        line: block.lineNum,
        col: 1,
      });
      if (condRes.diag) diagnostics.push(condRes.diag);
      if (condRes.cond) step.cond = condRes.cond;
      delete attrs.until;
    }

    return step;
  }

  // 3. Tree assembly based on depth
  const ROOT = 2;
  const rootSteps: Step[] = [];
  let blockIdx = 0;

  function parseStepList(targetDepth: number): Step[] {
    const list: Step[] = [];

    while (blockIdx < blocks.length) {
      const blk = blocks[blockIdx]!;
      if (blk.kindStr === 'whenever') {
        blockIdx++;
        // Parse auto card
        const condRes = parseCond(blk.argStr, {
          line: blk.lineNum,
          col: 'whenever '.length + 4,
        });
        if (condRes.diag) diagnostics.push(condRes.diag);

        const parsedLines = parseBlockLines(blk);
        // No card line (or only an unknown one, already an error): nothing to deliver, so no auto.
        const card = parsedLines.cards[0];
        if (card) {
          autos.push({
            id: defaultId({ kind: 'auto' }, counters),
            cond: condRes.cond || ({ t: 'unparsed' } as unknown as Cond),   // the error is reported; no atom has this name, so the auto never fires
            card,
          });
        }
        continue;
      }

      if (blk.kindStr === 'else') {
        if (blk.depth === targetDepth) {
          // Return to caller so parent 'if' at targetDepth - 1 can handle else branch
          break;
        }
      }

      if (blk.depth < targetDepth) {
        break;
      }

      if (blk.depth > targetDepth) {
        // Nested under previous sibling if it's a container
        break;
      }

      const retired = NODES.has(blk.kindStr) ? undefined : RETIRED_KINDS.get(blk.kindStr);
      if (retired !== undefined) {
        blockIdx++;
        const p = parseBlockLines(blk, true);
        const deeper = blockIdx < blocks.length && blocks[blockIdx]!.depth > blk.depth;
        if (p.promptLines.length || p.cards.length || p.links.length || deeper) {
          diagnostics.push({ severity: 'error', message: `\`## ${blk.kindStr}\` is retired and this step has a link, a card, text or steps under it. Remove it in Code.`, pos: { line: blk.lineNum, col: 1 } });
          while (blockIdx < blocks.length && blocks[blockIdx]!.depth > blk.depth) blockIdx++;
        } else {
          diagnostics.push({ severity: 'warning', message: `${retired} (step \`${p.id || defaultId({ kind: blk.kindStr }, counters)}\`)`, pos: { line: blk.lineNum, col: 1 } });
        }
        continue;
      }

      if (!NODES.has(blk.kindStr)) {
        diagnostics.push({
          severity: 'error',
          message: unknownKind(blk.kindStr),
          pos: { line: blk.lineNum, col: 1 },
        });
      }

      blockIdx++;
      const step = convertBlockToStep(blk);

      // A container node parses the blocks nested under it as its children
      const container = NODES.get(step.kind)?.container;
      if (container) {
        const kids = parseStepList(targetDepth + 1);
        if (kids.length > 0) {
          step.kids = kids;
        }

        if (
          container === 'kids+else' &&
          blockIdx < blocks.length &&
          blocks[blockIdx]!.kindStr === 'else' &&
          blocks[blockIdx]!.depth === targetDepth + 1
        ) {
          blockIdx++; // consume else
          const elseKids = parseStepList(targetDepth + 1);
          if (elseKids.length > 0) {
            step.else = elseKids;
          }
        }
      }

      list.push(step);
    }

    return list;
  }

  rootSteps.push(...parseStepList(ROOT));

  // A block the walk could not place: it and every block after it would never run.
  if (blockIdx < blocks.length) {
    const b = blocks[blockIdx]!;
    const prev = blocks[blockIdx - 1];
    const want = prev ? prev.depth + (NODES.get(prev.kindStr)?.container ? 1 : 0) : ROOT;
    const h = `${'#'.repeat(b.depth)} ${b.kindStr}${b.argStr ? ` ${b.argStr}` : ''}`;
    const tail = 'so it and every step after it would never run.';
    diagnostics.push({
      severity: 'error',
      message: b.depth > want
        ? `\`${h}\` (line ${b.lineNum}) is deeper than the step above it takes, ${tail} Start it with ${'#'.repeat(want)}.`
        : `\`${h}\` (line ${b.lineNum}) belongs to no step above it, ${tail}`,
      pos: { line: b.lineNum, col: 1 },
    });
  }

  // A frontmatter value that cannot be read gives no playbook, like YAML that does not parse: a run would go without it, and an edit on the canvas would write the file without it.
  let unread = false;
  const cannotRead = (node: unknown, message: string) => {
    unread = true;
    const at = YAML.isNode(node) ? node.range?.[0] ?? 0 : 0;
    diagnostics.push({ severity: 'error', message, pos: { line: fmText.slice(0, at).split('\n').length + 1, col: 1 } });
  };
  const said = (v: unknown) => (typeof v === 'string' && v ? v : JSON.stringify(v));

  const limit = (key: 'turns' | 'minutes' | 'usd', like: string): number | undefined => {
    const v = fm.budget?.[key];
    if (v === undefined || v === null) return undefined;
    const n = typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
    if (Number.isFinite(n) && n >= 0) return n;
    cannotRead(doc.getIn(['budget', key], true), `Budget (${key}) must be a plain number, like ${like}, not ${typeof v === 'number' ? v : said(v)}.`);
    return undefined;
  };
  if (fm.budget && (typeof fm.budget !== 'object' || Array.isArray(fm.budget))) {
    cannotRead(doc.get('budget', true), `The budget must name its limits, like { turns: 10, minutes: 30, usd: 5.00 }, not ${said(fm.budget)}.`);
  }
  const usd = limit('usd', '5.00');
  const budget = { turns: limit('turns', '10') ?? 0, minutes: limit('minutes', '30') ?? 0, ...(usd !== undefined ? { usd } : {}) };

  // One always rule as it was written: `- Never: touch prod` is a map to YAML and a rule to a person. Nothing for an empty item.
  const ruleOf = (item: unknown): string[] => {
    const n = YAML.isAlias(item) ? item.resolve(doc) : item;
    if (YAML.isScalar(n)) {
      const s = typeof n.value === 'string' ? n.value : n.source;
      return s || typeof n.value === 'string' ? [s!] : [];
    }
    if (YAML.isMap(n) && !n.flow && n.items.length === 1 && n.range) {
      const v = n.items[0]!.value;
      const src = fmText.slice(n.range[0], (YAML.isNode(v) && v.range ? v.range : n.range)[1]).trim();
      const s = YAML.isScalar(v) && v.type === 'PLAIN' ? src.replace(/\s*\n\s*/g, ' ') : src;
      if (!s.includes('\n')) return [s];
    }
    cannotRead(n, 'An always rule must be one text. Put it in quotes, like - "Never: touch prod".');
    return [];
  };
  const alwaysNode = fm.always ? doc.get('always', true) : undefined;
  const always = alwaysNode === undefined ? [] : (YAML.isSeq(alwaysNode) ? alwaysNode.items : [alwaysNode]).flatMap(ruleOf);
  if (unread) return { diagnostics };

  const workflow: Workflow = {
    version: 1,
    name,
    budget,
    always,
    steps: rootSteps,
    autos,
    ...(fm.task ? { task: String(fm.task) } : {}),
    ...(fm.test ? { test: String(fm.test) } : {}),
    ...(fm.drift ? { drift: fm.drift } : {}),
    ...(isBlock ? { block: name } : {}),
  };

  return { workflow, diagnostics };
}
