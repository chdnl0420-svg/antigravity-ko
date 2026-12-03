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

function Test-PatchDirectory([string]$Dir) {
    if (-not $Dir -or -not (Test-Path -LiteralPath $Dir)) { return $false }
    foreach ($rel in @('patch.js', 'data\dict.json', 'data\templates.json', 'data\models.json', 'src\renderer_translator.js')) {
        if (-not (Test-Path -LiteralPath (Join-Path $Dir $rel))) { return $false }
    }
    return $true
}

function Get-LatestPatchScript([string]$JobDir, $Job) {
    $repoUrl = if ($Job.repoUrl) { $Job.repoUrl } else { 'https://github.com/chdnl0420-svg/antigravity-ko.git' }
    $repoBranch = if ($Job.repoBranch) { $Job.repoBranch } else { 'main' }
    $repoZip = if ($Job.repoZip) { $Job.repoZip } else { 'https://github.com/chdnl0420-svg/antigravity-ko/archive/refs/heads/main.zip' }

    # 1) git이 설치되어 있으면 자격 증명(비공개 저장소 포함)을 그대로 써서 최신 main을 받는다.
    $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($git) {
        $gitDir = Join-Path $JobDir 'remote-git'
        try {
            Write-UpdateLog "Fetching latest patch via git ($repoUrl#$repoBranch)."
            $env:GIT_TERMINAL_PROMPT = '0'
            $gitArgs = @('clone', '--depth', '1', '--branch', $repoBranch, '--single-branch', $repoUrl, $gitDir) |
                ForEach-Object { Quote-Argument $_ }
            $proc = Start-Process -FilePath $git.Source -ArgumentList ($gitArgs -join ' ') -WorkingDirectory $JobDir -WindowStyle Hidden -PassThru
            if (-not $proc.WaitForExit(30000)) {
                try { $proc.Kill() } catch {}
                Write-UpdateLog 'git clone timed out.'
            } elseif ($proc.ExitCode -eq 0 -and (Test-PatchDirectory $gitDir)) {
                Write-UpdateLog 'Latest patch fetched via git.'
                return (Join-Path $gitDir 'patch.js')
            } else {
                Write-UpdateLog "git clone failed with exit code $($proc.ExitCode)."
            }
        } catch {
            Write-UpdateLog "git clone error: $($_.Exception.Message)"
        } finally {
            if (Test-Path Env:GIT_TERMINAL_PROMPT) { Remove-Item Env:GIT_TERMINAL_PROMPT }
        }
    }

    # 2) git이 없거나 실패하면 공개 ZIP 아카이브 다운로드를 시도한다.
    $zipFile = Join-Path $JobDir 'remote.zip'
    $zipDir = Join-Path $JobDir 'remote-zip'
    try {
        Write-UpdateLog "Fetching latest patch archive ($repoZip)."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $repoZip -OutFile $zipFile -UseBasicParsing -TimeoutSec 30
        Expand-Archive -LiteralPath $zipFile -DestinationPath $zipDir -Force
        $root = Get-ChildItem -LiteralPath $zipDir -Directory | Select-Object -First 1
        if ($root -and (Test-PatchDirectory $root.FullName)) {
            Write-UpdateLog 'Latest patch fetched via archive.'
            return (Join-Path $root.FullName 'patch.js')
        }
        Write-UpdateLog 'Downloaded archive did not contain required patch files.'
    } catch {
        Write-UpdateLog "Archive download failed: $($_.Exception.Message)"
    }
    return $null
}

function Invoke-PatchScript([string]$PatchScript, [string]$AppExe) {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($node) {
        $proc = Start-Process -FilePath $node.Source -ArgumentList (Quote-Argument $PatchScript) -WorkingDirectory (Split-Path -Parent $PatchScript) -WindowStyle Hidden -Wait -PassThru
        return $proc.ExitCode
    }
    $env:ELECTRON_RUN_AS_NODE = '1'
    try {
        $proc = Start-Process -FilePath $AppExe -ArgumentList (Quote-Argument $PatchScript) -WorkingDirectory (Split-Path -Parent $PatchScript) -WindowStyle Hidden -Wait -PassThru
        return $proc.ExitCode
    } finally {
        if (Test-Path Env:ELECTRON_RUN_AS_NODE) { Remove-Item Env:ELECTRON_RUN_AS_NODE }
    }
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
    $localPatchScript = Join-Path $jobDir 'patch.js'
    $remotePatchScript = Get-LatestPatchScript $jobDir $job
    $exitCode = -1
    if ($remotePatchScript) {
        $exitCode = Invoke-PatchScript $remotePatchScript $appExe
        if ($exitCode -ne 0) {
            Write-UpdateLog "Remote patch failed with exit code $exitCode. Falling back to local snapshot."
        }
    } else {
        Write-UpdateLog 'Using local patch snapshot.'
    }
    if ($exitCode -ne 0) {
        $exitCode = Invoke-PatchScript $localPatchScript $appExe
    }
    if ($exitCode -ne 0) { throw "새 버전에 패치를 적용하지 못했어요. 종료 코드 $exitCode" }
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
