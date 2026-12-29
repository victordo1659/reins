// W66: a reply that is being written appears letter by letter. The whole piece is in the page at once; a CSS highlight only paints its newest letters
// transparent (chat.css), and that part shrinks each frame. So a letter costs one moved Range: no React render, no layout.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** A little more than the server's step between two pieces (LIVE_TEXT_MS), so the letters flow from one piece into the next. */
const GAP_MS = 100;
/** The most letters held back: a page that loads in the middle of a long reply shows it at once. */
const MOST = 400;
/** Every step repaints the reply, which a slow PC feels in a very long one. After this many slow frames the rest of that reply comes with no animation. */
const SLOW_MS = 40;
const SLOW_MOST = 3;

const notButton = (n: Node) => (n.parentElement?.closest('button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);

/** The text nodes that hold the last `left` letters in `el`, the last one first; the words of a code block's own button do not count. */
function lastNodes(el: HTMLElement, left: number): Text[] {
  const out: Text[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, notButton);
  let n = walk.root as Node | null;
  while (n?.lastChild) n = n.lastChild;   // the very end, then back
  if (n) walk.currentNode = n;
  for (let t = n instanceof Text && notButton(n) === NodeFilter.FILTER_ACCEPT ? n : walk.previousNode() as Text | null; t && left > 0; t = walk.previousNode() as Text | null) {
    out.push(t);
    left -= t.length;
  }
  return out;
}

/** Moves the start of `range` so that it holds the last `left` letters of `nodes`. Only the start: a range that covers the whole reply for a moment repaints all of it. */
function toLast(range: Range, nodes: Text[], left: number): void {
  if (left <= 0) { range.collapse(false); return; }
  for (const n of nodes) {
    if (n.length < left) { left -= n.length; continue; }
    const at = n.length - left;
    const low = n.data.charCodeAt(at);
    range.setStart(n, low >= 0xdc00 && low <= 0xdfff ? at + 1 : at);   // never half an emoji
    return;
  }
}

export function useReveal(ref: RefObject<HTMLElement | null>, text: string | undefined): void {
  const s = useRef({ total: 0, left: 0, rate: 0, frame: 0, slow: 0, nodes: [] as Text[], range: undefined as Range | undefined }).current;
  useLayoutEffect(() => {
    const el = ref.current;
    const total = el?.textContent?.length ?? 0;
    const more = Math.max(0, total - s.total);
    s.total = total;
    if (!total) s.slow = 0;   // the next reply tries again
    if (!el || s.slow >= SLOW_MOST || !('highlights' in CSS) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    s.left = Math.min(MOST, total, s.left + more);
    s.rate = s.left / GAP_MS;
    if (!s.range) {
      s.range = document.createRange();
      const h = CSS.highlights.get('unsaid') ?? new Highlight();   // one for all chats on screen
      h.add(s.range);
      CSS.highlights.set('unsaid', h);
    }
    // found once per piece; a frame only moves the start
    s.nodes = lastNodes(el, Math.ceil(s.left));
    const end = s.nodes[0];
    if (!end) return;
    toLast(s.range, s.nodes, Math.ceil(s.left));
    s.range.setEnd(end, end.length);
    if (s.frame || s.left <= 0) return;
    let was = performance.now();
    const step = (time: number) => {
      if (time - was > SLOW_MS && ++s.slow >= SLOW_MOST) s.left = 0;
      s.left = Math.max(0, s.left - s.rate * Math.max(0, time - was));   // below 0, the next letters would be eaten by the debt
      was = time;
      if (s.nodes[0] && !s.nodes[0].isConnected) s.left = 0;   // the block was drawn anew (a code block gets its colours): show it
      if (s.range) toLast(s.range, s.nodes, Math.ceil(s.left));
      s.frame = s.left > 0 && ref.current ? requestAnimationFrame(step) : 0;
    };
    s.frame = requestAnimationFrame(step);
  }, [text]);
  useEffect(() => () => {
    cancelAnimationFrame(s.frame);
    s.frame = 0;
    if (s.range) CSS.highlights.get('unsaid')?.delete(s.range);
    s.range = undefined;
  }, []);
}
