import { useEffect, useRef, useState, type ReactNode } from 'react';

/** True for 3 s after `mark()`; a new `mark()` restarts the 3 s. Call it before any early return. */
export function useSaved(): [boolean, () => void] {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const mark = () => {
    clearTimeout(timer.current);
    setSaved(true);
    timer.current = setTimeout(() => setSaved(false), 3000);
  };
  return [saved, mark];
}

/** One Settings section, named `title` (the page draws the heading): one plain line,the controls, then the long words under Details and the rare numbers under More. `saved` (when given) draws the "Saved." sign, empty when false. */
export function Section({ title, line, details, more, saved, children }: { title: string; line: string; details?: ReactNode; more?: ReactNode; saved?: boolean; children?: ReactNode }) {
  return (
    <section className="mset" aria-label={title}>
      {saved !== undefined && <p className="hint ssaved" role="status">{saved ? 'Saved.' : ''}</p>}
      <p className="hint lead">{line}</p>
      {children}
      {details && <details className="sdetails"><summary>Details</summary>{details}</details>}
      {more && <details className="smore"><summary>More</summary>{more}</details>}
    </section>
  );
}
