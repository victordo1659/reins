// A web page to Markdown text. Readability picks the main article from a linkedom document; a small walker writes the Markdown.
// No article (an index, a docs front page): the walker runs on the body minus the page furniture.
// This file imports linkedom and Readability, so only the parse worker loads it (see parse-worker.ts).
import { parseHTML } from 'linkedom';
import { Readability } from '@mozilla/readability';

type El = {
  nodeType: number; nodeValue: string | null; tagName: string; textContent: string | null; childNodes: ArrayLike<El>;
  getAttribute(n: string): string | null; querySelector(s: string): El | null;
  firstChild: El | null; appendChild(c: El): unknown; remove(): void;
};

const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'HEAD', 'CANVAS', 'OBJECT', 'EMBED', 'BUTTON', 'SELECT', 'TEXTAREA', 'INPUT', 'LINK', 'META']);
const FURNITURE = new Set(['NAV', 'HEADER', 'FOOTER', 'ASIDE', 'FORM']); // dropped only when there is no article
const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY', 'DL', 'DT', 'DD', 'ADDRESS', 'BODY', 'HTML', 'FORM', 'NAV', 'HEADER', 'FOOTER', 'ASIDE']);
const NOISE = /cookie|consent/i; // a banner Readability did not catch, in the no-article walk

const tag = (n: El) => (n.nodeType === 1 ? n.tagName.toUpperCase() : '');
const kids = (n: El) => Array.from(n.childNodes);

function walker(base: string, furniture: boolean) {
  let chars = 0;
  const abs = (href: string) => {
    if (!href || href.startsWith('#') || /^\s*javascript:/i.test(href)) return '';
    try { return new URL(href, base).href; } catch { return href; }
  };
  const skip = (n: El) => {
    const t = tag(n);
    if (DROP.has(t) || (furniture && FURNITURE.has(t))) return true;
    if (n.getAttribute('hidden') !== null || n.getAttribute('aria-hidden') === 'true' || /\bmw-editsection\b/.test(n.getAttribute('class') ?? '')) return true; // Wikipedia's [edit] links
    return furniture && (n.getAttribute('aria-modal') === 'true' || NOISE.test(`${n.getAttribute('id') ?? ''} ${n.getAttribute('class') ?? ''}`));
  };
  const flat = (n: El) => kids(n).map(walk).join('').replace(/\s+/g, ' ').trim();

  function code(n: El) {
    const text = (n.textContent ?? '').replace(/\n+$/, '');
    chars += text.length;
    const cls = `${n.getAttribute('class') ?? ''} ${n.querySelector('code')?.getAttribute('class') ?? ''}`;
    const lang = /(?:language|lang)-([\w+#-]+)/.exec(cls)?.[1] ?? /brush:\s*([\w+#-]+)/.exec(cls)?.[1] ?? '';
    const fence = text.includes('```') ? '````' : '```';
    return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`;
  }

  function list(n: El, depth: number): string {
    const ordered = tag(n) === 'OL';
    let i = 0;
    const lines: string[] = [];
    for (const li of kids(n)) {
      if (tag(li) !== 'LI' || skip(li)) continue;
      const mark = ordered ? `${++i}. ` : '- ';
      const pad = ' '.repeat(depth * 2);
      const own = kids(li).filter((c) => tag(c) !== 'UL' && tag(c) !== 'OL').map(walk).join('').replace(/\n{2,}/g, '\n').trim();
      if (!own && !kids(li).some((c) => tag(c) === 'UL' || tag(c) === 'OL')) continue;
      lines.push(`${pad}${mark}${own.replace(/\n/g, `\n${pad}${' '.repeat(mark.length)}`)}`);
      for (const sub of kids(li)) if ((tag(sub) === 'UL' || tag(sub) === 'OL') && !skip(sub)) lines.push(list(sub, depth + 1));
    }
    return lines.join('\n');
  }

  function table(n: El) {
    const rows: string[] = [];
    const visit = (p: El) => {
      for (const c of kids(p)) {
        if (tag(c) === 'TR') {
          const cells = kids(c).filter((x) => tag(x) === 'TD' || tag(x) === 'TH').map((x) => flat(x).replace(/\|/g, '\\|'));
          if (cells.some(Boolean)) rows.push(`| ${cells.join(' | ')} |`);
          if (rows.length === 1) rows.push(`| ${cells.map(() => '---').join(' | ')} |`);
        } else if (tag(c) && !skip(c)) visit(c);
      }
    };
    visit(n);
    return rows.length ? `\n\n${rows.join('\n')}\n\n` : '';
  }

  function walk(n: El): string {
    if (n.nodeType === 3) {
      const s = (n.nodeValue ?? '').replace(/\s+/g, ' ');
      chars += s.trim().length;
      return s;
    }
    if (n.nodeType !== 1 || skip(n)) return '';
    const t = tag(n);
    const inner = () => kids(n).map(walk).join('');
    if (/^H[1-6]$/.test(t)) { const s = flat(n); return s ? `\n\n${'#'.repeat(Number(t[1]))} ${s}\n\n` : ''; }
    if (t === 'PRE') return code(n);
    if (t === 'UL' || t === 'OL') return `\n\n${list(n, 0)}\n\n`;
    if (t === 'TABLE') return table(n);
    if (t === 'BLOCKQUOTE') return `\n\n${inner().trim().replace(/\n{3,}/g, '\n\n').replace(/^/gm, '> ')}\n\n`;
    if (t === 'HR') return '\n\n---\n\n';
    if (t === 'BR') return '\n';
    if (t === 'IMG') {
      if ((n.getAttribute('src') ?? '').startsWith('data:')) return '[image]';
      const alt = (n.getAttribute('alt') ?? '').trim();
      return alt ? `[image: ${alt}]` : '';
    }
    if (t === 'A') {
      const text = inner().replace(/\s+/g, ' ').trim();
      if (text.length < 40 && /^(skip|jump) to /i.test(text)) return ''; // the page's skip links
      const href = abs(n.getAttribute('href') ?? '');
      return text && href ? `[${text}](${href})` : text;
    }
    if (t === 'CODE') { const s = (n.textContent ?? '').trim(); chars += s.length; return s ? `\`${s}\`` : ''; }
    if (t === 'STRONG' || t === 'B') { const s = inner().trim(); return s ? `**${s}**` : ''; }
    if (t === 'EM' || t === 'I') { const s = inner().trim(); return s ? `*${s}*` : ''; }
    if (BLOCK.has(t)) return `\n\n${inner().trim()}\n\n`;
    return inner();
  }

  return { run: (n: El) => ({ markdown: walk(n).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), chars }) };
}

// linkedom reads a page with no <head> tag (the Node.js docs) as an empty body, the head tags, then a second body: join them into the first
function load(html: string) {
  const { document } = parseHTML(html);
  void document.body; // makes the empty first body that the lookups return
  const [first, ...more] = Array.from(document.documentElement.childNodes as ArrayLike<El>).filter((n) => tag(n) === 'BODY');
  for (const b of more) { while (b.firstChild) first!.appendChild(b.firstChild); b.remove(); }
  return document;
}

export function htmlToText(html: string, url: string): { title: string; markdown: string; chars: number } {
  const document = load(html);
  const docTitle = (document.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  // Readability hands back its best guess even from a page with no article (cookie text, a menu), so under 500 chars of it counts as none
  const article = new Readability(document as never, { keepClasses: true }).parse();
  if (article?.content && (article.length ?? 0) >= 500) {
    const frag = load(`<html><head></head><body>${article.content}</body></html>`);
    const { markdown, chars } = walker(url, false).run(frag.body as never);
    if (markdown) return { title: (article.title || docTitle).trim(), markdown, chars };
  }
  const fresh = load(html); // Readability takes its document apart
  const { markdown, chars } = walker(url, true).run((fresh.body ?? fresh.documentElement) as never);
  const h1 = fresh.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  return { title: docTitle || h1, markdown, chars };
}