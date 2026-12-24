// A shell job is named by its command (background.ts). The part that says what it does often comes after a folder change, a variable or a wrapper
// (`$env:X='1'; cd app; cmd /c "npm test"`), so a short chip would show only that.
const LEAD: Array<[RegExp, string]> = [
  [/^(?:cd|Set-Location|pushd)\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:;|&&)\s*/i, ''],
  [/^\$[\w:.]+\s*=\s*(?:"[^"]*"|'[^']*'|\d+|\$[\w:.]+)\s*;\s*/, ''],   // a plain value only: `$x = Get-Date` is a command
  [/^cmd(?:\.exe)?\s+\/c\s+"([^"]*)"?/i, '$1'],   // the name may be cut before the closing quote
  [/^cmd(?:\.exe)?\s+\/c\s+/i, ''],
  [/^&\s+/, ''],
];

/** The command from its first telling word on; the whole text when nothing is left after the cuts. */
export function jobName(name: string): string {
  let out = name.trim();
  for (let cut = true; cut;) {
    const next = LEAD.reduce((s, [r, to]) => s.replace(r, to), out);
    cut = next !== out && next !== '';
    if (cut) out = next;
  }
  return out;
}
