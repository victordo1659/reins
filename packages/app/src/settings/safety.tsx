import { RestoreSettings } from '../RestoreSettings.js';
import type { SectionProps } from './index.js';

export const SANDBOX_LINE = "With auto-approve on, a parallel task's commands are not limited to its copy (it is not a sandbox); git commands that could change your branches are still refused.";

export const SafetyBody = ({ mods }: SectionProps) => (
  <>
    <RestoreSettings home={mods.secretsPath.replace(/[\\/][^\\/]*$/, '')} />
    <details className="sdetails"><summary>Auto-approve</summary><p className="hint">{SANDBOX_LINE}</p></details>
  </>
);
