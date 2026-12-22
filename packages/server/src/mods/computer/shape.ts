// The shapes the computer mod's files share (W54). Types only.
import type { ShotMap } from './coords.js';

export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Win extends Box { hwnd: number; title: string; pid: number; process: string; admin: boolean }
/** One control as the helper read it. `rid`: its UI Automation runtime id, '' when it has none. `state`: on, off, selected, open, closed or ''. */
export interface El extends Box { index: number; rid: string; name: string; type: string; invoke: boolean; value: string | null; state: string }
export interface Numbered extends El { n: number }
export interface Read { hwnd: number; els: Numbered[]; cut: boolean }
/** One picture the agent was given. `layout`: the windows on it, top one first. `hwnd`: set when it shows one window. */
export interface Image { id: number; map: ShotMap; width: number; height: number; hwnd?: number; layout: Array<Box & { hwnd: number }> }
/** What must still hold when the helper sends input. */
export interface Want { hwnd: number; box?: Box; top?: true; front?: true; rid?: string; name?: string; type?: string }
export interface Step {
  action: string; window?: string; delivery?: 'background' | 'foreground'; element?: number; name?: string; x?: number; y?: number;
  button?: string; double?: boolean; from?: Pt; to?: Pt; dy?: number; text?: string; keys?: string; title?: string; settle?: boolean; gone?: boolean; seconds?: number;
}
/** Where a step lands: found just before it is sent. */
export interface Aim { win: Win; at?: Pt; to?: Pt; el?: Numbered; want: Want }
export type Halt = 'esc' | 'owner' | 'signal';
/** An error of the helper or the runner. stale: nothing was sent. unsure: it may have been sent. */
export type Code = 'stale' | 'unsure' | 'esc' | 'owner' | 'background_unavailable';
export interface StepReport { n: number; words: string; state: 'sent' | 'waited' | 'not sent' | 'may have been sent' | 'not run' }
export interface Report { steps: StepReport[]; why?: string; halt?: Halt; hwnd?: number; opened: Win[]; closed: Win[] }
/** What the runner needs from the desktop. index.ts builds it on the helper; a test builds it from plain objects. */
export interface Hands {
  halted(): Promise<Halt | undefined>;
  windows(): Promise<Win[]>;
  front(): Promise<Win>;
  read(hwnd: number, ms: number): Promise<Read>;
  /** The control as the agent was last SHOWN it. A read made inside a batch never changes this. */
  known(n: number): { hwnd: number; el: Numbered } | undefined;
  image(): Image | undefined;
  send(step: Step, aim: Aim): Promise<void>;
  sleep(ms: number): Promise<void>;
  clock(): number;
}
