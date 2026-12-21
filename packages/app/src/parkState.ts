// W48: the park state the app read last, for the parts that are not under App (the park_note row). App fills it; Resume goes through App's handler.
import { useSyncExternalStore } from 'react';
import type { ParkView } from './api.js';

/** The window event the Park button, the tray-like menus and `/park` send; App answers with its confirm (or Unpark while parked). */
export const PARK_ASK = 'reins-park-ask';
export const askPark = () => { window.dispatchEvent(new Event(PARK_ASK)); };

const EMPTY: ParkView = { parked: false, items: [], missed: [] };
let now: ParkView = EMPTY;
let onResume: (key: string) => void = () => {};
const subs = new Set<() => void>();

export function setPark(v: ParkView): void {
  now = v;
  for (const f of subs) f();
}

/** App says what Resume does (it opens the chat in its pane, then posts). */
export function setResume(f: (key: string) => void): void { onResume = f; }
export const resumeItem = (key: string) => onResume(key);

export const readPark = (): ParkView => now;
export function usePark(): ParkView {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, readPark, readPark);
}
