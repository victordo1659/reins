import { hasHiddenChars } from '@reins/core';
import { registerKind } from './registry.js';
import { record, isObj, isStr, cap, MAX_PROBLEMS, show, HEADER_TOKEN, plain, LOOKS_LIKE_KEY, ENV_NAME, oneLine, dataOnly, MAX_LISTED, HOLE, urlProblem, badHole } from './shared.js';

// W35: where images, speech and transcripts come from. Data only: one row per mod, tried in `order` (spec D1). A row is native (the provider's own
// image tool), http (a request with holes, like `search`) or a command (a program with a list of args; it needs trust like code).
const MEDIA_DOES = ['image', 'speech', 'transcribe'];
const MEDIA_FORMATS = ['native', 'http', 'command'];
const MEDIA_HOLES: Record<string, string[]> = {
  image: ['prompt', 'size', 'model', 'images'],
  speech: ['text', 'textFile', 'voice', 'speed', 'percent', 'model', 'out'],
  transcribe: ['file', 'input', 'lang', 'model', 'out'],
};
const MEDIA_DEFAULT_KEY = /^(model|voice|voice\.[a-z]{2,3}|size\.(square|landscape|portrait))$/;
/** A path into an answer: dot steps, and a `*` step takes the first list item that has the rest. */
const ANSWER_PATH = /^([A-Za-z0-9_$-]+|\*)(\.([A-Za-z0-9_$-]+|\*))*$/;
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,99}$/;
const MEDIA_HTTP_ONLY = ['url', 'method', 'headers', 'body', 'form', 'answer', 'edit', 'keys'];
const MEDIA_COMMAND_ONLY = ['program', 'args', 'output', 'ext', 'srt'];

/** The problem with a list of args: 1 to 40 one-line strings of at most 2000 characters, only the `allowed` holes, and no other `{` or `}`. */
function listProblem(where: string, list: unknown, allowed: string[]): string | undefined {
  if (!Array.isArray(list) || list.length < 1 || list.length > 40) return `\`${where}\` must be a list of 1 to 40 text items.`;
  for (const item of list) {
    if (typeof item !== 'string' || item.length > 2000 || hasHiddenChars(item.replaceAll('\n', ''))) return `\`${where}\` items must be text of at most 2000 characters.`;
    const hole = badHole(item, allowed);
    if (hole) return `\`${where}\` holds {${plain(hole)}}; only ${allowed.map((a) => `{${a}}`).join(', ')} are filled.`;
    if (/[{}]/.test(item.replace(HOLE, ''))) return `\`${where}\` holds a { or } that is not a hole.`;
  }
  return undefined;
}

registerKind({
  id: 'media', group: 'tools',
  label: 'Images, speech and transcripts', glyph: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l5-5 4 4 3-3 4 4M15.5 8.5h.01',
  activate: record,
  runs: (m) => m.format === 'command',
  trustLines: (m) => [`Runs: ${[m.program, ...(Array.isArray(m.args) ? m.args : [])].map(String).join(' ')}`],
  validate(raw, { id }) {
    const out = dataOnly(raw, id, 'a media row');
    const bad = (msg: string) => { if (out.length < MAX_PROBLEMS) out.push(`\`${id}\`: ${msg}`); };
    const does = typeof raw.does === 'string' && MEDIA_DOES.includes(raw.does) ? raw.does : undefined;
    if (!does) bad(`\`does\` must be one of ${MEDIA_DOES.join(', ')}.`);
    if (!MEDIA_FORMATS.includes(raw.format as string)) bad(`\`format\` must be one of ${MEDIA_FORMATS.join(', ')}.`);
    if (!oneLine(raw.label, 100)) bad('`label` must be one line of 1 to 100 characters.');
    if (!oneLine(raw.description, 400)) bad('`description` must be one line of 1 to 400 characters: what leaves this computer, and to whom.');
    const holes = does ? MEDIA_HOLES[does]! : [];
    const format = raw.format;
    // Fields of one format only.
    for (const k of format === 'http' ? [] : MEDIA_HTTP_ONLY) if (raw[k] !== undefined) bad(`\`${k}\` is for the "http" format only.`);
    for (const k of format === 'command' ? [] : MEDIA_COMMAND_ONLY) if (raw[k] !== undefined) bad(`\`${k}\` is for the "command" format only.`);
    if (format !== 'native' && raw.provider !== undefined) bad('`provider` is for the "native" format only.');

    if (format === 'native') {
      if (does !== 'image') bad('a "native" row makes images only.');
      if (!isStr(raw.provider)) bad('`provider` must name the provider whose own image tool this row uses.');
    }

    if (format === 'http') {
      const keys: string[] = [];
      if (raw.keys !== undefined) {
        if (!Array.isArray(raw.keys)) bad('`keys` must be a list.');
        else raw.keys.forEach((k, i) => {
          if (!isObj(k) || typeof k.env !== 'string' || !ENV_NAME.test(k.env)) bad(`key ${i + 1}: \`env\` must be a variable name.`);
          else if (keys.includes(k.env)) bad(`key ${i + 1}: \`env\` ${k.env} is listed twice.`);
          else keys.push(k.env);
        });
      }
      const u = urlProblem('url', raw.url, holes);
      if (u) bad(u);
      if (raw.method !== undefined && raw.method !== 'GET' && raw.method !== 'POST') bad('`method` must be "GET" or "POST".');
      if ((raw.body === undefined) === (raw.form === undefined)) bad('give exactly one of `body` and `form`.');
      const bodyOf = (where: string, v: unknown) => {
        if (typeof v !== 'string' || v.length > 4000 || hasHiddenChars(v.replaceAll('\n', ''))) return bad(`\`${where}\` must be text of at most 4000 characters.`);
        const hole = badHole(v, [...holes, 'key']);
        if (hole) bad(`\`${where}\` holds {${plain(hole)}}; only ${[...holes, 'key'].map((a) => `{${a}}`).join(', ')} are filled.`);
        else if (LOOKS_LIKE_KEY.test(v.trim())) bad(`\`${where}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
      };
      if (raw.body !== undefined) bodyOf('body', raw.body);
      if (raw.form !== undefined) {
        if (!isObj(raw.form) || Object.keys(raw.form).length < 1 || Object.keys(raw.form).length > MAX_LISTED) bad(`\`form\` must be an object of 1 to ${MAX_LISTED} text fields.`);
        else for (const [name, v] of Object.entries(raw.form)) bodyOf(`form.${cap(name)}`, v);
      }
      if (raw.headers !== undefined) {
        if (!isObj(raw.headers)) bad('`headers` must be an object of text values.');
        else for (const [name, v] of Object.entries(raw.headers)) {
          if (!HEADER_TOKEN.test(name)) bad(`\`headers\` has the name "${plain(name)}", which is not a valid header name.`);
          else if (typeof v !== 'string' || v.length > 500 || /[\r\n\0]/.test(v) || hasHiddenChars(v)) bad(`\`headers.${cap(name)}\` must be one line of text.`);
          else if (badHole(v, ['key'])) bad(`\`headers.${cap(name)}\` holds {${plain(badHole(v, ['key'])!)}}; only {key} is filled.`);
          else if (LOOKS_LIKE_KEY.test(v.replaceAll('{key}', '').trim())) bad(`\`headers.${cap(name)}\` holds what looks like a key. Keys go in the key field of the mod, never in the file.`);
        }
      }
      const usesKey = [raw.body, ...(isObj(raw.form) ? Object.values(raw.form) : []), ...(isObj(raw.headers) ? Object.values(raw.headers) : [])].some((s) => typeof s === 'string' && s.includes('{key}'));
      if (usesKey && keys.length === 0) bad('`{key}` is used but `keys` lists no variable.');
      const a = raw.answer;
      if (!isObj(a)) bad('`answer` must be { "type": "bytes" } or { "type": "json", "path", "as" }.');
      else if (a.type === 'bytes') {
        if (Object.keys(a).length > 1) bad('a "bytes" answer has no other field.');
      } else if (a.type === 'json') {
        if (!(typeof a.path === 'string' && a.path.length <= 200 && ANSWER_PATH.test(a.path))) bad('`answer.path` must be a dot path such as data.0.b64_json; a `*` step takes the first list item that has the rest.');
        if (!['b64', 'dataUrl', 'text'].includes(a.as as string)) bad('`answer.as` must be one of b64, dataUrl, text.');
        const extra = Object.keys(a).find((k) => !['type', 'path', 'as'].includes(k));
        if (extra !== undefined) bad(`\`answer\` has the key \`${cap(extra)}\`; only type, path and as are read.`);
      } else bad('`answer.type` must be "bytes" or "json" (a link in an answer is never downloaded).');
      if (raw.edit !== undefined) {
        const e = raw.edit;
        if (does !== 'image') bad('`edit` is for image rows only.');
        else if (!isObj(e)) bad('`edit` must be { "body", "imageItem" }.');
        else {
          const extra = Object.keys(e).find((k) => !['body', 'imageItem'].includes(k));
          if (extra !== undefined) bad(`\`edit\` has the key \`${cap(extra)}\`; only body and imageItem are read.`);
          bodyOf('edit.body', e.body);
          if (typeof e.body === 'string' && !e.body.includes('{images}')) bad('`edit.body` must hold {images}.');
          const item = e.imageItem;
          const holeOf = typeof item === 'string' ? badHole(item, ['mime', 'b64', 'dataUrl']) : undefined;
          if (typeof item !== 'string' || item.length > 2000 || hasHiddenChars(item.replaceAll('\n', ''))) bad('`edit.imageItem` must be text of at most 2000 characters.');
          else if (holeOf) bad(`\`edit.imageItem\` holds {${plain(holeOf)}}; only {mime}, {b64} and {dataUrl} are filled.`);
        }
      }
    }

    if (format === 'command') {
      if (!(typeof raw.program === 'string' && PROGRAM.test(raw.program))) bad('`program` must be a program name such as edge-tts, with no folder in it.');
      const a = listProblem('args', raw.args, holes);
      if (a) bad(a);
      if (raw.output !== 'file' && raw.output !== 'stdout') bad('`output` must be "file" or "stdout".');
      else if (raw.output === 'file' && !(holes.includes('out') && Array.isArray(raw.args) && raw.args.some((x) => typeof x === 'string' && x.includes('{out}')))) bad('a "file" output needs {out} in `args` (speech and transcribe rows only).');
      if (raw.ext !== undefined && !(typeof raw.ext === 'string' && /^[a-z0-9]{1,5}$/.test(raw.ext))) bad('`ext` must be a file extension such as mp3.');
      if (raw.srt !== undefined) {
        const s = does === 'transcribe' ? listProblem('srt', raw.srt, holes) : '`srt` is for transcribe rows only.';
        if (s) bad(s);
      }
    }

    if (raw.defaults !== undefined) {
      const d = raw.defaults;
      if (!isObj(d) || Object.keys(d).length > 20) bad('`defaults` must be an object of at most 20 text values.');
      else for (const [k, v] of Object.entries(d)) {
        if (!MEDIA_DEFAULT_KEY.test(k)) bad(`\`defaults\` has the name "${plain(k)}"; use model, voice, voice.<lang> or size.square, size.landscape, size.portrait.`);
        else if (!oneLine(v, 400)) bad(`\`defaults.${k}\` must be one line of 1 to 400 characters.`);
      }
    }
    if (raw.price !== undefined) {
      const p = raw.price;
      const extra = isObj(p) ? Object.keys(p).find((k) => !['call', 'perKChars', 'perMinute'].includes(k)) : undefined;
      if (!isObj(p) || Object.keys(p).length < 1) bad('`price` must be { "call", "perKChars" or "perMinute" } in USD.');
      else if (extra !== undefined) bad(`\`price\` has the key \`${cap(extra)}\`; only call, perKChars and perMinute are read.`);
      else for (const [k, v] of Object.entries(p)) if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0)) bad(`\`price.${k}\` must be a number of 0 or more (got ${show(v)}).`);
    }
    return out;
  },
});
