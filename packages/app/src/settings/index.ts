import type { ReactNode } from 'react';
import type { KindRow } from '../Providers.js';
import type { Served } from '../providersStatus.js';
import type { ChooserEntry, ServedKind } from '../store.js';
import type { IconName } from '../icons.js';
import { MemoryBody } from './memory.js';
import { AppsBody } from './apps.js';
import { LimitsBody } from './limits.js';
import { LookBody } from './look.js';
import { ProvidersBody } from './providers.js';
import { RolesBody } from './roles.js';
import { RulesBody } from './rules.js';
import { SafetyBody } from './safety.js';
import { VoiceBody } from './voice.js';

export interface ModsData { rows: KindRow[]; kinds: ServedKind[]; secretsPath: string; chooser: ChooserEntry[]; served: Record<string, Served>; defaultProvider: string; loaded: boolean; reload: () => Promise<void> }
export interface SectionProps { mods: ModsData; folders: string[] }
export interface SettingsSection {
  id: string; label: string;
  group: 'Look' | 'AI' | 'Safety' | 'Memory' | 'Voice and alerts';
  line: string;      // one plain sentence: what is behind this row
  words: string;     // more words the search box finds
  mark: [IconName, tone: string];   // the row's icon and its colour (toolLook.tsx Mark)
  Body: (p: SectionProps) => ReactNode;
}

/** The sections of Settings, in the order a person needs them: the look, the AI and its keys, the safety net, Memory, voice and the chat apps. */
export const SECTIONS: SettingsSection[] = [
  { id: 'look', mark: ['sun', 'edit'], label: 'Appearance', group: 'Look', line: 'Light or dark, and how big the text is.', words: 'theme color colour windows size small big zoom font', Body: LookBody },
  { id: 'providers', mark: ['globe', 'web'], label: 'Providers', group: 'AI', line: 'The AI services Reins can talk to, and their keys.', words: 'api key login sign in model default account', Body: ProvidersBody },
  { id: 'roles', mark: ['agents', 'find'], label: 'Roles', group: 'AI', line: 'Which model does which kind of work.', words: 'model main small review effort reasoning', Body: RolesBody },
  { id: 'safety', mark: ['clock', 'shell'], label: 'Safety', group: 'Safety', line: 'Restore points and the check that runs after a change.', words: 'restore undo backup check test command wait', Body: SafetyBody },
  { id: 'limits', mark: ['chart', 'edit'], label: 'Limits', group: 'Safety', line: 'Empty means no limit.', words: 'limit cap most stop budget dollars minutes rounds tries', Body: LimitsBody },
  { id: 'rules', mark: ['hand', 'ask'], label: 'Rules', group: 'Safety', line: 'What the AI must ask about first, or may never do.', words: 'block ask allow forbid command approve permission', Body: RulesBody },
  { id: 'memory', mark: ['mem', 'read'], label: 'Memory', group: 'Memory', line: 'What Reins remembers from one chat to the next.', words: 'notes remember learn learning lessons corrections recall tokens', Body: MemoryBody },
  { id: 'voice', mark: ['speaker', 'find'], label: 'Voice', group: 'Voice and alerts', line: 'How Read aloud sounds: the speed and the voices.', words: 'speech speak read aloud speed microphone', Body: VoiceBody },
  { id: 'apps', mark: ['chat', 'web'], label: 'Chat apps', group: 'Voice and alerts', line: 'What shows in the chat apps you connected.', words: 'discord thread reasoning reaction message', Body: AppsBody },
];

/** The last row of the list: it opens the Usage page, so it is not a section. */
export const USAGE = { id: 'usage', mark: ['chart', 'shell'], label: 'Usage', group: 'Usage', line: 'Tokens and cost of the last 7, 30 or 90 days.', words: 'tokens cost spent money' } as const;

/** The rows whose name, line or words hold every typed word, in the order of the list. An empty box keeps them all. */
export function findSections(text: string) {
  const want = text.toLowerCase().split(/\s+/).filter(Boolean);
  return [...SECTIONS, USAGE].filter((s) => want.every((w) => `${s.label} ${s.line} ${s.words}`.toLowerCase().includes(w)));
}
