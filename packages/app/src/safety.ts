import type { Diagnostic } from '@reins/core';
import { CODE_TAB } from './editorState.js';

// The messages of `after` with this severity, beyond their count in `before` (a message that only moved lines is not new).
function beyond(before: Diagnostic[], after: Diagnostic[], severity: Diagnostic['severity']): string[] {
  const seen = new Map<string, number>();
  for (const d of before) if (d.severity === severity) seen.set(d.message, (seen.get(d.message) ?? 0) + 1);
  const fresh: string[] = [];
  for (const d of after) {
    if (d.severity !== severity) continue;
    const n = seen.get(d.message) ?? 0;
    if (n > 0) seen.set(d.message, n - 1);
    else fresh.push(d.message);
  }
  return fresh;
}

/** Messages of severity 'error' in `after` beyond their count in `before`: a structural edit that brings one is not applied. */
export const newErrors = (before: Diagnostic[], after: Diagnostic[]): string[] => beyond(before, after, 'error');

/** The same for warnings: the edit applies, and the note says them. */
export const newWarnings = (before: Diagnostic[], after: Diagnostic[]): string[] => beyond(before, after, 'warning');

/** Why a structural edit sends nothing: the file already holds an error. */
export const blocked = (prev: Diagnostic[]): string | undefined => (prev.some((d) => d.severity === 'error') ? `Fix it in ${CODE_TAB} first` : undefined);
