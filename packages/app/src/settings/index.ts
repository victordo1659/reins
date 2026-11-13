import type { ReactNode } from 'react';
import type { ChooserEntry } from '../firstRunCards.js';
import type { KindRow } from '../Providers.js';
import type { Served } from '../providersStatus.js';
import { AddonsBody } from './addons.js';
import { MemoryBody } from './memory.js';
import { ProvidersBody } from './providers.js';
import { SafetyBody } from './safety.js';

export interface ModsData { rows: KindRow[]; kinds: Array<{ id: string; label: string }>; secretsPath: string; cards: ChooserEntry[]; served: Record<string, Served>; loaded: boolean; reload: () => Promise<void> }
export interface SectionProps { mods: ModsData; folders: string[] }
export interface SettingsSection { id: string; label: string; Body: (p: SectionProps) => ReactNode }

/** The sections of Settings, in the order a person needs them: the AI and its keys, the safety net, Memory, the add-ons. */
export const SECTIONS: SettingsSection[] = [
  { id: 'providers', label: 'Providers', Body: ProvidersBody },
  { id: 'safety', label: 'Safety', Body: SafetyBody },
  { id: 'memory', label: 'Memory', Body: MemoryBody },
  { id: 'addons', label: 'Add-ons', Body: AddonsBody },
];
