'use strict';

const { app, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  atomicWriteJson,
  normalizeSettings,
  ensureLauncherExe,
  ensureDefaultSettings,
  syncRuntimeFiles: syncRuntimeFilesCore,
  resolveMcpRuntime,
  registerMcpInFile,
  setupComputerUse,
} = require('./computer_use_setup');

let maskApiKey;
try {
  ({ maskApiKey } = require('./computer_use_stream'));
} catch {
  maskApiKey = (k) => {
    const s = typeof k === 'string' ? k.trim() : '';
    if (!s) return '';
    return s.length <= 8 ? '****' : `${s.slice(0, 4)}...${s.slice(-4)}`;
  };
}

const RUNTIME_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'computer-use');
const STATE_FILE = path.join(RUNTIME_DIR, 'worker.json');
const SETTINGS_FILE = path.join(RUNTIME_DIR, 'settings.json');
const WORKER_DST = path.join(RUNTIME_DIR, 'computer_use_worker.ps1');
const MCP_DST = path.join(RUNTIME_DIR, 'computer_use_mcp.js');

let workerChild = null;
let startInFlight = false;

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return normalizeSettings(parsed);
      }
    }
  } catch {}
  return normalizeSettings({});
}

function saveSettings(patch) {
  const prev = loadSettings();
  const merged = normalizeSettings({ ...prev, ...(patch && typeof patch === 'object' ? patch : {}) });
  atomicWriteJson(SETTINGS_FILE, merged, { mode: 0o600 });
  return merged;
}

function toPublicSettings(cfg) {
  const norm = normalizeSettings(cfg);
  return {
    enabled: norm.enabled,
    streamingEnabled: norm.streamingEnabled,
    hasApiKey: norm.geminiApiKey.length > 0,
    apiKeyMasked: maskApiKey(norm.geminiApiKey),
  };
}

function syncRuntimeFiles() {
  syncRuntimeFilesCore({
    runtimeDir: RUNTIME_DIR,
    srcDir: __dirname,
    assetsDir: path.join(__dirname, '..', 'assets'),
  });
}

function ensureMcpConfigRegistered() {
  const desired = resolveMcpRuntime({
    mcpScriptPath: MCP_DST,
    antigravityExe: process.execPath,
  });
  const configPrimary = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  const configAlt = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
  try { registerMcpInFile(configPrimary, desired); } catch {}
  try { registerMcpInFile(configAlt, desired); } catch {}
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
    if (!isValidLocalSettingsSender(event)) {
      return { enabled: true, streamingEnabled: false, hasApiKey: false, apiKeyMasked: '', running: false, elevated: false };
    }
    const cfg = loadSettings();
    const running = await checkExistingWorkerAlive();
    const st = running ? readWorkerState() : null;
    return {
      ...toPublicSettings(cfg),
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
      ...toPublicSettings(cfg),
      running,
      elevated: Boolean(st && st.elevated),
    };
  });

  ipcMain.handle('ag-ko-computer-use-set-streaming', async (event, payload) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false };
    const patch = {};
    if (payload && typeof payload.streamingEnabled === 'boolean') {
      patch.streamingEnabled = payload.streamingEnabled;
    }
    if (payload && payload.clearApiKey === true) {
      patch.geminiApiKey = '';
    } else if (payload && typeof payload.geminiApiKey === 'string') {
      patch.geminiApiKey = payload.geminiApiKey.trim();
    }
    const cfg = saveSettings(patch);
    const running = await checkExistingWorkerAlive();
    const st = running ? readWorkerState() : null;
    return {
      ok: true,
      ...toPublicSettings(cfg),
      running,
      elevated: Boolean(st && st.elevated),
    };
  });
}

function init() {
  if (process.platform !== 'win32') return;
  try {
    setupComputerUse({
      homeDir: os.homedir(),
      srcDir: __dirname,
      assetsDir: path.join(__dirname, '..', 'assets'),
      rulesDir: path.join(__dirname, '..', 'rules'),
      skillsDir: path.join(__dirname, '..', 'skills'),
      fallbackRuleFile: path.join(__dirname, 'computer-use.md'),
      fallbackSkillFile: path.join(__dirname, 'stream-cu-SKILL.md'),
      antigravityExe: process.execPath,
    });
  } catch (e) {
    console.warn('[ag-ko] computer_use auto setup failed:', e && e.message);
  }
  const cfg = ensureDefaultSettings(SETTINGS_FILE);
  if (cfg.enabled) {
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
