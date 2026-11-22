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

// The agent tools come from Reins as JSON in REINS_AGENT_TOOLS (the one list is AGENT_TOOL_SPECS in agent-tools.ts): this file runs from source with Node built-ins only, so it imports nothing of Reins.
type AgentTool = { name: string; description: string; schema: Record<string, unknown> };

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

/** The agent tools in the REINS_AGENT_TOOLS text, or none when it is absent or not a list of tools. */
export function agentToolsOf(text: string | undefined): AgentTool[] {
  try {
    const list: unknown = text ? JSON.parse(text) : [];
    return Array.isArray(list) ? list.filter((t): t is AgentTool => typeof t?.name === 'string' && typeof t.description === 'string' && typeof t.schema === 'object' && t.schema !== null) : [];
  } catch {
    return [];
  }
}

export function serveMcp(input: Readable, output: Writable, approveUrl: string, agentTools: AgentTool[] = []): void {
  const listed = agentTools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema }));
  const names = new Set(agentTools.map((t) => t.name));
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
      send({ jsonrpc: '2.0', id: m.id, result: { tools: [TOOL, ...listed] } });
    } else if (m.method === 'tools/call' && m.params?.name === 'approve') {
      const decision = await forward(approveUrl, m.params.arguments);
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
    } else if (m.method === 'tools/call' && names.has(m.params?.name)) {
      const text = await callTool(approveUrl, m.params.name, m.params.arguments);
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } });
    } else {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `no such method: ${m.method}` } });
    }
  });
}

// Started directly by Claude (see the MCP config written in claude/engine.ts).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serveMcp(process.stdin, process.stdout, process.env.REINS_APPROVE_URL ?? '', agentToolsOf(process.env.REINS_AGENT_TOOLS));
}
