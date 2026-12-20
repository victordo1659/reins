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
export interface SettingsSection { id: string; label: string; Body: (p: SectionProps) => ReactNode }

/** The sections of Settings, in the order a person needs them: the AI and its keys, the safety net, Memory, the mods. */
export const SECTIONS: SettingsSection[] = [
  { id: 'providers', label: 'Providers', Body: ProvidersBody },
  { id: 'roles', label: 'Roles', Body: RolesBody },
  { id: 'safety', label: 'Safety', Body: SafetyBody },
  { id: 'rules', label: 'Rules', Body: RulesBody },
  { id: 'memory', label: 'Memory', Body: MemoryBody },
  { id: 'mods', label: 'Mods', Body: ModsBody },
];
