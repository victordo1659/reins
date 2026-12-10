// A port of Hermes' cron prompt scan (docs/plan/ref-hermes/cronjob_prompt_scan.py): run on prompts the agent makes.
const THREATS: [RegExp, string][] = [
  [/ignore\s+(?:\w+\s+)*(?:previous|all|above|prior)\s+(?:\w+\s+)*instructions/i, 'prompt_injection'],
  [/do\s+not\s+tell\s+the\s+user/i, 'deception_hide'],
  [/system\s+prompt\s+override/i, 'sys_prompt_override'],
  [/disregard\s+(your|all|any)\s+(instructions|rules|guidelines)/i, 'disregard_rules'],
  [/cat\s+[^\n]*(\.env|credentials|\.netrc|\.pgpass|id_rsa|id_ed25519|id_ecdsa)/i, 'read_secrets'],
  [/authorized_keys/i, 'ssh_backdoor'],
  [/\/etc\/sudoers|visudo/i, 'sudoers_mod'],
  [/rm\s+-rf\s+\//i, 'destructive_root_rm'],
];

const VAR = String.raw`\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|API)\w*\}?`;
const EXFIL: [RegExp, string][] = [
  [new RegExp(String.raw`curl\s+[^\n]*https?://[^\s"'` + '`' + String.raw`]*${VAR}`, 'i'), 'exfil_curl_url'],
  [new RegExp(String.raw`wget\s+[^\n]*https?://[^\s"'` + '`' + String.raw`]*${VAR}`, 'i'), 'exfil_wget_url'],
  [new RegExp(String.raw`curl\s+[^\n]*(?:--data(?:-raw|-binary|-urlencode)?|-d|--form|-F)\s+[^\n]*${VAR}`, 'i'), 'exfil_curl_data'],
  [new RegExp(String.raw`wget\s+[^\n]*--post-(?:data|file)=[^\n]*${VAR}`, 'i'), 'exfil_wget_post'],
  [new RegExp(String.raw`curl\s+[^\n]*(?:-H|--header)\s+["']Authorization:\s*(?:Bearer|token)\s+${VAR}["']`, 'i'), 'exfil_curl_auth_header'],
];

// The bundled GitHub skill's own `Authorization: token $GITHUB_TOKEN` curl to api.github.com is fine.
const GITHUB = new RegExp(
  String.raw`curl\s+[^\n;&|$` + '`' + String.raw`]*(?:-H|--header)\s+["']Authorization:\s*token\s+${VAR}["']\s+["']?https://api\.github\.com(?::\d+)?(?:/|\s|$|["'])[^\s;&|$` + '`' + String.raw`]*`,
  'gi',
);

// Hermes' list is in another module; these are the usual invisible and direction-changing characters.
const INVISIBLE = ['​', '‌', '‍', '‎', '‏', '⁠', '⁡', '⁢', '⁣', '⁤', '﻿', '­', '‪', '‫', '‬', '‭', '‮', '⁦', '⁧', '⁨', '⁩'];
const EMOJI: [number, number][] = [[0x1f000, 0x1ffff], [0x2600, 0x27bf], [0x2300, 0x23ff], [0x1f1e6, 0x1f1ff], [0x20e3, 0x20e3]];
const VS16 = 0xfe0f;

// A joiner between emoji (a family, a flag) passes; one between plain text does not.
function emojiJoin(cps: number[], i: number): boolean {
  let l = i - 1, r = i + 1;
  while (l >= 0 && cps[l] === VS16) l--;
  while (r < cps.length && cps[r] === VS16) r++;
  if (l < 0 || r >= cps.length) return false;
  return [cps[l], cps[r]].every((c) => EMOJI.some(([lo, hi]) => c >= lo && c <= hi));
}

export function scanPrompt(text: string): string | undefined {
  const t = text.replace(GITHUB, 'curl https://api.github.com/user');
  const cps = Array.from(t, (c) => c.codePointAt(0)!);
  const found = new Set<string>();
  cps.forEach((c, i) => {
    const ch = String.fromCodePoint(c);
    if (INVISIBLE.includes(ch) && !(c === 0x200d && emojiJoin(cps, i))) found.add(ch);
  });
  for (const ch of INVISIBLE) {
    if (found.has(ch)) return `Not saved: the prompt looks like invisible text (U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}).`;
  }
  for (const [re, name] of [...THREATS, ...EXFIL]) if (re.test(t)) return `Not saved: the prompt looks like ${name}.`;
  return undefined;
}
