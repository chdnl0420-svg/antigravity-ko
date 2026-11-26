$ErrorActionPreference = 'Stop'

function Get-ProductRelease([string]$Value) {
    if ($Value -match '^\d+\.\d+\.\d+(?:\.\d+)?') {
        $version = [version]$Matches[0]
        return [version]::new($version.Major, $version.Minor, $version.Build, [Math]::Max(0, $version.Revision))
    }
    throw 'Antigravity 버전을 확인할 수 없어요.'
}

function Wait-ForAntigravity([string]$Executable) {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $running = @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable)
        if ($running.Count -eq 0) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Antigravity가 종료되지 않았어요.'
}

function Close-AntigravityAfterInstall([string]$Executable) {
    # 공식 설치 프로그램이 새 버전을 바로 띄우기도 한다. 패치 전에 그 창을 닫고, 패치가 끝나면 다시 연다.
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    do {
        $running = @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable)
        if ($running.Count -gt 0) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($running.Count -eq 0) { return }

    Write-UpdateLog 'Closing Antigravity started by the installer.'
    $running | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void]$_.CloseMainWindow() }
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while ([DateTime]::UtcNow -lt $deadline -and @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable).Count -gt 0) {
        Start-Sleep -Milliseconds 250
    }
    # 방금 설치 프로그램이 띄운 창이라 작업 중인 내용이 없다. 남은 프로세스는 강제로 닫는다.
    Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable | Stop-Process -Force -ErrorAction SilentlyContinue
    Wait-ForAntigravity $Executable
}

function Quote-Argument([string]$Value) {
    return '"' + ($Value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

$jobDir = Split-Path -Parent $PSScriptRoot
$job = Get-Content -LiteralPath (Join-Path $jobDir 'job.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$appExe = Join-Path $job.appDir 'Antigravity.exe'
$message = $null

function Write-UpdateLog([string]$Text) {
    if ($job.logFile) { Add-Content -LiteralPath $job.logFile -Value "[$(Get-Date -Format s)] $Text" -Encoding UTF8 -ErrorAction SilentlyContinue }
}

Write-UpdateLog 'Update worker ready.'
New-Item -ItemType File -Path (Join-Path $jobDir 'ready') | Out-Null
$request = Join-Path $jobDir 'installer.json'
$deadline = [DateTime]::UtcNow.AddSeconds(60)
while (-not (Test-Path -LiteralPath $request)) {
    if (-not (Test-Path -LiteralPath $jobDir) -or [DateTime]::UtcNow -gt $deadline) { return }
    Start-Sleep -Milliseconds 100
}
$install = Get-Content -LiteralPath $request -Raw -Encoding UTF8 | ConvertFrom-Json

try {
    $owner = Get-Process -Id $job.ownerPid -ErrorAction SilentlyContinue
    if ($owner -and $owner.Path -eq $appExe -and -not $owner.WaitForExit(60000)) { throw 'Antigravity가 종료되지 않았어요.' }
    Wait-ForAntigravity $appExe

    # -Wait waits for the installer and the process tree, including NSIS's detached second stage.
    Write-UpdateLog 'Starting official installer.'
    $installerArgs = ($install.args | ForEach-Object { Quote-Argument $_ }) -join ' '
    $installer = Start-Process -FilePath $install.command -ArgumentList $installerArgs -WorkingDirectory $jobDir -WindowStyle Hidden -Wait -PassThru
    if ($installer.ExitCode -ne 0) { throw "공식 업데이트 설치를 완료하지 못했어요. 종료 코드 $($installer.ExitCode)" }

    $installed = Get-ProductRelease (Get-Item -LiteralPath $appExe).VersionInfo.ProductVersion
    if ($job.targetVersion) {
        if ($installed -ne (Get-ProductRelease $job.targetVersion)) { throw '요청한 새 버전이 설치되지 않았어요.' }
    } elseif ($installed -le (Get-ProductRelease $job.oldVersion)) { throw '설치된 버전이 바뀌지 않았어요.' }

    Close-AntigravityAfterInstall $appExe
    $env:ANTIGRAVITY_DIR = $job.appDir
    $patchScript = Join-Path $jobDir 'patch.js'
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($node) {
        & $node.Source $patchScript
    } else {
        $env:ELECTRON_RUN_AS_NODE = '1'
        $patch = Start-Process -FilePath $appExe -ArgumentList (Quote-Argument $patchScript) -WindowStyle Hidden -Wait -PassThru
        Remove-Item Env:ELECTRON_RUN_AS_NODE
        $LASTEXITCODE = $patch.ExitCode
    }
    if ($LASTEXITCODE -ne 0) { throw "새 버전에 패치를 적용하지 못했어요. 종료 코드 $LASTEXITCODE" }
    Write-UpdateLog 'Patch applied.'
} catch {
    $message = $_.Exception.Message
} finally {
    if (Test-Path Env:ELECTRON_RUN_AS_NODE) { Remove-Item Env:ELECTRON_RUN_AS_NODE }
    try {
        if ((Test-Path -LiteralPath $appExe) -and -not (Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $appExe)) {
            Start-Process -FilePath $appExe -WorkingDirectory $job.appDir
            Write-UpdateLog 'Antigravity launch requested.'
        }
    } catch { $message = $_.Exception.Message }

    if ($message) {
        Write-UpdateLog $message
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($message, '업데이트 및 패치', 'OK', 'Warning')
    }
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $resolved = [IO.Path]::GetFullPath($jobDir)
    if ([IO.Path]::GetDirectoryName($resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -like 'ag-ko-update-*') {
        Set-Location -LiteralPath $tempRoot
        Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
}
