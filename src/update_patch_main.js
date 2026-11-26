'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, dialog } = require('electron');
const { PATCH_FOLDER, copyPatch } = require('./update_files');

function prepare(updater, version) {
  const appDir = path.dirname(process.execPath);
  let jobDir;
  try {
    const installer = updater.installerPath;
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    fs.accessSync(powershell);
    fs.accessSync(installer);
    // NSIS can replace the install directory. Continue from a snapshot of the patch stored beside Antigravity.exe.
    jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ko-update-'));
    copyPatch(path.join(appDir, PATCH_FOLDER), jobDir);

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
          fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify({
            appDir, ownerPid: process.pid, oldVersion: app.getVersion(), targetVersion: version,
            command, args,
          }));
          const worker = spawn(powershell, [
            '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
            '-File', path.join(jobDir, 'src', 'update_patch_worker.ps1'),
          ], { cwd: jobDir, detached: true, windowsHide: true, stdio: 'ignore' });
          worker.on('error', () => {});
          if (!worker.pid) throw new Error('Could not start the update worker');
          worker.unref();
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
    if (jobDir) fs.rmSync(jobDir, { force: true, recursive: true });
    dialog.showErrorBox('업데이트 및 패치', '재설치할 패치를 준비하지 못했어요. install.cmd로 패치를 다시 적용한 뒤 시도해 주세요.');
    return null;
  }
}

module.exports = { prepare };
