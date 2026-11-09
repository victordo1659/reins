# GitLab CI migration notes

## Local runner on D:
- Linux jobs use the protected, project-locked `dat999zx-local-linux` Docker runner in the dedicated GitLabCI WSL2 distro on D:. One job at a time; no Windows folders or Docker socket mounted into jobs.
- Only protected branches and same-project MRs with protected source/target can run. Fork pipelines cannot run in the parent project. Hosted/shared and group runners are disabled.
- Windows is off by default (`RUN_WINDOWS=true` only enables templates, not a local Windows runner). Windows/macOS require separate appropriate runners, or re-enabled eligible hosted runners. This setup supplies Linux only.
- Identity verification is not needed for these self-managed runners. PC must be on; start/stop with D:\GitLabCI\Start.ps1 or Stop.ps1.

Sources: `.github/workflows/ci.yml` and `desktop.yml` (kept as history). Entry point: `.gitlab-ci.yml`.

## Triggers
- Merge request pipelines, branch pushes without an open MR, and "Run pipeline" (web).
- No tag or schedule pipelines. A branch with an open MR runs only the MR pipeline.
- GitHub ran `main` and `feat/*` pushes plus PRs to `main`. GitLab runs every branch push without an MR.

## Jobs
| GitLab | GitHub | Runner |
|---|---|---|
| `test-linux` | `ci.yml` test, ubuntu | `saas-linux-small-amd64`, `node:22.23.4-bookworm` |
| `test-windows` | `ci.yml` test, windows | `saas-windows-medium-amd64`, PowerShell, no image |
| `test-macos` | `ci.yml` test, macos | `saas-macos-medium-m1`, `macos-26-xcode-26`, off by default |
| `desktop-linux`, `desktop-windows` | `desktop.yml` pack and smoke | MR touching `desktop/**/*`, `packages/server/src/cli.ts` or `.gitlab-ci.yml`, or web |
| `desktop-macos` | `desktop.yml` macos leg | off by default |

- Test commands and order match `ci.yml`, ending with the packed `reins-ai` install and `check examples/bug-fix.reins.md`. `npm test` is kept as is.
- `RUNNER_TEMP` does not exist on GitLab. It is the first script step of every job (`mktemp -d`, or a `reins-ci` folder under `$env:TEMP` on Windows).
- Desktop Linux uses xvfb. `npx playwright install-deps chromium` runs after root `npm ci` so the lockfile Playwright is used.
- Windows and macOS install Node 22.23.4 from nodejs.org and verify its SHA256 and version. Windows native commands check `$LASTEXITCODE`.

## macOS
- macOS is off by default (Free tier cannot use hosted macOS). Opt in with Run pipeline variable `RUN_MACOS=true`.
- Automatic macOS coverage is lost compared with GitHub. Nothing depends on the macOS jobs.

## Deferred, not converted
- `cd.yml` (npm publish; needs npm trusted publishing) and the desktop installer build plus GitHub release upload from `desktop.yml` (tags `v*`). `npm run dist` is not run.

## Verification state
- Real hosted execution is blocked until the owner completes GitLab identity verification ("Identity verification is required in order to run CI jobs"). Platform gate, not a permission gap.
