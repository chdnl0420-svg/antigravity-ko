'use strict';

const { app, ipcMain, BrowserWindow, safeStorage } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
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
const { createSecureLoginVault, decryptRelayEnvelope } = require('./secure_login_vault');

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
const BRIDGE_STATE_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'secure_login_bridge.json');

const secureVault = createSecureLoginVault({ safeStorage });
let loginBridgeServer = null;
let loginBridgeToken = '';
let relayPollTimer = null;
let relayPollInFlight = false;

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

function callWorkerFillSecret(payload) {
  return new Promise((resolve) => {
    const cfg = loadSettings();
    if (!cfg.enabled) {
      return resolve({ ok: false, error: 'DISABLED', message: '설정에서 컴퓨터 사용 기능이 꺼져 있습니다.' });
    }
    const st = readWorkerState();
    if (!st || !st.port || !st.token) {
      return resolve({ ok: false, error: 'WORKER_UNAVAILABLE', message: '컴퓨터 사용 백그라운드 워커가 실행 중이 아닙니다.' });
    }
    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port: st.port,
      path: '/fill_secret',
      method: 'POST',
      headers: {
        'X-AG-CU-Token': st.token,
        'Content-Type': 'application/json',
        'Content-Length': bodyBuf.length,
      },
      timeout: 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(parsed && typeof parsed === 'object' ? parsed : { ok: false, error: 'INVALID_WORKER_RESPONSE' });
        } catch {
          resolve({ ok: false, error: 'INVALID_WORKER_RESPONSE', message: '워커 응답 파싱에 실패했습니다.' });
        }
      });
    });
    req.on('error', () => resolve({ ok: false, error: 'WORKER_UNAVAILABLE', message: '컴퓨터 사용 워커에 연결할 수 없습니다.' }));
    req.on('timeout', () => { try { req.destroy(); } catch {} resolve({ ok: false, error: 'WORKER_TIMEOUT', message: '워커 입력 시간이 초과되었습니다.' }); });
    req.write(bodyBuf);
    req.end();
  });
}

function broadcastToLocalWindows(channel, data) {
  try {
    if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win || win.isDestroyed()) continue;
      const wc = win.webContents;
      if (!wc || wc.isDestroyed()) continue;
      try {
        const u = new URL(wc.getURL());
        if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
          wc.send(channel, data);
        }
      } catch {}
    }
  } catch {}
}

function isTimingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('BODY_TOO_LARGE'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function startSecureLoginBridge() {
  if (loginBridgeServer) return;
  sweepStaleRelayResponses(true);
  loginBridgeToken = crypto.randomBytes(32).toString('hex');
  loginBridgeServer = http.createServer(async (req, res) => {
    const sendJson = (code, obj) => {
      const buf = Buffer.from(JSON.stringify(obj), 'utf8');
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length });
      res.end(buf);
    };
    try {
      const auth = String(req.headers.authorization || '');
      const expected = `Bearer ${loginBridgeToken}`;
      if (!isTimingSafeEqual(auth, expected)) {
        return sendJson(401, { ok: false, error: 'UNAUTHORIZED' });
      }

      if (req.method === 'GET' && req.url === '/vault/list') {
        return sendJson(200, { ok: true, entries: secureVault.listMetadata() });
      }

      if (req.method === 'POST' && req.url === '/vault/fill') {
        const body = await readJsonBody(req);
        const vaultId = typeof body?.vaultId === 'string' ? body.vaultId.trim() : '';
        if (!vaultId) return sendJson(400, { ok: false, error: 'MISSING_VAULT_ID', message: 'vaultId가 필요합니다.' });
        let entry;
        try {
          entry = secureVault.getDecryptedEntry(vaultId);
        } catch (err) {
          return sendJson(500, { ok: false, error: err?.code || 'DECRYPT_FAILED', message: err?.message || '복호화에 실패했습니다.' });
        }
        if (!entry) return sendJson(404, { ok: false, error: 'VAULT_NOT_FOUND', message: '저장된 보안 로그인을 찾을 수 없습니다.' });
        if (!await checkExistingWorkerAlive()) {
          await startBackgroundWorker();
        }
        const fillRes = await callWorkerFillSecret({
          username: entry.username,
          password: entry.password,
          usernameX: body.usernameX,
          usernameY: body.usernameY,
          passwordX: body.passwordX,
          passwordY: body.passwordY,
          submitX: body.submitX,
          submitY: body.submitY,
          pressEnter: body.pressEnter !== false,
        });
        entry.username = '';
        entry.password = '';
        return sendJson(200, {
          ok: fillRes.ok === true,
          vaultId,
          filled: fillRes.ok === true,
          error: fillRes.error,
          message: fillRes.message,
        });
      }

      if (req.method === 'POST' && req.url === '/vault/request') {
        const body = await readJsonBody(req);
        const timeoutSec = typeof body?.timeoutSeconds === 'number' && Number.isFinite(body.timeoutSeconds)
          ? Math.min(300, Math.max(10, Math.round(body.timeoutSeconds)))
          : 180;
        const pending = secureVault.createPendingRequest({
          label: body.label,
          domain: body.domain,
          mode: 'desktop',
          usernameX: body.usernameX,
          usernameY: body.usernameY,
          passwordX: body.passwordX,
          passwordY: body.passwordY,
          submitX: body.submitX,
          submitY: body.submitY,
          pressEnter: body.pressEnter !== false,
          timeoutMs: timeoutSec * 1000,
        });
        ensureRelayWatcher();
        broadcastToLocalWindows('ag-ko-secure-login-request', pending.publicRequest);
        const result = await pending.promise;
        broadcastToLocalWindows('ag-ko-secure-login-resolved', { requestId: pending.requestId });
        if (secureVault.listPendingRequests().length === 0) stopRelayWatcher();
        return sendJson(200, result);
      }

      // AntigravityChromeExt 로컬 Node MCP 브릿지 전용 (127.0.0.1 + Bearer 토큰 인증 통과 시에만 허용, 로그 0건)
      if (req.method === 'POST' && req.url === '/vault/chrome_resolve') {
        const body = await readJsonBody(req);
        const vaultId = typeof body?.vaultId === 'string' ? body.vaultId.trim() : '';
        if (!vaultId) return sendJson(400, { ok: false, error: 'MISSING_VAULT_ID', message: 'vaultId가 필요합니다.' });
        let entry;
        try {
          entry = secureVault.getDecryptedEntry(vaultId);
        } catch (err) {
          return sendJson(500, { ok: false, error: err?.code || 'DECRYPT_FAILED', message: err?.message || '복호화에 실패했습니다.' });
        }
        if (!entry) return sendJson(404, { ok: false, error: 'VAULT_NOT_FOUND', message: '저장된 보안 로그인을 찾을 수 없습니다.' });
        const payloadOut = {
          ok: true,
          vaultId: entry.id,
          username: entry.username,
          password: entry.password,
        };
        entry.username = '';
        entry.password = '';
        return sendJson(200, payloadOut);
      }

      if (req.method === 'POST' && req.url === '/vault/chrome_request') {
        const body = await readJsonBody(req);
        const timeoutSec = typeof body?.timeoutSeconds === 'number' && Number.isFinite(body.timeoutSeconds)
          ? Math.min(300, Math.max(10, Math.round(body.timeoutSeconds)))
          : 180;
        const pending = secureVault.createPendingRequest({
          label: body.label,
          domain: body.domain,
          mode: 'chrome',
          timeoutMs: timeoutSec * 1000,
        });
        ensureRelayWatcher();
        broadcastToLocalWindows('ag-ko-secure-login-request', pending.publicRequest);
        const result = await pending.promise;
        broadcastToLocalWindows('ag-ko-secure-login-resolved', { requestId: pending.requestId });
        if (secureVault.listPendingRequests().length === 0) stopRelayWatcher();
        return sendJson(200, result);
      }

      return sendJson(404, { ok: false, error: 'NOT_FOUND' });
    } catch (err) {
      return sendJson(400, { ok: false, error: err?.code || 'BAD_REQUEST', message: '요청 처리에 실패했습니다.' });
    }
  });

  loginBridgeServer.listen(0, '127.0.0.1', () => {
    try {
      const addr = loginBridgeServer.address();
      if (addr && typeof addr === 'object' && addr.port) {
        atomicWriteJson(BRIDGE_STATE_FILE, {
          port: addr.port,
          token: loginBridgeToken,
          pid: process.pid,
        }, { mode: 0o600 });
      }
    } catch {}
  });
}

async function handleSecureLoginSubmit(payload) {
  const reqId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : '';
  const username = typeof payload?.username === 'string' ? payload.username : '';
  const password = typeof payload?.password === 'string' ? payload.password : '';
  const saveForReuse = payload?.saveForReuse !== false;

  // 기본 입력 검증은 pending 요청을 소비(takePendingRequest)하기 전에 수행한다.
  if (!reqId) {
    return { ok: false, error: 'REQUEST_EXPIRED', message: '유효한 보안 로그인 요청 ID가 없습니다.' };
  }
  if (!password) {
    return { ok: false, error: 'EMPTY_PASSWORD', message: '비밀번호를 입력해 주세요.' };
  }

  const pending = secureVault.takePendingRequest(reqId);
  if (!pending) {
    return { ok: false, error: 'REQUEST_EXPIRED', message: '보안 로그인 요청이 만료되었거나 존재하지 않습니다.' };
  }

  let outcome = { ok: false, error: 'SUBMIT_FAILED', message: '보안 로그인 처리 중 오류가 발생했습니다.' };
  try {
    const label = (typeof payload?.label === 'string' && payload.label.trim())
      ? payload.label.trim()
      : (pending.label || '로그인');
    const domain = (typeof payload?.domain === 'string' && payload.domain.trim())
      ? payload.domain.trim()
      : (pending.domain || '');

    let savedMeta = null;
    if (saveForReuse) {
      try {
        savedMeta = secureVault.saveEntry({ label, domain, username, password });
      } catch (err) {
        outcome = {
          ok: false,
          error: err?.code || 'ENCRYPTION_UNAVAILABLE',
          message: err?.message || 'OS 암호화 저장에 실패했습니다.',
        };
        return outcome;
      }
    }

    if (pending.mode === 'chrome') {
      // 크롬 확장 브릿지(CDP)가 실제 DOM 입력을 수행하므로 pending.resolve()에만 자격 증명을 전달하고,
      // 렌더러 IPC 반환값에는 실제 입력 완료 전임을 명확히 구분(filled: false, relayed: true)하며 원문은 비노출한다.
      outcome = {
        ok: true,
        vaultId: savedMeta ? savedMeta.id : null,
        saved: Boolean(savedMeta),
        username,
        password,
      };
      return {
        ok: true,
        vaultId: savedMeta ? savedMeta.id : null,
        saved: Boolean(savedMeta),
        filled: false,
        relayed: true,
        entries: secureVault.listMetadata(),
      };
    }

    if (!await checkExistingWorkerAlive()) {
      await startBackgroundWorker();
    }
    const fillRes = await callWorkerFillSecret({
      username,
      password,
      ...pending.fillSpec,
    });

    outcome = {
      ok: fillRes.ok === true,
      vaultId: savedMeta ? savedMeta.id : null,
      saved: Boolean(savedMeta),
      filled: fillRes.ok === true,
      error: fillRes.error,
      message: fillRes.message,
    };

    return {
      ...outcome,
      entries: secureVault.listMetadata(),
    };
  } catch (err) {
    outcome = {
      ok: false,
      error: err?.code || 'SUBMIT_FAILED',
      message: '보안 로그인 처리에 실패했습니다.',
    };
    return outcome;
  } finally {
    try { pending.resolve(outcome); } catch {}
    broadcastToLocalWindows('ag-ko-secure-login-resolved', { requestId: reqId });
    if (secureVault.listPendingRequests().length === 0) stopRelayWatcher();
  }
}

function sweepStaleRelayResponses(removeAll = false) {
  try {
    const dir = secureVault.relayDir;
    if (!dir || !fs.existsSync(dir)) return;
    const activeIds = removeAll
      ? new Set()
      : new Set(secureVault.listPendingRequests().map(r => r.requestId));
    for (const name of fs.readdirSync(dir)) {
      const m = /^secure_login_response_([A-Za-z0-9_-]+)\.json$/.exec(name);
      if (!m) continue;
      if (removeAll || !activeIds.has(m[1])) {
        try { fs.unlinkSync(path.join(dir, name)); } catch {}
      }
    }
  } catch {}
}

function stopRelayWatcher() {
  if (relayPollTimer) {
    clearInterval(relayPollTimer);
    relayPollTimer = null;
  }
  sweepStaleRelayResponses(false);
}

function ensureRelayWatcher() {
  if (relayPollTimer) return;
  relayPollTimer = setInterval(async () => {
    if (relayPollInFlight) return;
    const list = secureVault.listPendingRequests();
    if (list.length === 0) {
      stopRelayWatcher();
      return;
    }
    relayPollInFlight = true;
    try {
      for (const req of list) {
        const respPath = path.join(secureVault.relayDir, `secure_login_response_${req.requestId}.json`);
        if (!fs.existsSync(respPath)) continue;
        let raw = '';
        try {
          raw = fs.readFileSync(respPath, 'utf8');
        } finally {
          // 발견 즉시 응답 파일을 삭제해 암호문 잔존 시간을 최소화한다.
          try { fs.unlinkSync(respPath); } catch {}
        }
        let envelope = null;
        try { envelope = JSON.parse(raw); } catch { continue; }
        if (!envelope || typeof envelope !== 'object') continue;
        if (envelope.cancelled === true) {
          secureVault.cancelPendingRequest(req.requestId);
          broadcastToLocalWindows('ag-ko-secure-login-resolved', { requestId: req.requestId });
          continue;
        }
        const peeked = secureVault.peekPendingRequest(req.requestId);
        if (!peeked || !peeked.privateKeyPem) continue;
        let decrypted;
        try {
          decrypted = decryptRelayEnvelope(envelope, peeked.privateKeyPem, req.requestId);
        } catch {
          continue;
        }
        await handleSecureLoginSubmit({
          requestId: req.requestId,
          label: peeked.label,
          domain: peeked.domain,
          username: decrypted.username,
          password: decrypted.password,
          saveForReuse: decrypted.saveForReuse !== false,
        });
      }
    } catch {} finally {
      relayPollInFlight = false;
    }
  }, 400);
}

function stopSecureLoginBridge() {
  stopRelayWatcher();
  try { secureVault.dispose(); } catch {}
  sweepStaleRelayResponses(true);
  if (loginBridgeServer) {
    try { loginBridgeServer.close(); } catch {}
    loginBridgeServer = null;
  }
  try { if (fs.existsSync(BRIDGE_STATE_FILE)) fs.unlinkSync(BRIDGE_STATE_FILE); } catch {}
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

  ipcMain.handle('ag-ko-secure-login-list', async (event) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false, entries: [], pending: [] };
    return {
      ok: true,
      entries: secureVault.listMetadata(),
      pending: secureVault.listPendingRequests(),
    };
  });

  ipcMain.handle('ag-ko-secure-login-submit', async (event, payload) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false, error: 'UNAUTHORIZED' };
    return handleSecureLoginSubmit(payload);
  });

  ipcMain.handle('ag-ko-secure-login-cancel', async (event, payload) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false };
    const reqId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : '';
    if (reqId) {
      secureVault.cancelPendingRequest(reqId);
      broadcastToLocalWindows('ag-ko-secure-login-resolved', { requestId: reqId });
    }
    return { ok: true };
  });

  ipcMain.handle('ag-ko-secure-login-delete', async (event, payload) => {
    if (!isValidLocalSettingsSender(event)) return { ok: false };
    const vaultId = typeof payload?.vaultId === 'string' ? payload.vaultId.trim() : '';
    const res = secureVault.deleteEntry(vaultId);
    return { ok: true, deleted: res.deleted, entries: secureVault.listMetadata() };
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
      fallbackSkillFile: path.join(__dirname, 'stream-computer-use-SKILL.md'),
      antigravityExe: process.execPath,
    });
  } catch (e) {
    console.warn('[ag-ko] computer_use auto setup failed:', e && e.message);
  }
  const cfg = ensureDefaultSettings(SETTINGS_FILE);
  if (cfg.enabled) {
    void startBackgroundWorker();
  }
  try { startSecureLoginBridge(); } catch (e) {
    console.warn('[ag-ko] secure login bridge failed:', e && e.message);
  }
  app.on('before-quit', () => {
    stopSecureLoginBridge();
    stopBackgroundWorker();
  });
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
