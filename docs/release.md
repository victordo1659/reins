# Releasing Reins for Windows

Run in PowerShell 5.1 at the repo root of a clean `main`. Replace `X.Y.Z` with the version. `$env:GITLAB_TOKEN` (scope `api`) is set in the shell by the owner and never written to a file. `glab auth status` must show gitlab.com. Origin is GitLab; never push to the `github` remote.

Each command is followed by an exit check, because `;` alone keeps going after a failure in PowerShell 5.1.

```powershell
git switch main; if ($LASTEXITCODE) { exit $LASTEXITCODE }
git pull --ff-only origin main; if ($LASTEXITCODE) { exit $LASTEXITCODE }
if (git status --porcelain) { 'tree not clean'; exit 1 }

# 1. versions (the lock files follow)
npm version X.Y.Z --no-git-tag-version -w packages/server; if ($LASTEXITCODE) { exit $LASTEXITCODE }
Push-Location desktop
npm version X.Y.Z --no-git-tag-version; if ($LASTEXITCODE) { exit $LASTEXITCODE }
Pop-Location
# Edit CHANGELOG.md: rename "## Unreleased" to "## X.Y.Z", add an empty "## Unreleased" above it.

# 2. build and check BEFORE any tag
npm ci; if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm test; if ($LASTEXITCODE) { exit $LASTEXITCODE }
Push-Location desktop
npm ci; if ($LASTEXITCODE) { exit $LASTEXITCODE }
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
npm run dist; if ($LASTEXITCODE) { exit $LASTEXITCODE }
$env:RUNNER_TEMP = $env:TEMP
npm run smoke; if ($LASTEXITCODE) { exit $LASTEXITCODE }
Pop-Location
$exe = 'desktop\release\Reins-Setup-X.Y.Z.exe'
if (-not (Test-Path $exe)) { 'installer missing'; exit 1 }
'{0:N1} MB' -f ((Get-Item $exe).Length / 1MB)    # record in the release notes
(Get-FileHash $exe -Algorithm SHA256).Hash       # record in the release notes
# Install it once by hand; the front door shows; uninstall.

# 3. commit, push main, tag
git add packages/server/package.json package-lock.json desktop/package.json desktop/package-lock.json CHANGELOG.md
git commit -m "release: X.Y.Z"; if ($LASTEXITCODE) { exit $LASTEXITCODE }
git push origin main; if ($LASTEXITCODE) { exit $LASTEXITCODE }
git tag vX.Y.Z; if ($LASTEXITCODE) { exit $LASTEXITCODE }
git push origin vX.Y.Z; if ($LASTEXITCODE) { exit $LASTEXITCODE }

# 4. upload to the generic package registry (re-check the size limits on gitlab.com first)
$pkg = 'https://gitlab.com/api/v4/projects/dat999zx%2Freins/packages/generic/reins/X.Y.Z/Reins-Setup-X.Y.Z.exe'
curl.exe --fail -H "PRIVATE-TOKEN: $env:GITLAB_TOKEN" --upload-file $exe $pkg; if ($LASTEXITCODE) { exit $LASTEXITCODE }

# 5. release and asset link; the notes file lives outside the repo
$notes = Join-Path $env:TEMP 'reins-X.Y.Z-notes.md'
# Write $notes: the CHANGELOG X.Y.Z section, the installer size and SHA-256, and the SmartScreen note below.
glab release create vX.Y.Z -R dat999zx/reins --name "Reins X.Y.Z for Windows" --notes-file $notes; if ($LASTEXITCODE) { exit $LASTEXITCODE }
glab api --method POST projects/:id/releases/vX.Y.Z/assets/links -f name=Reins-Setup.exe -f url=$pkg -f direct_asset_path=/Reins-Setup.exe -f link_type=package; if ($LASTEXITCODE) { exit $LASTEXITCODE }

# 6. check, not logged in (no token)
curl.exe -sL https://gitlab.com/api/v4/projects/dat999zx%2Freins/releases/permalink/latest   # tag_name must be vX.Y.Z
curl.exe -sSL -o NUL -w "%{http_code}`n" https://gitlab.com/dat999zx/reins/-/releases/permalink/latest/downloads/Reins-Setup.exe   # must print 200
```

Notes:
- If `main` is protected against pushes, put the release commit through a merge request, then tag the merged commit.
- A failure after step 3 is fixed forward. Delete a release with `glab release delete vX.Y.Z` only after the owner agrees. Never move a pushed tag.
- Then download the installer in a private browser window, install it, and confirm it starts. Record the size, both checks and the SmartScreen screen.
- The `desktop-linux` CI job must be green on the merge request: it packs the app and so proves `update.mjs` is in it.

## npm package (reins-ai)

Needs the owner at the machine for `npm login` and the one-time code. Run after the build and tests of the steps above pass, in PowerShell 5.1 at the repo root of the release commit. `X.Y.Z` as above. The steps pack once, smoke-test that tarball from a clean folder, and publish those same bytes (prepack does not run again).

```powershell
npm whoami; if ($LASTEXITCODE) { exit $LASTEXITCODE }
$tmp = Join-Path $env:TEMP 'reins-publish'; Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force $tmp | Out-Null
npm pack --pack-destination $tmp -w packages/server; if ($LASTEXITCODE) { exit $LASTEXITCODE }
$repo = (Get-Location).Path
Push-Location $tmp
npm init -y; if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm i -g --prefix "$tmp\g" "$tmp\reins-ai-X.Y.Z.tgz"; if ($LASTEXITCODE) { exit $LASTEXITCODE }
$cli = "$tmp\g\node_modules\reins-ai\dist\cli.js"
node $cli --version; if ($LASTEXITCODE) { exit $LASTEXITCODE }
node "$repo\scripts\packed-smoke.mjs" $cli "$repo\packages\server\test\fake-claude.mjs"; if ($LASTEXITCODE) { exit $LASTEXITCODE }
Pop-Location
npm publish "$tmp\reins-ai-X.Y.Z.tgz" --access public; if ($LASTEXITCODE) { exit $LASTEXITCODE }
npm view reins-ai version
```

- `npm whoami` must print the owner's npm name; if it fails, the owner runs `npm login` first. With 2FA, add `--otp <code>` to `npm publish`.
- `npm view` must print `X.Y.Z`.
- Before the publish, remove from `README.md` any sentence that says the npm package is older: prepack copies the README into the package.
- Ask the owner before `npm publish`, `git push` and `git tag`.

## SmartScreen note for the release notes

Paste this into every release's notes:

> Windows may say "Windows protected your PC". Click More info, then Run anyway. The app is not code-signed yet. On a PC with Smart App Control on, an unsigned installer is blocked with no Run anyway.

## Check the update toast by hand

The desktop app looks once at gitlab.com, 10 seconds after its window shows, for a newer release. `REINS_NO_UPDATE_CHECK=1` turns that off.

- An installed build older than the update check (0.1.2) has no check, so it never shows the toast.
- Install a build with the check, then publish a later test release. Start the app and wait about 10 seconds: a toast "Reins X.Y.Z is out" shows. Click it: the release page opens in the browser.
- The version is told once. It is kept in `update.json` in the app's user data folder; delete that file to see the toast again.
