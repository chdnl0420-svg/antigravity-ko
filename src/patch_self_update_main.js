'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { PATCH_FOLDER, PATCH_REPO_URL, PATCH_REPO_BRANCH, PATCH_REPO_ZIP } = require('./update_files');

const CHECK_INTERVAL_MS = 2 * 60 * 1000;
let installedCommit = null;
let latestCommit = null;
let lastCheckedAt = 0;
let checking = false;
let updating = false;
let lastError = null;

function readInstalledCommit() {
  if (installedCommit !== null) return installedCommit;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_patch_meta.json'), 'utf8'));
    installedCommit = typeof meta?.commit === 'string' && /^[a-f0-9]{7,40}$/i.test(meta.commit) ? meta.commit.toLowerCase() : '';
  } catch {
    installedCommit = '';
  }
  return installedCommit;
}

function isValidHubSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !BrowserWindow.fromWebContents(event.sender)) return false;
  try {
    const u = new URL(frame.url);
    return u.protocol === 'https:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

function fetchLatestCommitViaGit() {
  return new Promise(resolve => {
    const child = spawn('git.exe', ['ls-remote', PATCH_REPO_URL, `refs/heads/${PATCH_REPO_BRANCH}`], {
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(null); }, 15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { if (out.length < 4096) out += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return resolve(null);
      const m = /^([a-f0-9]{40})\s+/i.exec(out.trim());
      resolve(m ? m[1].toLowerCase() : null);
    });
  });
}

async function fetchLatestCommitViaApi() {
  const m = /github\.com\/([^/]+)\/([^/.]+)/i.exec(PATCH_REPO_URL);
  if (!m) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}/commits/${PATCH_REPO_BRANCH}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'antigravity-ko' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.sha === 'string' && /^[a-f0-9]{40}$/i.test(data.sha) ? data.sha.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function checkForPatchUpdate() {
  if (checking || updating) return;
  checking = true;
  lastCheckedAt = Date.now();
  try {
    const current = readInstalledCommit();
    if (!current) return;
    const remote = (await fetchLatestCommitViaGit()) || (await fetchLatestCommitViaApi());
    if (remote) {
      latestCommit = remote;
      lastError = null;
    }
  } catch (e) {
    lastError = e?.message || String(e);
  } finally {
    checking = false;
  }
}

function getStatus() {
  const current = readInstalledCommit();
  const available = Boolean(current && latestCommit && current !== latestCommit);
  return { available, currentCommit: current, latestCommit: latestCommit || '', updating, error: lastError };
}

async function startSelfUpdate() {
  if (updating) return { ok: false, error: '이미 업데이트를 진행 중이에요.' };
  updating = true;
  const appDir = path.dirname(process.execPath);
  const patchDir = path.join(appDir, PATCH_FOLDER);
  let jobDir;
  try {
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcher = path.join(process.env.SystemRoot, 'System32', 'wscript.exe');
    const workerSrc = path.join(patchDir, 'src', 'self_update_worker.ps1');
    const vbsSrc = path.join(patchDir, 'src', 'update_patch_launcher.vbs');
    fs.accessSync(powershell);
    fs.accessSync(launcher);
    fs.accessSync(workerSrc);
    fs.accessSync(vbsSrc);

    jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ko-selfupdate-'));
    const srcDir = path.join(jobDir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.copyFileSync(workerSrc, path.join(srcDir, 'self_update_worker.ps1'));
    fs.copyFileSync(vbsSrc, path.join(srcDir, 'update_patch_launcher.vbs'));

    const logs = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify({
      appDir, ownerPid: process.pid, logFile: path.join(logs, 'ko-self-update.log'),
      repoUrl: PATCH_REPO_URL, repoBranch: PATCH_REPO_BRANCH, repoZip: PATCH_REPO_ZIP,
    }));

    const worker = spawn(launcher, [
      '//B', '//Nologo', path.join(srcDir, 'update_patch_launcher.vbs'),
      powershell, path.join(srcDir, 'self_update_worker.ps1'),
    ], { cwd: appDir, detached: true, windowsHide: true, stdio: 'ignore' });
    let stopped = false;
    worker.once('error', () => { stopped = true; });
    worker.once('exit', () => { stopped = true; });

    const ready = path.join(jobDir, 'ready');
    for (let i = 0; i < 50 && !stopped && !fs.existsSync(ready); i++) await delay(100);
    if (stopped || !fs.existsSync(ready)) throw new Error('패치 업데이트 도우미를 시작하지 못했어요.');
    worker.unref();

    setTimeout(() => app.quit(), 150);
    return { ok: true };
  } catch (error) {
    updating = false;
    if (jobDir) fs.rmSync(jobDir, { recursive: true, force: true });
    const msg = error?.message || '패치 업데이트를 시작하지 못했어요.';
    dialog.showErrorBox('패치 업데이트', msg);
    return { ok: false, error: msg };
  }
}

ipcMain.handle('ag-ko-patch-update-status', async (event, forceCheck) => {
  if (!isValidHubSender(event)) return { available: false };
  if (forceCheck || Date.now() - lastCheckedAt > 60 * 1000) await checkForPatchUpdate();
  return getStatus();
});

ipcMain.handle('ag-ko-patch-update-install', async (event) => {
  if (!isValidHubSender(event)) return { ok: false };
  return startSelfUpdate();
});

setTimeout(() => { checkForPatchUpdate().catch(() => {}); }, 3000);
setInterval(() => { checkForPatchUpdate().catch(() => {}); }, CHECK_INTERVAL_MS);
