import { hasHiddenChars } from '@reins/core';
import { registerKind } from './registry.js';
import { record, isObj, cap, MAX_PROBLEMS, HEADER_TOKEN, plain, LOOKS_LIKE_KEY, ENV_NAME, oneLine, triggersProblem, dataOnly, sourcePaths, MAX_COMMAND, MAX_LISTED, secondsProblem } from './shared.js';

// An MCP server. With `paths` it is a finder instead: the files of other tools that list servers, offered on Browse (same path rules as skill folders). A finder is data and runs nothing.
registerKind({
  id: 'mcp-server', group: 'tools',
  label: 'MCP servers', glyph: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01',
  runs: (m) => m.paths === undefined,
  activate: record,
  trustLines(m) {
    if (m.paths !== undefined) return [];
    const names = (v: unknown) => (isObj(v) ? Object.keys(v) : []);
    const keys = Array.isArray(m.keys) ? m.keys.flatMap((k) => (isObj(k) && typeof k.env === 'string' ? [k.env] : [])) : [];
    return [
      typeof m.url === 'string' ? `Talks to: ${m.url}` : `Runs: ${String(m.command)}`,
      ...(names(m.headers).length ? [`Sends headers: ${names(m.headers).join(', ')}`] : []),
      ...(names(m.env).length ? [`Sets: ${names(m.env).join(', ')}`] : []),
      ...(keys.length ? [`Keys sent to it: ${keys.join(', ')}`] : []),
    ];
  },
  validate(raw, { id }) {
    if (raw.paths !== undefined) {
      // A finder runs nothing, so it gets no trust prompt: refuse every key that would make it a server too.
      const out = sourcePaths(raw, id, dataOnly(raw, id, 'an MCP source'), 'file', '.mcp.json', '~/.claude.json');
      const server = ['command', 'url', 'transport', 'headers', 'env', 'keys', 'tools', 'timeout'].filter((k) => raw[k] !== undefined);
      if (server.length && out.length < MAX_PROBLEMS) out.push(`\`${id}\`: a finder (\`paths\`) lists servers; it cannot be one. Remove ${server.map((k) => `\`${k}\``).join(', ')}, or make a second mod for the server.`);
      return out;
    }
    const out = dataOnly(raw, id, 'an MCP server');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    if (raw.command !== undefined && raw.url !== undefined) bad('give one of `command` and `url`, not both.');
    else if (raw.url === undefined) {
      if (!oneLine(raw.command, MAX_COMMAND)) bad(`\`command\` must be one line of 1 to ${MAX_COMMAND} characters.`);
      if (raw.transport !== undefined || raw.headers !== undefined) bad('`transport` and `headers` go with `url`, not `command`.');
    } else {
      const u = oneLine(raw.url, MAX_COMMAND) ? URL.parse(raw.url) : null;
      if (!u || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))) bad('`url` must be an https address (http only for localhost, 127.0.0.1 or [::1]).');
      else if (u.username || u.password) bad('`url` must not hold a user name or password. Keys go in `keys` and `headers`.');
      else if (u.hash) bad('`url` must not have a # part.');
      if (raw.transport !== undefined && raw.transport !== 'http' && raw.transport !== 'sse') bad('`transport` must be "http" or "sse".');
      if (raw.headers !== undefined) {
        const listed = new Set(Array.isArray(raw.keys) ? raw.keys.flatMap((k) => (isObj(k) && typeof k.env === 'string' ? [k.env] : [])) : []);
        if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
        else if (Object.keys(raw.headers).length > MAX_LISTED) bad(`\`headers\` has more than ${MAX_LISTED} entries.`);
        else for (const [name, value] of Object.entries(raw.headers)) {
          if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
          else if (typeof value !== 'string' || /[\r\n\0]/.test(value) || hasHiddenChars(value)) bad(`\`headers.${cap(name)}\` must be one line of plain text.`);
          else if (LOOKS_LIKE_KEY.test(value.trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Put it in \`keys\` and write \${NAME} here, so it is kept in the key store.`);
          else for (const hole of value.matchAll(/\$\{([^}]*)\}/g)) if (!listed.has(hole[1]!)) bad(`\`headers.${cap(name)}\` uses \${${plain(hole[1]!)}}, which is not in \`keys\`.`);
        }
      }
    }
    if (raw.env !== undefined) {
      if (!isObj(raw.env)) bad('`env` must be an object of plain values.');
      else for (const [k, v] of Object.entries(raw.env)) {
        if (!ENV_NAME.test(k)) bad(`\`env\` name ${plain(k)} must be a variable name.`);
        else if (typeof v !== 'string' || hasHiddenChars(v)) bad(`\`env\` value of ${k} must be plain text.`);
        else if (LOOKS_LIKE_KEY.test(v)) bad(`\`env\` value of ${k} looks like a key. Put it in \`keys\`, so it is kept in the key store.`);
      }
    }
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
      else {
        const seen = new Set<string>();
        raw.keys.forEach((k, i) => {
          const at = `key ${i + 1}:`;
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`${at} \`env\` must be a variable name.`);
          else if (seen.has(k.env)) bad(`${at} \`env\` ${k.env} is listed twice.`);
          else seen.add(k.env);
        });
      }
    }
    if (secondsProblem(raw.timeout)) bad('`timeout` must be a number of seconds above 0.');
    if (raw.tools !== undefined && !(Array.isArray(raw.tools) && raw.tools.every((t) => oneLine(t, 200)))) bad('`tools` must be a list of tool names.');
    const tp = triggersProblem(raw.triggers);
    if (tp) bad(tp);
    return out;
  },
});
