// `reins doctor` holds Node to the version the package asks for, minor version too.
import { it, expect } from 'vitest';
import { nodeIsNew } from '../src/doctor.js';

it('compares major and minor', () => {
  for (const v of ['22.12.0', '22.13.1', '23.0.0', '24.15.0']) expect(nodeIsNew(v, '22.12'), v).toBe(true);
  for (const v of ['20.19.0', '22.0.0', '22.11.9']) expect(nodeIsNew(v, '22.12'), v).toBe(false);
});
