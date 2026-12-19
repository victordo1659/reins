import { hasHiddenChars } from '@reins/core';
import { registerKind } from './registry.js';
import { record, isObj, isStr, cap, MAX_PROBLEMS, HEADER_TOKEN, plain, LOOKS_LIKE_KEY, ENV_NAME, entryKeys, oneLine, DOT_PATH, dataOnly, urlProblem, badHole } from './shared.js';

// W32: where web_search looks. Data only: one backend per mod, tried in `order` (spec D7). `{query}` and `{count}` are the only holes in the
// address; `{key}` may be in a header or the body and is the key store's `<id>:<NAME>` value, else that env var.

const SEARCH_FORMATS = ['json', 'ddg-html', 'rss', 'native', 'mcp'];
const MCP_INNER = ['exa-text', 'json'];

/** The problem with a tool's `args` object (at most 2000 characters as JSON, no hidden characters, only the `allowed` holes), or undefined. */
function argsProblem(where: string, args: unknown, allowed: string[]): string | undefined {
  if (!isObj(args)) return `\`${where}\` must be an object.`;
  const text = JSON.stringify(args);
  if (text.length > 2000 || hasHiddenChars(text.replaceAll('\\n', ''))) return `\`${where}\` must be at most 2000 characters.`;
  const hole = badHole(text, allowed);
  return hole ? `\`${where}\` holds {${hole}}; only ${allowed.map((a) => `{${a}}`).join(' and ')} are filled.` : undefined;
}

registerKind({
  id: 'search', group: 'tools',
  label: 'Web search', glyph: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20',
  activate: record,
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a search');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const keys: string[] = [];
    if (raw.keys !== undefined) {
      if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
      else raw.keys.forEach((k, i) => {
        if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
        else if (keys.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
        else keys.push(k.env);
      });
    }
    const native = raw.format === 'native';
    const url = raw.url;
    if (native) {
      if (!isStr(raw.provider)) bad('`provider` must name the provider whose own search this row uses.');
      if (url !== undefined) bad('a "native" row has no `url`; it searches through its provider.');
    } else {
      const checked = urlProblem('url', url, ['query', 'count']);
      if (checked) bad(checked);
    }
    if (raw.method !== undefined && raw.method !== 'GET' && raw.method !== 'POST') bad('`method` must be "GET" or "POST".');
    if (raw.body !== undefined) {
      if (raw.method !== 'POST') bad('`body` goes with `method` "POST".');
      else if (typeof raw.body !== 'string' || raw.body.length > 2000 || hasHiddenChars(raw.body.replaceAll('\n', ''))) bad('`body` must be text of at most 2000 characters.');
      else if (badHole(raw.body, ['query', 'count', 'key'])) bad(`\`body\` holds {${badHole(raw.body, ['query', 'count', 'key'])}}; only {query}, {count} and {key} are filled.`);
      else if (LOOKS_LIKE_KEY.test(raw.body.trim())) bad('`body` holds what looks like a key. Keys go in the key field of the mod, never in the file.');
    }
    if (raw.headers !== undefined) {
      if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
      else for (const [name, v] of Object.entries(raw.headers)) {
        if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
        else if (typeof v !== 'string' || v.length > 500 || /[\r\n\0]/.test(v)) bad(`\`headers.${cap(name)}\` must be one line of text.`);
        else if (badHole(v, ['key'])) bad(`\`headers.${cap(name)}\` holds {${badHole(v, ['key'])}}; only {key} is filled.`);
        else if (LOOKS_LIKE_KEY.test(v.replaceAll('{key}', '').trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
      }
    }
    const usesKey = [raw.body, ...(isObj(raw.headers) ? Object.values(raw.headers) : [])].some((s) => typeof s === 'string' && s.includes('{key}'));
    if (usesKey && keys.length === 0) bad('`{key}` is used but `keys` lists no variable.');
    if (!SEARCH_FORMATS.includes(raw.format as string)) bad(`\`format\` must be one of ${SEARCH_FORMATS.join(', ')}.`);
    const r = raw.results;
    const resultsOk = (v: unknown) => isObj(v) && entryKeys(v, ['list', 'title', 'url', 'text']) === undefined && ['list', 'title', 'url', 'text'].every((k) => typeof v[k] === 'string' && DOT_PATH.test(v[k] as string));
    const resultsWords = '`results` must be { "list", "title", "url", "text" }, each a dot path such as results.items.';
    const inner = raw.inner;
    if (raw.format === 'mcp') {
      if (!oneLine(raw.tool, 100)) bad('`tool` must be the name of the MCP tool, one line of 1 to 100 characters.');
      const a = argsProblem('args', raw.args, ['query', 'count']);
      if (a) bad(a);
      else if (!JSON.stringify(raw.args).includes('{query}')) bad('`args` must hold a {query} hole.');
      if (!MCP_INNER.includes(inner as string)) bad(`\`inner\` must be one of ${MCP_INNER.join(', ')}.`);
      else if (inner === 'json' ? !resultsOk(r) : r !== undefined) bad(inner === 'json' ? resultsWords : '`results` goes with `inner` "json" only.');
    } else {
      if (raw.tool !== undefined || raw.args !== undefined || inner !== undefined) bad('`tool`, `args` and `inner` are for the "mcp" format only.');
      if (raw.format === 'json') {
        if (!resultsOk(r)) bad(resultsWords);
      } else if (r !== undefined) bad('`results` is for the "json" format only.');
    }
    if (raw.extract !== undefined) {
      const x = raw.extract;
      if (!isObj(x)) bad('`extract` must be an object: { "tool" or "url", "args", "inner", "text" }.');
      else {
        const unknownKey = Object.keys(x).find((k) => !['tool', 'url', 'args', 'inner', 'text'].includes(k));
        if (unknownKey !== undefined) bad(`\`extract\` has the key \`${cap(unknownKey)}\`; only tool, url, args, inner and text are read.`);
        else if ((x.tool === undefined) === (x.url === undefined)) bad('`extract` needs exactly one of `tool` (an MCP tool) or `url`.');
        else {
          if (x.tool !== undefined && !oneLine(x.tool, 100)) bad('`extract.tool` must be the name of the MCP tool, one line of 1 to 100 characters.');
          const p = x.url !== undefined ? urlProblem('extract.url', x.url, ['url']) : undefined;
          if (p) bad(p);
          const a = x.args === undefined ? undefined : argsProblem('extract.args', x.args, ['url']);
          if (a) bad(a);
          if (x.inner !== undefined && !MCP_INNER.includes(x.inner as string)) bad(`\`extract.inner\` must be one of ${MCP_INNER.join(', ')}.`);
          if (x.text !== undefined && !(typeof x.text === 'string' && DOT_PATH.test(x.text))) bad('`extract.text` must be a dot path such as result.content.');
        }
      }
    }
    return out;
  },
});
