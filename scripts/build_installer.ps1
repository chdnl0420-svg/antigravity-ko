$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$srcFile  = Join-Path $repoRoot 'src\installer_wizard.cs'
$iconFile = Join-Path $repoRoot 'assets\antigravity.ico'
$outExe   = Join-Path $repoRoot 'Antigravity-ko-Installer.exe'

$cscCandidates = @(
  'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
  'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) {
  throw 'csc.exe (.NET Framework 4.x) not found.'
}

$args = @(
  '/nologo',
  '/utf8output',
  '/codepage:65001',
  '/target:winexe',
  '/optimize+',
  '/r:System.dll',
  '/r:System.Core.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  '/r:System.IO.Compression.dll',
  '/r:System.IO.Compression.FileSystem.dll',
  "/out:$outExe"
)
if (Test-Path $iconFile) {
  $args += "/win32icon:$iconFile"
}
$args += $srcFile

& $csc @args
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

$item = Get-Item $outExe
Write-Output ("BUILT: {0} ({1} bytes)" -f $item.FullName, $item.Length)
