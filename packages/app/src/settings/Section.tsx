import type { ReactNode } from 'react';

/** One Settings section: a title, one plain line, the controls, then the long words under Details and the rare numbers under More. */
export function Section({ title, line, details, more, children }: { title: string; line: string; details?: ReactNode; more?: ReactNode; children?: ReactNode }) {
  return (
    <section className="mset" aria-label={title}>
      <h3>{title}</h3>
      <p className="hint">{line}</p>
      {children}
      {details && <details className="sdetails"><summary>Details</summary>{details}</details>}
      {more && <details className="smore"><summary>More</summary>{more}</details>}
    </section>
  );
}
