'use strict';

const { app, ipcMain } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const RUNTIME_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'computer-use');
const STATE_FILE = path.join(RUNTIME_DIR, 'worker.json');
const SETTINGS_FILE = path.join(RUNTIME_DIR, 'settings.json');
const WORKER_DST = path.join(RUNTIME_DIR, 'computer_use_worker.ps1');
const MCP_DST = path.join(RUNTIME_DIR, 'computer_use_mcp.js');
const LAUNCHER_CS_DST = path.join(RUNTIME_DIR, 'computer_use_launcher.cs');
const LAUNCHER_ICO_DST = path.join(RUNTIME_DIR, 'antigravity.ico');
const LAUNCHER_EXE_DST = path.join(RUNTIME_DIR, 'AntigravityComputerUse.exe');
const LAUNCHER_HASH_FILE = path.join(RUNTIME_DIR, 'launcher.sha256');

let workerChild = null;
let startInFlight = false;

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      if (parsed && typeof parsed.enabled === 'boolean') return { enabled: parsed.enabled };
    }
  } catch {}
  return { enabled: true }; // 기본 ON
}

function saveSettings(next) {
  const obj = { enabled: next?.enabled !== false };
  atomicWriteJson(SETTINGS_FILE, obj);
  return obj;
}

function atomicWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function syncRuntimeFiles() {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  const pairs = [
    [path.join(__dirname, 'computer_use_worker.ps1'), WORKER_DST],
    [path.join(__dirname, 'computer_use_mcp.js'), MCP_DST],
    [path.join(__dirname, 'computer_use_launcher.cs'), LAUNCHER_CS_DST],
    [path.join(__dirname, 'antigravity.ico'), LAUNCHER_ICO_DST],
  ];
  for (const [src, dst] of pairs) {
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dst);
    }
  }
  if (!fs.existsSync(LAUNCHER_ICO_DST)) {
    const altIco = path.join(__dirname, '..', 'assets', 'antigravity.ico');
    if (fs.existsSync(altIco)) fs.copyFileSync(altIco, LAUNCHER_ICO_DST);
  }
}

function findCscExe() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function ensureLauncherExe(dir = RUNTIME_DIR) {
  if (process.platform !== 'win32') return null;
  const csPath = path.join(dir, 'computer_use_launcher.cs');
  const icoPath = path.join(dir, 'antigravity.ico');
  const exePath = path.join(dir, 'AntigravityComputerUse.exe');
  const hashFile = path.join(dir, 'launcher.sha256');
  if (!fs.existsSync(csPath)) return null;

  try {
    const h = crypto.createHash('sha256');
    h.update(fs.readFileSync(csPath));
    if (fs.existsSync(icoPath)) h.update(fs.readFileSync(icoPath));
    const desiredHash = h.digest('hex');

    if (fs.existsSync(exePath) && fs.existsSync(hashFile)) {
      const prevHash = fs.readFileSync(hashFile, 'utf8').trim();
      if (prevHash === desiredHash) return exePath;
    }

    const csc = findCscExe();
    if (!csc) return fs.existsSync(exePath) ? exePath : null;

    const tmpExe = `${exePath}.${process.pid}.tmp.exe`;
    const args = ['/target:winexe', '/nologo', '/optimize+', '/utf8output', '/codepage:65001'];
    if (fs.existsSync(icoPath)) args.push(`/win32icon:${icoPath}`);
    args.push(`/out:${tmpExe}`, csPath);
    execFileSync(csc, args, { windowsHide: true, stdio: 'ignore', timeout: 15000 });
    fs.renameSync(tmpExe, exePath);
    fs.writeFileSync(hashFile, desiredHash + '\n', 'utf8');
    return exePath;
  } catch {
    return fs.existsSync(exePath) ? exePath : null;
  }
}

function registerMcpInFile(cfgPath) {
  let parsed = {};
  if (fs.existsSync(cfgPath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
    } catch {
      return;
    }
  }
  if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object') {
    parsed.mcpServers = {};
  }
  const desired = {
    command: 'node',
    args: [MCP_DST],
  };
  const prev = parsed.mcpServers['antigravity-computer-use'];
  if (prev && prev.command === desired.command && Array.isArray(prev.args) && prev.args[0] === desired.args[0]) {
    return;
  }
  parsed.mcpServers['antigravity-computer-use'] = desired;
  atomicWriteJson(cfgPath, parsed);
}

function ensureMcpConfigRegistered() {
  const configPrimary = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const configAlt = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
  try { registerMcpInFile(configPrimary); } catch {}
  if (fs.existsSync(configAlt)) {
    try { registerMcpInFile(configAlt); } catch {}
  }
}

function readWorkerState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return null;
    const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (st && st.port && st.token) return st;
  } catch {}
  return null;
}

function checkExistingWorkerAlive() {
  return new Promise(resolve => {
    try {
      const st = readWorkerState();
      if (!st) return resolve(false);
      const req = http.get({
        hostname: '127.0.0.1',
        port: st.port,
        path: '/health',
        timeout: 1000,
      }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(Boolean(parsed && parsed.ok && parsed.service === 'antigravity-computer-use-worker' && (!st.pid || parsed.pid === st.pid)));
          } catch { resolve(false); }
        });
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    } catch {
      resolve(false);
    }
  });
}

function buildRunAsCommand(scriptPath, stateDir, launcherExePath) {
  const escScript = String(scriptPath).replace(/'/g, "''");
  const escDir = String(stateDir).replace(/'/g, "''");
  if (launcherExePath && fs.existsSync(launcherExePath)) {
    const escExe = String(launcherExePath).replace(/'/g, "''");
    return `Start-Process -FilePath '${escExe}' -Verb RunAs -ArgumentList @('${escScript}','${escDir}')`;
  }
  return `Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','${escScript}','-StateDir','${escDir}')`;
}

function spawnElevatedWorker() {
  return new Promise(resolve => {
    try {
      const launcherExe = ensureLauncherExe(RUNTIME_DIR);
      const psCmd = buildRunAsCommand(WORKER_DST, RUNTIME_DIR, launcherExe);
      const launcher = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd], {
        detached: false,
        stdio: 'ignore',
        windowsHide: true,
      });
      launcher.on('error', () => resolve(false));
      launcher.on('exit', code => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

function spawnStandardWorker() {
  if (workerChild && !workerChild.killed) return;
  try {
    workerChild = spawn('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', WORKER_DST, '-StateDir', RUNTIME_DIR,
    ], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    workerChild.on('exit', () => { workerChild = null; });
    workerChild.on('error', () => { workerChild = null; });
  } catch {
    workerChild = null;
  }
}

async function startBackgroundWorker() {
  if (process.platform !== 'win32') return;
  if (!fs.existsSync(WORKER_DST)) return;
  if (startInFlight) return;
  if (await checkExistingWorkerAlive()) return;

  startInFlight = true;
  try {
    try { if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE); } catch {}
    // 1) 앱 시작 시 관리자 권한(UAC RunAs)으로 무창 백그라운드 기동 시도
    const elevatedLaunched = await spawnElevatedWorker();
    if (elevatedLaunched) {
      // UAC 승인 후 워커가 /health 준비될 때까지 대기 (최대 10초)
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 300));
        if (await checkExistingWorkerAlive()) return;
      }
    }
    // 2) UAC 취소(아니오) 또는 실패 시 일반 권한 무창 워커로 안전 폴백
    if (!await checkExistingWorkerAlive()) {
      spawnStandardWorker();
    }
  } finally {
    startInFlight = false;
  }
}

function requestGracefulShutdown() {
  try {
    const st = readWorkerState();
    if (!st) return;
    const req = http.request({
      hostname: '127.0.0.1',
      port: st.port,
      path: '/shutdown',
      method: 'POST',
      headers: {
        'X-AG-CU-Token': st.token,
        'Content-Length': 0,
      },
      timeout: 800,
    });
    req.on('error', () => {});
    req.on('timeout', () => { try { req.destroy(); } catch {} });
    req.end();
  } catch {}
}

function stopBackgroundWorker() {
  // 관리자 권한 워커는 process.kill() 시 EPERM이 나므로 /shutdown API로 안전 종료
  requestGracefulShutdown();
  if (workerChild && !workerChild.killed) {
    try { workerChild.kill(); } catch {}
    workerChild = null;
  }
}

function isValidLocalSettingsSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    const u = new URL(frame.url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

if (ipcMain && typeof ipcMain.handle === 'function') {
  ipcMain.handle('ag-ko-computer-use-get-settings', async (event) => {
    if (!isValidLocalSettingsSender(event)) return { enabled: true, running: false, elevated: false };
    const cfg = loadSettings();
    const running = await checkExistingWorkerAlive();
    const st = running ? readWorkerState() : null;
    return {
      enabled: cfg.enabled,
      running,
      elevated: Boolean(st && st.elevated),
    };
  });

  ipcMain.handle('ag-ko-computer-use-set-enabled', async (event, enabled) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false };
    const cfg = saveSettings({ enabled: Boolean(enabled) });
    if (cfg.enabled) {
      await startBackgroundWorker();
    } else {
      stopBackgroundWorker();
    }
    const running = await checkExistingWorkerAlive();
    const st = running ? readWorkerState() : null;
    return {
      ok: true,
      enabled: cfg.enabled,
      running,
      elevated: Boolean(st && st.elevated),
    };
  });
}

function init() {
  if (process.platform !== 'win32') return;
  try { syncRuntimeFiles(); } catch (e) { console.warn('[ag-ko] computer_use sync failed:', e && e.message); }
  try { ensureLauncherExe(RUNTIME_DIR); } catch {}
  try { ensureMcpConfigRegistered(); } catch (e) { console.warn('[ag-ko] computer_use mcp register failed:', e && e.message); }
  if (loadSettings().enabled) {
    void startBackgroundWorker();
  }
  app.on('before-quit', stopBackgroundWorker);
}

if (app && typeof app.isReady === 'function') {
  if (app.isReady()) init();
  else app.whenReady().then(init).catch(() => {});
}

module.exports = {
  loadSettings,
  saveSettings,
  ensureLauncherExe,
  buildRunAsCommand,
  syncRuntimeFiles,
  ensureMcpConfigRegistered,
  startBackgroundWorker,
  stopBackgroundWorker,
};
