import type { ReactNode } from 'react';
import type { KindRow } from '../Providers.js';
import type { Served } from '../providersStatus.js';
import type { ChooserEntry, ServedKind } from '../store.js';
import { MemoryBody } from './memory.js';
import { ModsBody } from './mods.js';
import { ProvidersBody } from './providers.js';
import { RolesBody } from './roles.js';
import { RulesBody } from './rules.js';
import { SafetyBody } from './safety.js';

export interface ModsData { rows: KindRow[]; kinds: ServedKind[]; secretsPath: string; chooser: ChooserEntry[]; served: Record<string, Served>; defaultProvider: string; loaded: boolean; reload: () => Promise<void> }
export interface SectionProps { mods: ModsData; folders: string[] }
export interface SettingsSection {
  id: string; label: string;
  group: 'AI' | 'Safety' | 'Memory' | 'Voice and alerts';
  line: string;      // one plain sentence: what is behind this row
  words: string;     // more words the search box finds
  Body: (p: SectionProps) => ReactNode;
}

/** The sections of Settings, in the order a person needs them: the AI and its keys, the safety net, Memory, the mods. */
export const SECTIONS: SettingsSection[] = [
  { id: 'providers', label: 'Providers', group: 'AI', line: 'The AI services Reins can talk to, and their keys.', words: 'api key login sign in model default account', Body: ProvidersBody },
  { id: 'roles', label: 'Roles', group: 'AI', line: 'Which model does which kind of work.', words: 'model main small review effort reasoning', Body: RolesBody },
  { id: 'safety', label: 'Safety', group: 'Safety', line: 'Restore points and the check that runs after a change.', words: 'restore undo backup check test command wait', Body: SafetyBody },
  { id: 'rules', label: 'Rules', group: 'Safety', line: 'What the AI must ask about first, or may never do.', words: 'block ask allow forbid command approve permission', Body: RulesBody },
  { id: 'memory', label: 'Memory', group: 'Memory', line: 'What Reins remembers from one chat to the next.', words: 'notes remember learn recall tokens', Body: MemoryBody },
  { id: 'mods', label: 'Mods', group: 'Voice and alerts', line: 'Your mods, speech, and the chat apps.', words: 'speech voice discord import export plugin', Body: ModsBody },
];
