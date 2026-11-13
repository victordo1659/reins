import { RestoreSettings } from '../RestoreSettings.js';
import type { SectionProps } from './index.js';

export const SafetyBody = ({ mods }: SectionProps) => <RestoreSettings home={mods.secretsPath.replace(/[\\/][^\\/]*$/, '')} />;
