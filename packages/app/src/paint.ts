// Loaded only when a chat shows code (Code.tsx). The core and the languages named here, not all 190.
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import lua from 'highlight.js/lib/languages/lua';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

for (const [name, lang] of Object.entries({ bash, c, cpp, csharp, css, diff, go, ini, java, javascript, json, lua, markdown, php, powershell, python, ruby, rust, sql, typescript, xml, yaml })) hljs.registerLanguage(name, lang);

/** The code as safe HTML (hljs escapes the text), or undefined for a language it does not know. */
export const paint = (text: string, lang: string): string | undefined => (hljs.getLanguage(lang) ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value : undefined);

/** The same, one piece of HTML per line: a colour that runs over lines (a long comment) is closed and opened again at each. */
export function paintLines(text: string, lang: string): string[] | undefined {
  const open: string[] = [];
  return paint(text, lang)?.split('\n').map((line) => {
    const head = open.join('');
    for (const [tag] of line.matchAll(/<\/?span[^>]*>/g)) if (tag === '</span>') open.pop(); else open.push(tag);
    return head + line + '</span>'.repeat(open.length);
  });
}
