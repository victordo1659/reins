import { useState, type MutableRefObject, type PointerEvent } from 'react';
import type { StepKind } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { COND_VIEWS } from './condKinds.js';
import { Icon, glyphOf } from './icons.js';
import { matchKinds } from './playbookShell.js';
import type { Src, Start } from './useDrag.js';

const GROUPS = [['Flow', 'Flow'], ['Memory', 'Memory · Knowl']] as const;
const SLOP = 5; // a press that moves this far is a drag: the popover steps aside so the targets under it can be reached

export function Palette({ onAdd, onCond, press, close = () => {} }: {
  onAdd: (kind: StepKind) => void; onCond: (t: string) => void; press: MutableRefObject<Start | undefined>; close?: () => void;
}) {
  const [q, setQ] = useState('');
  const [dragging, setDragging] = useState(false);
  const found = matchKinds(q);
  const drag = (src: Src) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      press.current?.(e.nativeEvent, src, e.currentTarget);
      const { clientX: x, clientY: y } = e;
      let moved = false;
      const move = (m: globalThis.PointerEvent) => { if (!moved && Math.hypot(m.clientX - x, m.clientY - y) >= SLOP) { moved = true; setDragging(true); } };
      const up = () => { off(); if (moved) setTimeout(close, 0); };
      const off = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
  });
  return (
    <section className={dragging ? 'sx-pal dragging' : 'sx-pal'} aria-label="Palette">
      <div className="q"><Icon name="search" /><input aria-label="Find a step" placeholder="Find a step" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {GROUPS.map(([section, title]) => {
        const here = found.kinds.filter((k) => KINDS[k]?.card?.section === section);
        return here.length > 0 && (
          <div key={section}>
            <h4>{title}</h4>
            <div className="sx-pgrp">
              {here.map((k) => (
                <button key={k} className="sx-card" data-kind={k} data-colour={KINDS[k]?.colour} data-icon={KINDS[k]?.icon} data-stops={KINDS[k]?.stops || undefined} data-untrusted={KINDS[k]?.trusted === false || undefined} title={KINDS[k]?.trusted === false ? "This block's code is not trusted yet, so it will not run." : undefined} onClick={() => onAdd(k)} {...drag({ kind: k })}><i><Icon name={glyphOf(KINDS[k]!)} /></i>{KINDS[k]?.card?.label}</button>
              ))}
            </div>
          </div>
        );
      })}
      {found.conds.length > 0 && (
        <div>
          <h4>Conditions</h4>
          <div className="sx-pgrp">
            {found.conds.map((t) => <button key={t} className="sx-card sx-condcard" onClick={() => onCond(t)} {...drag({ cond: t })}>{COND_VIEWS[t]?.label}</button>)}
          </div>
        </div>
      )}
    </section>
  );
}