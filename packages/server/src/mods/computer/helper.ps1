# The computer helper (W33 C1, spec D5): one JSON request per stdin line, one JSON reply per stdout line, exit on stdin EOF. Nothing else goes to stdout.
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$src = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Native.cs'), [Text.UTF8Encoding]::new($false))
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing, System.Windows.Forms, System.Web.Extensions, UIAutomationClient, UIAutomationTypes, WindowsBase | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)
$in = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$out = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), $utf8)
$out.AutoFlush = $true
$out.NewLine = "`n"
while ($null -ne ($line = $in.ReadLine())) {
  if ($line.Trim() -eq '') { continue }
  $out.WriteLine([Native]::Handle($line))
}
