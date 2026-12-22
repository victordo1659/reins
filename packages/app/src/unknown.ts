// The one place the app writes "this figure leaves something out because it is not known". The app imports only core's types, so the mark is
// written here; a test holds it equal to core's `UNKNOWN_MARK` (the terminal's).
export const UNKNOWN_MARK = ' + ?';

/** A dollar figure as text, with the mark when part of what it sums is not known. */
export const dollars = (usd: number, digits: number, unknown?: boolean): string => `$${usd.toFixed(digits)}${unknown ? UNKNOWN_MARK : ''}`;

/** A running figure for a header or a list (the status bar, the board): the same facts as `dollars`, written for a reader who does not know the mark. */
export const costWords = (usd: number, unknown?: boolean): string => (unknown && usd !== 0 ? `about ${money(usd)} so far, final cost unknown` : money(usd, unknown));

/** G18: the one rule for a spent figure. 4 decimals under $10, 2 at $10 or more; unknown and 0 is "cost not reported". */
export const money = (usd: number, unknown?: boolean): string => (unknown && usd === 0 ? UNKNOWN_COST : dollars(usd, Math.abs(usd) < 10 ? 4 : 2, unknown));

// ponytail: the short format is for glances only (the status bar); anything checked against a limit keeps `money`'s 4 decimals.
/** A glance figure: 3 decimals under $1, 2 from $1. */
export const brief = (usd: number, unknown?: boolean): string =>
  unknown && usd === 0 ? UNKNOWN_COST : usd > 0 && usd < 0.001 ? `<$0.001${unknown ? UNKNOWN_MARK : ''}` : dollars(usd, Math.abs(usd) < 1 ? 3 : 2, unknown);

/** `costWords` on `brief`. */
export const briefWords = (usd: number, unknown?: boolean): string => (unknown && usd !== 0 ? `about ${brief(usd)} so far, final cost unknown` : brief(usd, unknown));

/** `briefWords` for a list row or a head line, where nothing spent is not worth saying. */
export const spentWords = (usd: number, unknown?: boolean): string => (usd === 0 && !unknown ? '' : briefWords(usd, unknown));

/** What a row says where a reply's cost is not known and there is no figure at all. */
export const UNKNOWN_COST = 'cost not reported';

/** The title (hover text) of a total that leaves a reply out. */
export const UNKNOWN_TITLE = 'At least this much: one or more replies had no cost, so the total leaves them out.';
