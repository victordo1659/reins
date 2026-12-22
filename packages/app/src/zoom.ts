// The text size is a CSS zoom on the page root (theme.ts). Chromium then gives rects, pointer events and the window's size in window pixels,
// while style.left, offsetWidth and clientWidth are in the page's own. These give the first three in the page's own, and are the only readers of
// them. At size 1 nothing changes. `document.elementFromPoint` wants the raw window point, so it takes none of these.
const zoom = () => Number(document.documentElement.style.getPropertyValue('--zoom')) || 1;

export function rect(el: Element) {
  const z = zoom(), r = el.getBoundingClientRect();
  return { x: r.x / z, y: r.y / z, left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z };
}

/** Where a pointer or mouse event is. */
export function at(e: { clientX: number; clientY: number }) {
  const z = zoom();
  return { x: e.clientX / z, y: e.clientY / z };
}

/** The window's size. */
export function page() {
  const z = zoom();
  return { w: window.innerWidth / z, h: window.innerHeight / z };
}
