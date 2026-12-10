// The page as text for the model (W33 D4): title, url, then the visible interactive elements numbered, with headings and short text between them.
// The numbers are `data-reins-ref` attributes the script writes into the page; `click`, `type` and `select` find an element by them.
// ponytail: no iframes and no shadow roots; at most 400 refs. Add when a real page needs them.
const MAX_REFS = 400;

/** The expression `Runtime.evaluate` runs; it answers the lines as one string. */
export const SNAPSHOT_JS = `(() => {
  const MAX = ${MAX_REFS};
  for (const e of document.querySelectorAll('[data-reins-ref]')) e.removeAttribute('data-reins-ref');
  const out = [];
  let n = 0, cut = false;
  const clip = (s, k) => { s = (s || '').replace(/\\s+/g, ' ').trim(); return s.length > k ? s.slice(0, k) + '...' : s; };
  const shown = (e) => {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const s = getComputedStyle(e);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const label = (e) => clip(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.title || e.alt || '', 80);
  const INPUT = 'input:not([type=hidden]), textarea, select, button, a[href], [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=""], [contenteditable=true], [onclick], summary';
  const describe = (e) => {
    const tag = e.tagName.toLowerCase(), type = (e.getAttribute('type') || 'text').toLowerCase();
    if (tag === 'a') return 'link "' + (clip(e.innerText, 80) || label(e)) + '" -> ' + clip(e.getAttribute('href'), 120);
    if (tag === 'select') {
      const o = e.options[e.selectedIndex];
      return 'combobox "' + label(e) + '" value="' + clip(o ? o.text : '', 80) + '" options=[' + [...e.options].slice(0, 30).map((x) => clip(x.text, 40)).join(' | ') + ']';
    }
    if (tag === 'textarea' || (tag === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file'].includes(type)))
      return 'textbox "' + label(e) + '" value="' + (type === 'password' ? (e.value ? '***' : '') : clip(e.value, 80)) + '"' + (type !== 'text' && tag === 'input' ? ' type=' + type : '');
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return type + ' "' + label(e) + '" ' + (e.checked ? 'checked' : 'unchecked');
    if (tag === 'input' && type === 'file') return 'file "' + label(e) + '"';
    if (tag === 'input') return 'button "' + clip(e.value || label(e), 80) + '"';
    const role = e.getAttribute('role');
    return (role || (tag === 'button' ? 'button' : 'item')) + ' "' + (clip(e.innerText, 80) || label(e)) + '"';
  };
  const walk = (node) => {
    if (cut) return;
    if (node.nodeType === 3) { const t = clip(node.nodeValue, 120); if (t) out.push(t); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'template', 'svg', 'head'].includes(tag) || !shown(node)) return;
    if (node.matches(INPUT) && !node.disabled) {
      if (n >= MAX) { cut = true; return; }
      n++;
      node.setAttribute('data-reins-ref', String(n));
      out.push('[' + n + '] ' + describe(node));
      return;
    }
    if (/^h[1-6]$/.test(tag)) { const t = clip(node.innerText, 120); if (t) out.push('#'.repeat(Number(tag[1])) + ' ' + t); return; }
    for (const c of node.childNodes) walk(c);
  };
  walk(document.body || document.documentElement);
  if (cut) out.push('(more elements follow; only the first ' + MAX + ' are numbered)');
  return out.join('\\n');
})()`;
