'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog } = require('electron');
const { PATCH_FOLDER, PATCH_REPO_URL, PATCH_REPO_BRANCH, PATCH_REPO_ZIP, copyPatch } = require('./update_files');

async function prepare(updater, version) {
  const appDir = path.dirname(process.execPath);
  let jobDir;
  try {
    const installer = updater.installerPath;
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcher = path.join(process.env.SystemRoot, 'System32', 'wscript.exe');
    fs.accessSync(powershell);
    fs.accessSync(launcher);
    fs.accessSync(installer);
    // NSIS can replace the install directory. Continue from a snapshot of the patch stored beside Antigravity.exe.
    jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ko-update-'));
    copyPatch(path.join(appDir, PATCH_FOLDER), jobDir);
    const logs = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify({
      appDir, ownerPid: process.pid, oldVersion: app.getVersion(), targetVersion: version,
      logFile: path.join(logs, 'ko-update.log'),
      repoUrl: PATCH_REPO_URL, repoBranch: PATCH_REPO_BRANCH, repoZip: PATCH_REPO_ZIP,
    }));
    // A detached PowerShell console can exit without executing -File. Detach the GUI launcher instead.
    const worker = spawn(launcher, [
      '//B', '//Nologo', path.join(jobDir, 'src', 'update_patch_launcher.vbs'),
      powershell, path.join(jobDir, 'src', 'update_patch_worker.ps1'),
    ], { cwd: appDir, detached: true, windowsHide: true, stdio: 'ignore' });
    let stopped = false;
    worker.once('error', () => { stopped = true; });
    worker.once('exit', () => { stopped = true; });
    const ready = path.join(jobDir, 'ready');
    for (let attempt = 0; attempt < 50 && !stopped && !fs.existsSync(ready); attempt++) await delay(100);
    if (stopped || !fs.existsSync(ready)) throw new Error('Update worker did not start');
    worker.unref();

    return {
      install() {
        const originalSpawn = updater.spawnLog;
        updater.spawnLog = (command, args = []) => {
          const candidate = path.resolve(command).toLowerCase();
          const official = path.resolve(installer).toLowerCase();
          const elevate = path.join(appDir, 'resources', 'elevate.exe').toLowerCase();
          if (candidate !== official && (candidate !== elevate || path.resolve(args[0] || '').toLowerCase() !== official)) {
            throw new Error('Unexpected official installer command');
          }
          if (stopped) throw new Error('Update worker stopped before installation');
          const request = path.join(jobDir, 'installer.json');
          fs.writeFileSync(`${request}.tmp`, JSON.stringify({ command, args }));
          fs.renameSync(`${request}.tmp`, request);
          return Promise.resolve(true);
        };
        try {
          // Keep the official updater's verified installer and arguments. Silent mode without force-run lets the worker relaunch.
          updater.quitAndInstall(true, false);
        } finally {
          updater.spawnLog = originalSpawn;
        }
      },
      dispose() { fs.rmSync(jobDir, { force: true, recursive: true }); },
    };
  } catch (error) {
    console.warn('[ag-ko] update worker preparation failed:', error.message);
    if (jobDir) fs.rmSync(jobDir, { force: true, recursive: true });
    dialog.showErrorBox('업데이트 및 패치', '재설치할 패치를 준비하지 못했어요. install.cmd로 패치를 다시 적용한 뒤 시도해 주세요.');
    return null;
  }
}

module.exports = { prepare };
