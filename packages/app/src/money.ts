/**
 * The dollars a person typed: "0.5", "0,50", "$5" and "5 $" are read. Undefined when it is empty or unclear: "1,000" can be 1 or 1000, so it is not guessed.
 * Money boxes are text boxes: a number box reads "0,50" as 50 and gives '' for "1e", which looks like "no limit".
 */
export function moneyFrom(text: string): number | undefined {
  const bare = text.trim().replace(/^\$\s*|\s*\$$/g, '');
  if (!/^(\d+([.,]\d*)?|[.,]\d+)$/.test(bare) || /^[1-9]\d{0,2},\d{3}$/.test(bare)) return undefined;
  return Number(bare.replace(',', '.'));
}

export const MONEY_WORDS = 'Type dollars as a number over 0, like 0.50. Leave it empty for no limit.';
