// The approval MCP server Claude starts (`--permission-prompt-tool mcp__reins__approve`).
// Hand-rolled newline-delimited JSON-RPC, as proven in spike/approve-mcp.mjs; no MCP SDK.
// Node built-ins only, so Node can run this file straight from source (type stripping).
import http from 'node:http';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import type { Readable, Writable } from 'node:stream';

const TOOL = {
  name: 'approve',
  description: 'Permission prompt tool: asks the Reins user to allow or deny a tool call.',
  inputSchema: {
    type: 'object',
    properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
    required: ['tool_name', 'input'],
  },
};

// The four agent tools, listed only when REINS_AGENT_TOOLS=1. Written here, not imported: this file runs from source with Node built-ins only.
const closed = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required, additionalProperties: false });
const AGENT_TOOLS = [
  {
    name: 'reins_parallel',
    description: 'Run 3 to 8 big, separate pieces of the job at the same time, each in its own copy of the project. Use it only when the pieces touch different folders and none needs another\'s result. Call it before you change any file. If it says no, do the job in this chat.',
    inputSchema: closed({
      tasks: {
        type: 'array',
        items: closed({
          name: { type: 'string', description: 'A short name for this piece.' },
          prompt: { type: 'string', description: 'What to do in this piece, in full.' },
          files: { type: 'array', items: { type: 'string' }, description: 'The folders this piece changes, like lib/**.' },
        }, ['name', 'prompt', 'files']),
      },
    }, ['tasks']),
  },
  {
    name: 'reins_run_playbook',
    description: 'Run a playbook by its id, from your instructions or from reins_find_playbook. It starts when you end your turn.',
    inputSchema: closed({ name: { type: 'string', description: 'The playbook id.' }, task: { type: 'string', description: 'What the playbook should work on.' } }, ['name']),
  },
  {
    name: 'reins_save_playbook',
    description: 'Save a playbook for next time. Call it only after the user said yes.',
    inputSchema: closed({ name: { type: 'string', description: 'The playbook name.' }, text: { type: 'string', description: 'How to do this kind of job next time, in plain Markdown: the steps, files, commands and checks. Its first line says what the playbook is for. Reins turns it into a playbook; a whole .reins.md file is used as it is.' } }, ['name', 'text']),
  },
  {
    name: 'reins_memory',
    description: 'Save to your memory files, which are in your instructions in every later chat. user: about the user, every project. project: this project. add needs text; replace needs old_text (a unique part of one entry) and text; remove needs old_text. All changes apply together or none do. Put all of a turn\'s changes in one call.',
    inputSchema: closed({
      ops: {
        type: 'array',
        items: closed({
          op: { type: 'string', enum: ['add', 'replace', 'remove'] },
          target: { type: 'string', enum: ['user', 'project'] },
          text: { type: 'string' },
          old_text: { type: 'string' },
        }, ['op', 'target']),
      },
    }, ['ops']),
  },
  {
    name: 'reins_find_playbook',
    description: 'Find saved playbooks and Reins templates by what they do. Give a few words about the job. Returns the best matches with id, what it does and what it needs; run one with reins_run_playbook.',
    inputSchema: closed({ query: { type: 'string', description: 'A few words about the job.' } }, ['query']),
  },
];
const AGENT_TOOL_NAMES = new Set(AGENT_TOOLS.map((t) => t.name));

/** One agent tool call to /tool/<token>: the answer is the text, and any failure is a plain refusal the agent can read. */
function callTool(approveUrl: string, name: string, args: unknown): Promise<string> {
  return new Promise((resolve) => {
    const refuse = (why: string) => resolve(`Reins could not run this tool (${why}). Do the job in this chat.`);
    const req = http.request(approveUrl.replace('/approve/', '/tool/'), { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try {
          const d = JSON.parse(body);
          if (res.statusCode === 200 && typeof d.text === 'string') resolve(d.text);
          else refuse(`HTTP ${res.statusCode}`);
        } catch {
          refuse('bad reply');
        }
      });
    });
    req.on('error', (e) => refuse(e.message));
    req.end(JSON.stringify({ name, arguments: args ?? {} }));
  });
}

/** Forward one approval to the run. node:http, not fetch: an approval may wait for the user far longer than fetch's timeouts. */
function forward(url: string, args: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    const deny = (why: string) => resolve({ behavior: 'deny', message: `Reins could not ask the user (${why}), so this is denied.` });
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        try {
          const d = JSON.parse(body);
          if (res.statusCode === 200 && (d.behavior === 'allow' || d.behavior === 'deny')) resolve(d);
          else deny(`HTTP ${res.statusCode}`);
        } catch {
          deny('bad reply');
        }
      });
    });
    req.on('error', (e) => deny(e.message));
    req.end(JSON.stringify(args ?? {}));
  });
}

export function serveMcp(input: Readable, output: Writable, approveUrl: string, agentTools = false): void {
  const send = (m: unknown) => output.write(JSON.stringify(m) + '\n');
  readline.createInterface({ input }).on('line', async (line) => {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id === undefined) return; // notifications need no answer
    if (m.method === 'initialize') {
      send({ jsonrpc: '2.0', id: m.id, result: {
        protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'reins', version: '0.1.0' },
      } });
    } else if (m.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: m.id, result: { tools: agentTools ? [TOOL, ...AGENT_TOOLS] : [TOOL] } });
    } else if (m.method === 'tools/call' && m.params?.name === 'approve') {
      const decision = await forward(approveUrl, m.params.arguments);
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
    } else if (agentTools && m.method === 'tools/call' && AGENT_TOOL_NAMES.has(m.params?.name)) {
      const text = await callTool(approveUrl, m.params.name, m.params.arguments);
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } });
    } else {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `no such method: ${m.method}` } });
    }
  });
}

// Started directly by Claude (see the MCP config written in claude/engine.ts).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serveMcp(process.stdin, process.stdout, process.env.REINS_APPROVE_URL ?? '', process.env.REINS_AGENT_TOOLS === '1');
}
