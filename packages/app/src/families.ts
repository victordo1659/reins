import { KINDS, viewOf, type ServedView } from './canvasKinds.js';

// A family is named by its default kind (`node.family`); a kind with no node data, or whose family is not served, is a family of its own.
export const familyOf = (kind: string): string => {
  const f = viewOf(kind).node?.family;
  return f !== undefined && f in KINDS ? f : kind;
};

// The served views of a family, in served order.
export const members = (family: string): ServedView[] => Object.values(KINDS).filter((v) => familyOf(v.kind) === family);

// One entry per family whose default view has a menu, in served order.
export const menuEntries = (): Array<{ family: string; label: string; hint: string }> =>
  Object.values(KINDS).flatMap((v) => (v.node?.menu && v.node.family === v.kind ? [{ family: v.kind, ...v.node.menu }] : []));

// The Check family has a member that loops; the fork family takes many `next` wires.
export const checkFamily = (): string | undefined => menuEntries().find((e) => members(e.family).some((v) => v.group === 'kids'))?.family;
export const forkFamily = (): string | undefined => menuEntries().find((e) => viewOf(e.family).manyNext)?.family;
