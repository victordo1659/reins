import type { LogRow } from '@reins/server/store.js';

export const type = 'say';
/** A pause line (`⏸ ...`, `⏹ ...`) is the terminal's echo of a question: in the app it reads as a plain status line, not code. */
export const render = (row: LogRow) => {
  const text = (row.data as { text: string }).text;
  const pause = /^[⏸⏹] /u.exec(text);
  return pause ? <div className="row pause">{text.slice(pause[0].length)}</div> : <div className="row mono sx-reins">{text}</div>;
};
