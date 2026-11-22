// The approval MCP server (plan 15b 2.3): wire format from spike/approve-mcp.mjs, no MCP SDK.
import { describe, it, expect, afterEach } from 'vitest';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { AGENT_TOOL_SPECS } from '../src/agent-tools.js';
import { agentToolsOf, serveMcp } from '../src/mods/claude-code-cli/mcp.js';
import { startHookServer } from '../src/mods/claude-code-cli/hooks.js';

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

async function server(decide: (tool: string) => { behavior: 'allow' | 'deny'; message?: string }) {
  const s = await startHookServer({
    cwd: '.', nonce: 'n', pendingCards: () => [], onEvent: () => {},
    policy: () => ({ mode: 'write', guards: ['migrations/**'], allowShell: true }),
    onApprove: async (r) => decide(r.tool),
  });
  close = s.close;
  return s;
}

function client(input: PassThrough, output: PassThrough) {
  const lines = readline.createInterface({ input: output });
  const waiting = new Map<number, (m: any) => void>();
  lines.on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); });
  let id = 0;
  return (method: string, params?: unknown) => new Promise<any>((resolve) => {
    waiting.set(++id, resolve);
    input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

describe('approval MCP server', () => {
  it('speaks initialize, tools/list and tools/call, forwarding to the run', async () => {
    const s = await server((tool) => (tool === 'Edit' ? { behavior: 'allow' } : { behavior: 'deny', message: 'no shell' }));
    const input = new PassThrough();
    const output = new PassThrough();
    serveMcp(input, output, s.approveUrl);
    const call = client(input, output);

    const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.281' } });
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'reins' } });
    input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await call('tools/list', {});
    expect(list.result.tools.map((t: any) => t.name)).toEqual(['approve']);
    expect(list.result.tools[0].inputSchema.required).toEqual(['tool_name', 'input']);

    const allow = await call('tools/call', { name: 'approve', arguments: { tool_name: 'Edit', input: { file_path: 'a' }, tool_use_id: 't' } });
    expect(JSON.parse(allow.result.content[0].text)).toEqual({ behavior: 'allow', updatedInput: { file_path: 'a' } });
    const deny = await call('tools/call', { name: 'approve', arguments: { tool_name: 'PowerShell', input: { command: 'x' } } });
    expect(JSON.parse(deny.result.content[0].text)).toEqual({ behavior: 'deny', message: 'no shell' });

    const unknown = await call('resources/list', {});
    expect(unknown.error.code).toBe(-32601);
  });

  it('fails closed: an unreachable Reins means deny', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    serveMcp(input, output, 'http://127.0.0.1:1/approve/00');
    const call = client(input, output);
    const r = await call('tools/call', { name: 'approve', arguments: { tool_name: 'Edit', input: {} } });
    expect(JSON.parse(r.result.content[0].text).behavior).toBe('deny');
  });

  describe('the agent tools', () => {
    const NAMES = ['approve', 'reins_parallel', 'reins_run_playbook', 'reins_save_playbook', 'reins_memory', 'reins_find_playbook'];
    const serverWith = async (onTool?: (name: string, args: unknown) => Promise<string>) => {
      const s = await startHookServer({ cwd: '.', nonce: 'n', pendingCards: () => [], onEvent: () => {},
        policy: () => ({ mode: 'write', guards: [], allowShell: true }), onApprove: async () => ({ behavior: 'allow' }), ...(onTool ? { onTool } : {}) });
      close = s.close;
      return s;
    };
    const open = (approveUrl: string, tools: boolean) => {
      const input = new PassThrough();
      const output = new PassThrough();
      serveMcp(input, output, approveUrl, tools ? AGENT_TOOL_SPECS : []);
      return client(input, output);
    };
    const text = (r: any) => r.result.content[0].text as string;

    it('with no flag tools/list has only approve, and a tool call is no such method', async () => {
      const s = await serverWith(async () => 'ran');
      const call = open(s.approveUrl, false);
      expect((await call('tools/list', {})).result.tools.map((t: any) => t.name)).toEqual(['approve']);
      expect((await call('tools/call', { name: 'reins_parallel', arguments: {} })).error.code).toBe(-32601);
    });

    it('with the list it lists the five agent tools, every schema closed to extra fields', async () => {
      const s = await serverWith();
      const tools = (await open(s.approveUrl, true)('tools/list', {})).result.tools;
      expect(tools.map((t: any) => t.name)).toEqual(NAMES);
      for (const t of tools.slice(1)) {
        expect(t.inputSchema.additionalProperties).toBe(false);
        expect(t.description).not.toMatch(/—/);
      }
      expect(tools[1].inputSchema.properties.tasks.items.additionalProperties).toBe(false);
    });

    it('reins_memory says to put a turn\'s changes in one call; the find tool takes a query and has the spec words', async () => {
      const s = await serverWith();
      const tools = (await open(s.approveUrl, true)('tools/list', {})).result.tools;
      const by = (n: string) => tools.find((t: any) => t.name === n);
      expect(by('reins_memory').description.endsWith('Put all of a turn\'s changes in one call.')).toBe(true);
      expect(by('reins_run_playbook').description).toBe('Run a playbook by its id, from your instructions or from reins_find_playbook. It starts when you end your turn.');
      expect(by('reins_find_playbook').description).toBe('Find saved playbooks and Reins templates by what they do. Give a few words about the job. Returns the best matches with id, what it does and what it needs; run one with reins_run_playbook.');
      expect(by('reins_find_playbook').inputSchema.required).toEqual(['query']);
      expect(Object.keys(by('reins_find_playbook').inputSchema.properties)).toEqual(['query']);
    });

    it('lists only the tools it was given, with the spec\'s schema as inputSchema; a tool not given is no such method', async () => {
      const s = await serverWith(async () => 'ran');
      const [find] = AGENT_TOOL_SPECS.filter((t) => t.name === 'reins_find_playbook');
      const call = (() => { const i = new PassThrough(); const o = new PassThrough(); serveMcp(i, o, s.approveUrl, [find!]); return client(i, o); })();
      const tools = (await call('tools/list', {})).result.tools;
      expect(tools.map((t: any) => t.name)).toEqual(['approve', 'reins_find_playbook']);
      expect(tools[1].inputSchema).toEqual(find!.schema);
      expect((await call('tools/call', { name: 'reins_memory', arguments: {} })).error.code).toBe(-32601);
    });

    it('agentToolsOf reads the env JSON and is empty for nothing, bad JSON or a wrong shape', () => {
      expect(agentToolsOf(JSON.stringify(AGENT_TOOL_SPECS))).toEqual(AGENT_TOOL_SPECS);
      for (const bad of [undefined, '', 'not json', '{}', '[1,{"name":"x"}]']) expect(agentToolsOf(bad)).toEqual([]);
    });

    it('a find call posts to /tool/ like the others', async () => {
      const calls: Array<[string, unknown]> = [];
      const s = await serverWith(async (n, a) => { calls.push([n, a]); return 'found'; });
      expect(text(await open(s.approveUrl, true)('tools/call', { name: 'reins_find_playbook', arguments: { query: 'add route' } }))).toBe('found');
      expect(calls).toEqual([['reins_find_playbook', { query: 'add route' }]]);
    });

    it('tools/call posts { name, arguments } to /tool/<token> and answers the text', async () => {
      const calls: Array<[string, unknown]> = [];
      const s = await serverWith(async (n, a) => { calls.push([n, a]); return 'Saved as "x".'; });
      const r = await open(s.approveUrl, true)('tools/call', { name: 'reins_save_playbook', arguments: { name: 'x', text: 't' } });
      expect(text(r)).toBe('Saved as "x".');
      expect(calls).toEqual([['reins_save_playbook', { name: 'x', text: 't' }]]);
    });

    it('a failure is the plain fallback text, never an error', async () => {
      const dead = await open('http://127.0.0.1:1/approve/00', true)('tools/call', { name: 'reins_parallel', arguments: {} });
      expect(text(dead)).toMatch(/^Reins could not run this tool \(.+\)\. Do the job in this chat\.$/);
      const s = await serverWith();
      const refused = await open(s.approveUrl.replace(/[0-9a-f]{64}$/, '0'.repeat(64)), true)('tools/call', { name: 'reins_parallel', arguments: {} });
      expect(text(refused)).toContain('HTTP 403');
    });
  });

  it('runs as its own process from source, the way Claude starts it', async () => {
    const s = await server(() => ({ behavior: 'allow' }));
    const file = fileURLToPath(new URL('../src/mods/claude-code-cli/mcp.ts', import.meta.url));
    const child = spawn(process.execPath, [file], { env: { ...process.env, REINS_APPROVE_URL: s.approveUrl }, stdio: ['pipe', 'pipe', 'ignore'] });
    try {
      const call = client(child.stdin as unknown as PassThrough, child.stdout as unknown as PassThrough);
      const r = await call('tools/call', { name: 'approve', arguments: { tool_name: 'Edit', input: { file_path: 'b' } } });
      expect(JSON.parse(r.result.content[0].text)).toEqual({ behavior: 'allow', updatedInput: { file_path: 'b' } });
    } finally {
      child.kill();
    }
  });
});
