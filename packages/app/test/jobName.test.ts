import { describe, expect, it } from 'vitest';
import { jobName } from '../src/jobName.js';

describe('jobName: the telling part of a command comes first', () => {
  it.each([
    ['cmd /c "npx vitest run --maxWorkers=4 2>&1"', 'npx vitest run --maxWorkers=4 2>&1'],
    ['cmd /c "npm test" | Select-Object -Last 5', 'npm test | Select-Object -Last 5'],
    ['cmd /c "npx vitest run packages/ser', 'npx vitest run packages/ser'],
    ["$env:SHOTS='x y'; cd spike/tmp; npm test", 'npm test'],
    ['cd "E:/my app" && npm run build', 'npm run build'],
    ["& 'C:/node.exe' wait.mjs", "'C:/node.exe' wait.mjs"],
    ['npm test', 'npm test'],
    ['cd app', 'cd app'],
    ['$x = Get-Date; $x', '$x = Get-Date; $x'],
  ])('%s', (name, want) => expect(jobName(name)).toBe(want));
});
