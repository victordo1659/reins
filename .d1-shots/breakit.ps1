$ErrorActionPreference = 'Continue'
Set-Location E:\coding\reins-wt-w15
$u = New-Object Text.UTF8Encoding($false)
$env:REINS_REQUIRE_REAL = '1'; $env:CI = '1'
$cases = @(
  @{ n = 'M1 icon rule accepts a path'; f = 'packages/server/src/mods/loader.ts'; a = '[A-Za-z0-9][A-Za-z0-9_-]{0,39}\.svg$/;'; b = '[A-Za-z0-9][A-Za-z0-9_/.-]{0,39}\.svg$/;'; t = 'packages/server/test/mods-loader.test.ts' },
  @{ n = 'M2 icon route trusts any manifest icon'; f = 'packages/server/src/mods/actions.ts'; a = "typeof raw.icon === 'string' && ICON_FILE.test(raw.icon) ? raw.icon : undefined;`r`n  const text = name ?"; b = "typeof raw.icon === 'string' ? raw.icon : undefined;`r`n  const text = name ?"; t = 'packages/server/test/mods-api.test.ts' },
  @{ n = 'M2b icon route follows links'; f = 'packages/server/src/mods/actions.ts'; a = 'return st.isFile() && st.size <= MAX_LOGO ?'; b = 'return st.size <= MAX_LOGO ?'; t = 'packages/server/test/mods-api.test.ts' },
  @{ n = 'M3 install does not copy the logo'; f = 'packages/server/src/mods/actions.ts'; a = 'if (logo) fs.writeFileSync'; b = 'if (false as boolean) fs.writeFileSync'; t = 'packages/server/test/mods-api.test.ts' },
  @{ n = 'M4 two kinds share a glyph'; f = 'packages/server/src/mods/kinds.ts'; a = "glyph: 'M12 3l8 9-8 9-8-9z'"; b = "glyph: 'M5 12.5l4.5 4.5L19 7.5'"; t = 'packages/server/test/mods-api.test.ts' },
  @{ n = 'M5 CSP without img-src'; f = 'packages/server/src/server.ts'; a = " img-src 'self' blob:;"; b = ''; t = 'packages/server/test/static.test.ts' },
  @{ n = 'M6 isLogo accepts a path'; f = 'packages/app/src/store.ts'; a = '/^[A-Za-z0-9][A-Za-z0-9_-]*\.svg$/'; b = '/\.svg$/'; t = 'packages/app/test/store.test.ts' },
  @{ n = 'M7 tab split inverted'; f = 'packages/app/src/store.ts'; a = "c.installed === (tab === 'installed')"; b = "c.installed !== (tab === 'installed')"; t = 'packages/app/test/store.test.ts' },
  @{ n = 'M8 pill says Key set for a logged in row'; f = 'packages/app/src/store.ts'; a = "{ text: 'Logged in', tone: 'ok' }"; b = "{ text: 'Key set', tone: 'ok' }"; t = 'packages/app/test/store.test.ts' },
  @{ n = 'M9 logo tile loses its plate class'; f = 'packages/app/src/Providers.tsx'; a = "logo ? 'logo' : icon"; b = "logo ? 'x' : icon"; t = 'packages/app/test/w5Settings.test.ts' },
  @{ n = 'M10 welcome shows the tabs'; f = 'packages/app/src/ModStore.tsx'; a = '{!welcome && (' + "`r`n" + '            <div className="mtabs"'; b = '{(' + "`r`n" + '            <div className="mtabs"'; t = 'packages/app/test/w5Settings.test.ts' }
)
foreach ($c in $cases) {
  $p = (Resolve-Path $c.f).Path
  $orig = [IO.File]::ReadAllText($p)
  if (-not $orig.Contains($c.a)) { "$($c.n): MUTATION TARGET NOT FOUND"; continue }
  try {
    [IO.File]::WriteAllText($p, $orig.Replace($c.a, $c.b), $u)
    $out = node node_modules/vitest/vitest.mjs run $c.t 2>&1 | Out-String
    $failed = [regex]::Matches($out, '(?m)^\s*(?:FAIL|Ã—)\s+(.*)$') | % { $_.Groups[1].Value.Trim() } | Select-Object -Unique | Select-Object -First 3
    $sum = ($out -split "`n" | Select-String 'Tests ').Line
    "$($c.n): $sum"
    $failed | % { "    - " + $_.Substring(0, [Math]::Min(170, $_.Length)) }
  } finally {
    [IO.File]::WriteAllText($p, $orig, $u)
  }
}
"restored"

