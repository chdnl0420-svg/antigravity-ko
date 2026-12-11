param(
  [Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)]
  [string[]]$Files
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Emit-Json($obj) {
  Write-Output ($obj | ConvertTo-Json -Depth 4 -Compress)
}

# 1) 파일 경로 검증 및 정규화
$resolved = @()
$missing = @()
foreach ($raw in $Files) {
  if ([string]::IsNullOrWhiteSpace($raw)) { continue }
  $trimmed = $raw.Trim().Trim('"')
  if (Test-Path -LiteralPath $trimmed -PathType Leaf) {
    $resolved += (Resolve-Path -LiteralPath $trimmed).Path
  } else {
    $missing += $trimmed
  }
}

if ($missing.Count -gt 0 -or $resolved.Count -eq 0) {
  Emit-Json @{
    ok      = $false
    status  = 'FILE_NOT_FOUND'
    message = '전송할 파일을 찾을 수 없습니다.'
    missing = $missing
  }
  exit 1
}

function Quote-Arg([string]$s) {
  return '"' + ($s -replace '"', '\"') + '"'
}

# 2) 1순위: Google Quick Share (Nearby Share) 자동 탐지
function Find-GoogleQuickShareExe {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'SilentlyContinue'
  try {
  $candidates = @(
    (Join-Path $env:ProgramFiles 'Google\Nearby\nearby_share.exe'),
    (Join-Path $env:ProgramFiles 'Google\Nearby\QuickShare.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Nearby\nearby_share.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Nearby\QuickShare.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Nearby\nearby_share.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Nearby\QuickShare.exe')
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c }
  }

  $regRoots = @(
    'HKCR\*\shell',
    'HKCU\Software\Classes\*\shell'
  )
  foreach ($root in $regRoots) {
    $regOut = & reg.exe query $root 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $regOut) { continue }
    foreach ($line in $regOut) {
      if ($line -match 'QuickShare|Quick Share|Nearby') {
        $cmdOut = & reg.exe query "$($line.Trim())\command" /ve 2>$null
        $joined = ($cmdOut -join ' ')
        if ($joined -match '"([^"]+\.exe)"' -or $joined -match 'REG_SZ\s+([^\s]+\.exe)') {
          $exe = $Matches[1]
          if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
        }
      }
    }
  }

  $appPathsOut = & reg.exe query 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths' 2>$null
  if ($LASTEXITCODE -eq 0 -and $appPathsOut) {
    foreach ($line in $appPathsOut) {
      if ($line -match 'nearby_share|QuickShare') {
        $valOut = & reg.exe query $line.Trim() /ve 2>$null
        $joined = ($valOut -join ' ')
        if ($joined -match '"([^"]+\.exe)"' -or $joined -match 'REG_SZ\s+([^\r\n]+\.exe)') {
          $exe = $Matches[1].Trim()
          if (Test-Path -LiteralPath $exe -PathType Leaf) { return $exe }
        }
      }
    }
  }
  return $null
  } finally {
    $ErrorActionPreference = $prevEap
  }
}

$googleExe = Find-GoogleQuickShareExe
if ($googleExe) {
  try {
    $argLine = ($resolved | ForEach-Object { Quote-Arg $_ }) -join ' '
    Start-Process -FilePath $googleExe -ArgumentList $argLine | Out-Null
    Emit-Json @{
      ok       = $true
      status   = 'SENT'
      provider = 'google_quick_share'
      exe      = $googleExe
      count    = $resolved.Count
      files    = $resolved
      message  = "Google Quick Share 전송 창을 열었습니다 ($($resolved.Count)개 파일)."
    }
    exit 0
  } catch {
    Emit-Json @{
      ok      = $false
      status  = 'ERROR'
      message = "Google Quick Share 실행 실패: $($_.Exception.Message)"
      files   = $resolved
    }
    exit 1
  }
}

# 3) 2순위: Samsung Quick Share (MS Store Appx / 갤럭시북 대응)
$samsungPkg = Get-AppxPackage -Name '*QuickShare*' -ErrorAction SilentlyContinue | Select-Object -First 1

if ($samsungPkg) {
  try {
    $samsungExe = $null
    if ($samsungPkg.InstallLocation -and (Test-Path $samsungPkg.InstallLocation)) {
      $found = Get-ChildItem -LiteralPath $samsungPkg.InstallLocation -Recurse -Filter '*QuickShare*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) { $samsungExe = $found.FullName }
    }
    if ($samsungExe) {
      $argLine = ($resolved | ForEach-Object { Quote-Arg $_ }) -join ' '
      Start-Process -FilePath $samsungExe -ArgumentList $argLine | Out-Null
      Emit-Json @{
        ok       = $true
        status   = 'SENT'
        provider = 'samsung_quick_share'
        exe      = $samsungExe
        count    = $resolved.Count
        files    = $resolved
        message  = "Samsung Quick Share 전송 창을 열었습니다 ($($resolved.Count)개 파일)."
      }
      exit 0
    }

    # Shell 컨텍스트 메뉴 동사(Quick Share / 공유) 폴백
    $shell = New-Object -ComObject Shell.Application
    $first = $resolved[0]
    $folder = $shell.Namespace((Split-Path -Parent $first))
    $item = $folder.ParseName((Split-Path -Leaf $first))
    $verb = $item.Verbs() | Where-Object { $_.Name -match 'Quick\s*Share|퀵\s*셰어' } | Select-Object -First 1
    if ($verb) {
      $verb.DoIt()
      Emit-Json @{
        ok       = $true
        status   = 'SENT'
        provider = 'samsung_quick_share_verb'
        count    = 1
        files    = @($first)
        message  = 'Samsung Quick Share 공유 창을 열었습니다.'
      }
      exit 0
    }
  } catch {
    Emit-Json @{
      ok      = $false
      status  = 'ERROR'
      message = "Samsung Quick Share 실행 실패: $($_.Exception.Message)"
      files   = $resolved
    }
    exit 1
  }
}

# 4) 미설치 폴백 (에러로 죽지 않고 안내 반환)
Emit-Json @{
  ok         = $false
  status     = 'NOT_INSTALLED'
  message    = '이 PC에 Google Quick Share 또는 Samsung Quick Share가 설치되어 있지 않습니다.'
  installUrl = 'https://www.android.com/better-together/quick-share-app/'
  files      = $resolved
}
exit 0
