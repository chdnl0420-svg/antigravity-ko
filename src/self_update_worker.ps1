$ErrorActionPreference = 'Stop'

function Quote-Argument([string]$Value) {
    return '"' + ($Value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

function Wait-ForAntigravity([string]$Executable) {
    $softDeadline = [DateTime]::UtcNow.AddSeconds(8)
    do {
        $running = @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable)
        if ($running.Count -eq 0) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $softDeadline)

    $remaining = @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable)
    if ($remaining.Count -gt 0) {
        Write-UpdateLog "Force-closing $($remaining.Count) lingering Antigravity process(es)."
        foreach ($p in $remaining) {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
        }
    }

    $hardDeadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        $running = @(Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $Executable)
        if ($running.Count -eq 0) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $hardDeadline)
    throw 'Antigravity가 종료되지 않았어요.'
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

    $zipFile = Join-Path $JobDir 'remote.zip'
    $zipDir = Join-Path $JobDir 'remote-zip'
    try {
        Write-UpdateLog "Fetching latest patch archive ($repoZip)."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $repoZip -OutFile $zipFile -UseBasicParsing -TimeoutSec 30
        Expand-Archive -LiteralPath $zipFile -DestinationPath $zipDir -Force
        $root = Get-ChildItem -LiteralPath $zipDir -Directory | Select-Object -First 1
        if ($root -and (Test-PatchDirectory $root.FullName)) {
            try {
                $apiUrl = "https://api.github.com/repos/chdnl0420-svg/antigravity-ko/commits/$repoBranch"
                $resp = Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'antigravity-ko-updater'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 6
                if ($resp -and $resp.sha -and ($resp.sha -match '^[a-f0-9]{40}$')) {
                    $env:AG_KO_COMMIT_SHA = $resp.sha.ToLowerInvariant()
                    $metaJson = (@{ commit = $env:AG_KO_COMMIT_SHA; builtAt = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json -Compress)
                    Set-Content -LiteralPath (Join-Path $root.FullName 'ko_patch_meta.json') -Value $metaJson -Encoding UTF8
                }
            } catch {}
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

$script:ProgressForm = $null
$script:ProgressLabel = $null
$script:ProgressBar = $null
$script:ProgressPct = $null

function Show-UpdateProgress([int]$Percent, [string]$Text) {
    try {
        if (-not $script:ProgressForm) {
            Add-Type -AssemblyName System.Windows.Forms
            Add-Type -AssemblyName System.Drawing
            [System.Windows.Forms.Application]::EnableVisualStyles()

            $form = New-Object System.Windows.Forms.Form
            $form.Text = 'Antigravity 패치 업데이트'
            $form.Size = New-Object System.Drawing.Size(380, 128)
            $form.StartPosition = 'CenterScreen'
            $form.FormBorderStyle = 'FixedDialog'
            $form.MaximizeBox = $false
            $form.MinimizeBox = $false
            $form.ControlBox = $false
            $form.TopMost = $true
            $form.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
            $form.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)

            $title = New-Object System.Windows.Forms.Label
            $title.Text = 'Antigravity 패치 업데이트'
            $title.Font = New-Object System.Drawing.Font('Malgun Gothic', 10, [System.Drawing.FontStyle]::Bold)
            $title.Location = New-Object System.Drawing.Point(18, 14)
            $title.AutoSize = $true
            $form.Controls.Add($title)

            $pct = New-Object System.Windows.Forms.Label
            $pct.Text = '0%'
            $pct.Font = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
            $pct.ForeColor = [System.Drawing.Color]::FromArgb(96, 165, 250)
            $pct.Location = New-Object System.Drawing.Point(312, 15)
            $pct.Size = New-Object System.Drawing.Size(48, 20)
            $pct.TextAlign = 'MiddleRight'
            $form.Controls.Add($pct)

            $lbl = New-Object System.Windows.Forms.Label
            $lbl.Text = ''
            $lbl.Font = New-Object System.Drawing.Font('Malgun Gothic', 9)
            $lbl.ForeColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
            $lbl.Location = New-Object System.Drawing.Point(18, 42)
            $lbl.Size = New-Object System.Drawing.Size(342, 22)
            $form.Controls.Add($lbl)

            $bar = New-Object System.Windows.Forms.ProgressBar
            $bar.Location = New-Object System.Drawing.Point(18, 70)
            $bar.Size = New-Object System.Drawing.Size(342, 18)
            $bar.Minimum = 0
            $bar.Maximum = 100
            $bar.Style = 'Continuous'
            $form.Controls.Add($bar)

            $form.Show()
            $script:ProgressForm = $form
            $script:ProgressLabel = $lbl
            $script:ProgressBar = $bar
            $script:ProgressPct = $pct
        }
        $clamped = [Math]::Max(0, [Math]::Min(100, $Percent))
        $script:ProgressBar.Value = $clamped
        $script:ProgressPct.Text = "$clamped%"
        $script:ProgressLabel.Text = $Text
        $script:ProgressForm.Refresh()
        [System.Windows.Forms.Application]::DoEvents()
    } catch {}
}

function Close-UpdateProgress() {
    try {
        if ($script:ProgressForm) {
            $script:ProgressForm.Close()
            $script:ProgressForm.Dispose()
            $script:ProgressForm = $null
        }
    } catch {}
}

Write-UpdateLog 'Patch self-update worker ready.'
New-Item -ItemType File -Path (Join-Path $jobDir 'ready') | Out-Null

try {
    Show-UpdateProgress 15 'Antigravity 종료 대기 중...'
    Wait-ForAntigravity $appExe

    Show-UpdateProgress 45 'GitHub에서 최신 패치 다운로드 중...'
    $remotePatchScript = Get-LatestPatchScript $jobDir $job
    if (-not $remotePatchScript) { throw 'GitHub에서 최신 한글화 패치를 내려받지 못했어요.' }

    Show-UpdateProgress 75 '패치 적용 중 (app.asar)...'
    $env:ANTIGRAVITY_DIR = $job.appDir
    $exitCode = Invoke-PatchScript $remotePatchScript $appExe
    if ($exitCode -ne 0) { throw "최신 패치를 적용하지 못했어요. 종료 코드 $exitCode" }
    Write-UpdateLog 'Latest patch applied successfully.'
    Show-UpdateProgress 95 'Antigravity 다시 실행 중...'
} catch {
    $message = $_.Exception.Message
} finally {
    if (Test-Path Env:ELECTRON_RUN_AS_NODE) { Remove-Item Env:ELECTRON_RUN_AS_NODE }
    if (Test-Path Env:GIT_TERMINAL_PROMPT) { Remove-Item Env:GIT_TERMINAL_PROMPT }
    try {
        if ((Test-Path -LiteralPath $appExe) -and -not (Get-Process Antigravity -ErrorAction SilentlyContinue | Where-Object Path -eq $appExe)) {
            Start-Process -FilePath $appExe -WorkingDirectory $job.appDir
            Write-UpdateLog 'Antigravity relaunched.'
        }
    } catch { $message = $_.Exception.Message }

    if (-not $message) {
        Show-UpdateProgress 100 '업데이트 완료!'
        Start-Sleep -Milliseconds 500
    }
    Close-UpdateProgress

    if ($message) {
        Write-UpdateLog $message
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show($message, '패치 업데이트', 'OK', 'Warning')
    }
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $resolved = [IO.Path]::GetFullPath($jobDir)
    if ([IO.Path]::GetDirectoryName($resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -like 'ag-ko-selfupdate-*') {
        Set-Location -LiteralPath $tempRoot
        Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
    }
}
