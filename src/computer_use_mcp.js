#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const STATE_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'computer-use');
const STATE_FILE = path.join(STATE_DIR, 'worker.json');
const SETTINGS_FILE = path.join(STATE_DIR, 'settings.json');
const LOGIN_BRIDGE_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'secure_login_bridge.json');
const WORKER_SCRIPT = fs.existsSync(path.join(STATE_DIR, 'computer_use_worker.ps1'))
  ? path.join(STATE_DIR, 'computer_use_worker.ps1')
  : path.join(__dirname, 'computer_use_worker.ps1');
const STREAM_MODULE_PATH = fs.existsSync(path.join(STATE_DIR, 'computer_use_stream.js'))
  ? path.join(STATE_DIR, 'computer_use_stream.js')
  : path.join(__dirname, 'computer_use_stream.js');

let streamEngine = null;
try {
  streamEngine = require(STREAM_MODULE_PATH);
} catch {
  try { streamEngine = require('./computer_use_stream'); } catch {}
}

const CACHE_TTL_MS = 30 * 1000;
const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const READ_ONLY_ACTIONS = new Set(['status', 'screenshot', 'list_windows']);
const UNREACHED_CONNECT_CODES = new Set(['ECONNREFUSED', 'ENOENT', 'EADDRNOTAVAIL']);
let cachedSettingsMtime = -1;
let cachedSettingsVal = { enabled: true, streamingEnabled: false, geminiApiKey: '' };
let cachedWorker = null; // { state: object, expiresAt: number }

function readSettings() {
  try {
    const st = fs.statSync(SETTINGS_FILE);
    if (st.mtimeMs === cachedSettingsMtime) {
      return cachedSettingsVal;
    }
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    const val = {
      enabled: parsed && typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      streamingEnabled: parsed?.streamingEnabled === true,
      geminiApiKey: typeof parsed?.geminiApiKey === 'string' ? parsed.geminiApiKey.trim() : '',
      streamingModel: typeof parsed?.streamingModel === 'string' ? parsed.streamingModel.trim() : '',
    };
    cachedSettingsMtime = st.mtimeMs;
    cachedSettingsVal = val;
    return val;
  } catch {
    cachedSettingsMtime = -1;
    cachedSettingsVal = { enabled: true, streamingEnabled: false, geminiApiKey: '', streamingModel: '' };
    return cachedSettingsVal;
  }
}

function isComputerUseEnabled() {
  return readSettings().enabled !== false;
}

function invalidateWorkerCache() {
  cachedWorker = null;
}

function computeActionTimeoutMs(action, params) {
  if (action !== 'batch') return 25000;
  const steps = Array.isArray(params?.steps) ? params.steps : [];
  let totalWaitMs = 0;
  for (const s of steps) {
    if (s && s.action === 'wait' && typeof s.ms === 'number' && Number.isFinite(s.ms)) {
      totalWaitMs += Math.min(5000, Math.max(0, Math.round(s.ms)));
    }
  }
  const raw = totalWaitMs + steps.length * 1000 + 15000;
  return Math.min(180000, Math.max(30000, raw));
}

function readWorkerState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (data && data.port && data.token) return data;
  } catch {}
  return null;
}

function httpRequestJson(port, method, reqPath, token, bodyObj, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const bodyBuf = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = {};
    if (token) headers['X-AG-CU-Token'] = token;
    if (bodyBuf) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = bodyBuf.length;
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers,
      timeout: timeoutMs,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (e) {
          reject(new Error(`워커 응답 파싱 실패: ${e.message}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('워커 응답 시간 초과')); });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function readLoginBridgeState() {
  try {
    if (!fs.existsSync(LOGIN_BRIDGE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(LOGIN_BRIDGE_FILE, 'utf8'));
    if (data && data.port && data.token) return data;
  } catch {}
  return null;
}

function callLoginBridge(method, reqPath, bodyObj, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const st = readLoginBridgeState();
    if (!st) {
      return resolve({
        ok: false,
        error: 'LOGIN_BRIDGE_UNAVAILABLE',
        message: 'Antigravity 데스크톱 앱이 실행 중이 아니거나 보안 로그인 브릿지가 준비되지 않았습니다.',
      });
    }
    const bodyBuf = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = { Authorization: `Bearer ${st.token}` };
    if (bodyBuf) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = bodyBuf.length;
    }
    const req = http.request({
      hostname: '127.0.0.1',
      port: st.port,
      path: reqPath,
      method,
      headers,
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          resolve({ ok: false, error: 'BRIDGE_PARSE_ERROR', message: '보안 로그인 브릿지 응답 파싱에 실패했습니다.' });
        }
      });
    });
    req.on('error', () => resolve({
      ok: false,
      error: 'LOGIN_BRIDGE_UNAVAILABLE',
      message: 'Antigravity 데스크톱 앱 보안 로그인 브릿지에 연결할 수 없습니다.',
    }));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve({ ok: false, error: 'LOGIN_BRIDGE_TIMEOUT', message: '보안 로그인 응답 시간이 초과되었습니다.' });
    });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

async function checkAlive(state) {
  if (!state || !state.port) return false;
  try {
    const h = await httpRequestJson(state.port, 'GET', '/health', null, undefined, 1200);
    return Boolean(h && h.ok && h.service === 'antigravity-computer-use-worker' && (!state.pid || h.pid === state.pid));
  } catch {
    return false;
  }
}

let startingPromise = null;
async function ensureWorker(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedWorker && now < cachedWorker.expiresAt) {
    return cachedWorker.state;
  }
  const existing = readWorkerState();
  if (existing && await checkAlive(existing)) {
    cachedWorker = { state: existing, expiresAt: Date.now() + CACHE_TTL_MS };
    return existing;
  }

  if (startingPromise) return startingPromise;
  startingPromise = (async () => {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    try { if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE); } catch {}
    if (!fs.existsSync(WORKER_SCRIPT)) {
      throw new Error(`computer_use_worker.ps1을 찾을 수 없습니다: ${WORKER_SCRIPT}`);
    }
    // Windows에서 detached:true + powershell.exe는 즉시 종료/블록될 수 있으므로 detached:false + windowsHide:true 사용
    const child = spawn('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', WORKER_SCRIPT, '-StateDir', STATE_DIR,
    ], {
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 200));
      const st = readWorkerState();
      if (st && await checkAlive(st)) {
        cachedWorker = { state: st, expiresAt: Date.now() + CACHE_TTL_MS };
        return st;
      }
    }
    let detail = '';
    try {
      const errLog = path.join(STATE_DIR, 'worker.err.log');
      if (fs.existsSync(errLog)) detail = ' | ' + fs.readFileSync(errLog, 'utf8').trim().slice(-300);
    } catch {}
    throw new Error('Computer Use 백그라운드 워커 기동 시간 초과' + detail);
  })();

  try {
    return await startingPromise;
  } finally {
    startingPromise = null;
  }
}

async function callWorker(action, params = {}) {
  if (!isComputerUseEnabled()) {
    return {
      ok: false,
      error: 'DISABLED',
      message: '설정에서 컴퓨터 사용 기능이 꺼져 있습니다.',
    };
  }
  const timeoutMs = computeActionTimeoutMs(action, params);
  let st = await ensureWorker(false);
  try {
    const res = await httpRequestJson(st.port, 'POST', '/action', st.token, { action, params }, timeoutMs);
    cachedWorker = { state: st, expiresAt: Date.now() + CACHE_TTL_MS };
    return res;
  } catch (err) {
    // 캐시 무효화는 항상 수행하되, 비멱등 입력 액션의 중복 실행 방지를 위해
    // 워커 미도달 연결 오류(ECONNREFUSED/ENOENT/EADDRNOTAVAIL) 또는 읽기 전용 액션일 때만 1회 재시도
    invalidateWorkerCache();
    const canRetry = UNREACHED_CONNECT_CODES.has(err && err.code) || READ_ONLY_ACTIONS.has(action);
    if (!canRetry) throw err;
    if (!isComputerUseEnabled()) {
      return {
        ok: false,
        error: 'DISABLED',
        message: '설정에서 컴퓨터 사용 기능이 꺼져 있습니다.',
      };
    }
    st = await ensureWorker(true);
    return httpRequestJson(st.port, 'POST', '/action', st.token, { action, params }, timeoutMs);
  }
}

async function callEndSession() {
  const st = (cachedWorker && cachedWorker.state) ? cachedWorker.state : readWorkerState();
  if (!st || !st.port || !st.token) {
    return {
      ok: true,
      overlayActive: false,
      cursorActive: false,
      message: '활성 컴퓨터 사용 세션이 없습니다.',
    };
  }
  try {
    return await httpRequestJson(st.port, 'POST', '/end_session', st.token, {}, 5000);
  } catch (err) {
    invalidateWorkerCache();
    // 워커를 새로 기동하지 않고 상태 파일만 재읽기해 포트가 변경된 경우에만 1회 재시도
    const fresh = readWorkerState();
    if (fresh && fresh.port && fresh.token && (fresh.port !== st.port || fresh.token !== st.token)) {
      try {
        return await httpRequestJson(fresh.port, 'POST', '/end_session', fresh.token, {}, 5000);
      } catch (retryErr) {
        err = retryErr;
      }
    }
    if (UNREACHED_CONNECT_CODES.has(err && err.code)) {
      return {
        ok: true,
        overlayActive: false,
        cursorActive: false,
        message: '컴퓨터 사용 워커가 실행 중이 아닙니다.',
      };
    }
    return {
      ok: false,
      error: (err && err.code) || 'END_SESSION_FAILED',
      message: (err && err.message) ? err.message : String(err),
    };
  }
}

function buildToolResultContent(res, inlineImage = true) {
  const content = [{ type: 'text', text: JSON.stringify(res, null, 2) }];
  if (inlineImage === false || !res || typeof res !== 'object') return content;
  const shot = (res.path && (res.mimeType || res.imageWidth || res.width))
    ? res
    : (res.lastScreenshot && res.lastScreenshot.path)
      ? res.lastScreenshot
      : (res.screenshot && res.screenshot.path)
        ? res.screenshot
        : null;
  if (!shot || !shot.path) return content;
  try {
    const stat = fs.statSync(shot.path);
    if (stat.isFile() && stat.size > 0 && stat.size <= MAX_INLINE_IMAGE_BYTES) {
      const buf = fs.readFileSync(shot.path);
      const ext = path.extname(shot.path).toLowerCase();
      const mimeType = shot.mimeType || (ext === '.png' ? 'image/png' : 'image/jpeg');
      content.push({ type: 'image', data: buf.toString('base64'), mimeType });
    }
  } catch {}
  return content;
}

const SCREENSHOT_AFTER_PROPS = {
  screenshotAfterMs: { type: 'number', description: 'Optional delay in ms (0..5000) after the action to capture a lightweight screenshot in the same turn.' },
  screenshotMonitor: { type: 'number', description: 'Optional monitor index for screenshotAfterMs capture.' },
  screenshotHwnd: { type: 'number', description: 'Optional window hwnd to crop screenshotAfterMs to that window bounds (returns cropX/cropY/cropWidth/cropHeight).' },
  screenshotWindowTitle: { type: 'string', description: 'Optional window title substring to crop screenshotAfterMs to that window bounds.' },
  screenshotFormat: { type: 'string', enum: ['jpeg', 'png'], description: 'Optional format for screenshotAfterMs (default: jpeg).' },
  screenshotMaxWidth: { type: 'number', description: 'Optional maxWidth for screenshotAfterMs (320+ or 0 for original; choose by task: 640 fast movement/big buttons, 960 normal UI/forms [default], 1280+ fine text/dense tables).' },
  screenshotQuality: { type: 'number', description: 'Optional JPEG quality 30..100 for screenshotAfterMs (choose by task: 50 fast, 65 balanced [default], 80 fine text).' },
  screenshotInline: { type: 'boolean', description: 'Include inline base64 image for screenshotAfterMs (default: true; set false to return path only without base64 overhead).' },
  inlineImage: { type: 'boolean', description: 'Alias for screenshotInline (default: true).' },
};

const TOOLS = [
  {
    name: 'computer_status',
    description: 'Check Computer Use worker status, virtualScreen bounds, all monitors array, mouse position, elevated flag, overlay/cursor state, and Esc emergencyStopped flag.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_resume',
    description: 'Clear Esc emergency stop state so mouse/keyboard/window automation can resume.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_end_session',
    description: 'Hide the Computer Use overlay/border and restore the normal Windows cursor without changing Esc emergencyStopped state. Do NOT call between intermediate steps — call ONCE only when all computer-use tasks are completely finished.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_screenshot',
    description: 'Capture full multi-monitor VirtualScreen (default), a specific monitor by index, or a custom region as a DPI-aware JPEG (default, resized to maxWidth 1280) or PNG, returning both inline image and exact screenWidth/screenHeight coordinates. Keep the session active across steps and call computer_end_session once only when all computer-use work is finished.',
    inputSchema: {
      type: 'object',
      properties: {
        monitor: { type: 'number', description: 'Optional monitor index (0, 1, ...) from computer_status.monitors' },
        hwnd: { type: 'number', description: 'Optional window hwnd to crop capture to that window bounds (returns cropX/cropY/cropWidth/cropHeight)' },
        windowTitle: { type: 'string', description: 'Optional window title substring to crop capture to that window bounds' },
        x: { type: 'number', description: 'Optional left coordinate (supports negative multi-monitor coordinates)' },
        y: { type: 'number', description: 'Optional top coordinate' },
        width: { type: 'number', description: 'Optional region width' },
        height: { type: 'number', description: 'Optional region height' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default: jpeg; use png for lossless fine text)' },
        maxWidth: { type: 'number', description: 'Resize width cap in px (320+ or 0 = original; choose by task: 640 fast movement/big buttons, 960 normal UI/forms, 1280+ fine text/dense UI [default: 1280])' },
        quality: { type: 'number', description: 'JPEG quality 30..100 (50 fast, 65 balanced, 80 fine text [default: 80])' },
        inlineImage: { type: 'boolean', description: 'Return inline base64 image in MCP content (default: true)' },
        savePath: { type: 'string', description: 'Optional output file path' },
      },
    },
  },
  {
    name: 'computer_mouse_move',
    description: 'Move mouse cursor to screen coordinates (x, y).',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'computer_click',
    description: 'Move (if x,y provided) and click/double-click mouse button. Supports optional screenshotAfterMs for 1-turn visual verification. Keep the session active across steps and call computer_end_session once only when all computer-use work is finished.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Default: left' },
        clicks: { type: 'number', description: '1 for single click, 2 for double click' },
        holdMs: { type: 'number', description: 'Optional mouse button hold duration in ms (5..200, default: 10)' },
        ...SCREENSHOT_AFTER_PROPS,
      },
    },
  },
  {
    name: 'computer_drag',
    description: 'Smoothly drag mouse from (fromX, fromY) to (toX, toY). Aborts immediately if Esc is pressed.',
    inputSchema: {
      type: 'object',
      properties: {
        fromX: { type: 'number' },
        fromY: { type: 'number' },
        toX: { type: 'number' },
        toY: { type: 'number' },
        durationMs: { type: 'number', description: 'Drag duration in ms (default 220)' },
        ...SCREENSHOT_AFTER_PROPS,
      },
      required: ['fromX', 'fromY', 'toX', 'toY'],
    },
  },
  {
    name: 'computer_scroll',
    description: 'Scroll mouse wheel (deltaY > 0 scrolls up, deltaY < 0 scrolls down; 120 per notch).',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        deltaX: { type: 'number' },
        deltaY: { type: 'number' },
        ...SCREENSHOT_AFTER_PROPS,
      },
      required: ['deltaY'],
    },
  },
  {
    name: 'computer_type_text',
    description: 'Type arbitrary Unicode text (Korean, English, symbols) via SendInput KEYEVENTF_UNICODE.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        ...SCREENSHOT_AFTER_PROPS,
      },
      required: ['text'],
    },
  },
  {
    name: 'computer_press_key',
    description: 'Press a key or shortcut combination (e.g. "Enter", "Ctrl+C", "Alt+Tab", "Win+D", "Escape").',
    inputSchema: {
      type: 'object',
      properties: {
        keys: { type: 'string' },
        ...SCREENSHOT_AFTER_PROPS,
      },
      required: ['keys'],
    },
  },
  {
    name: 'computer_list_windows',
    description: 'List visible top-level desktop windows with hwnd, title, processName, and rect.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_focus_window',
    description: 'Bring a window matching hwnd or titleContains to the foreground.',
    inputSchema: {
      type: 'object',
      properties: {
        hwnd: { type: 'number' },
        titleContains: { type: 'string' },
      },
    },
  },
  {
    name: 'computer_batch',
    description: 'Execute up to 30 sequential desktop actions (focus_window, click, mouse_move, drag, scroll, type_text, press_key, wait, screenshot) in a single turn. Stops immediately on Esc emergency stop or step failure, and returns inline image if a screenshot step ran. Do not turn off the overlay mid-task; call computer_end_session once only when all computer-use work is finished.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          maxItems: 30,
          description: 'Ordered array of step objects, each with an "action" field and its parameters (e.g. { "action": "click", "x": 100, "y": 200 }, { "action": "wait", "ms": 300 }, { "action": "screenshot", "monitor": 0 }).',
          items: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['focus_window', 'click', 'mouse_move', 'drag', 'scroll', 'type_text', 'press_key', 'wait', 'screenshot'],
              },
            },
            required: ['action'],
          },
        },
        inlineImage: { type: 'boolean', description: 'Return inline base64 image from the last screenshot step (default: true).' },
      },
      required: ['steps'],
    },
  },
  {
    name: 'computer_stream_status',
    description: 'Check whether Gemini Live API streaming computer use is enabled and configured (returns enabled, streamingEnabled, hasApiKey, apiKeyMasked, ready). Never exposes the raw API key.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_stream_run',
    description: 'Run a real-time Gemini Live API streaming computer-use session. NEVER call this tool automatically during normal computer-use tasks — 절대 자동 호출 금지, 오직 사용자가 `/stream-computer-use`로 명시 호출했을 때만 실행하세요. Requires enabled=true, streamingEnabled=true, and geminiApiKey configured in settings.',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'Clear goal for the streaming computer-use agent to accomplish.' },
        fps: { type: 'number', description: 'Target screen streaming FPS (0.5..3, default: 1.5).' },
        maxSeconds: { type: 'number', description: 'Maximum session duration in seconds (5..180, default: 60).' },
        maxActions: { type: 'number', description: 'Maximum desktop actions to execute (1..120, default: 40).' },
        monitor: { type: 'number', description: 'Optional monitor index to stream.' },
        windowTitle: { type: 'string', description: 'Optional window title substring to crop and stream.' },
        maxWidth: { type: 'number', description: 'Optional JPEG resize width cap in px (default: 960).' },
        quality: { type: 'number', description: 'Optional JPEG quality 30..100 (default: 60).' },
        inlineImage: { type: 'boolean', description: 'Return inline last screenshot image in MCP response (default: true).' },
      },
      required: ['goal'],
    },
  },
  {
    name: 'computer_login_list',
    description: 'List saved Windows DPAPI-encrypted secure logins (returns metadata only: id, label, domain, updatedAt; NEVER exposes plaintext credentials). Call this first when a login form appears to check if saved credentials can be reused automatically.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'computer_login_fill',
    description: 'Automatically fill saved Windows DPAPI-encrypted username and password into the target desktop coordinates without clipboard or popup. Zero-knowledge: credentials are decrypted only inside the desktop app and typed directly via SendInput.',
    inputSchema: {
      type: 'object',
      properties: {
        vaultId: { type: 'string', description: 'Saved login id from computer_login_list.' },
        usernameX: { type: 'number', description: 'Optional desktop X coordinate of the username input field.' },
        usernameY: { type: 'number', description: 'Optional desktop Y coordinate of the username input field.' },
        passwordX: { type: 'number', description: 'Optional desktop X coordinate of the password input field.' },
        passwordY: { type: 'number', description: 'Optional desktop Y coordinate of the password input field.' },
        submitX: { type: 'number', description: 'Optional desktop X coordinate of the login/submit button.' },
        submitY: { type: 'number', description: 'Optional desktop Y coordinate of the login/submit button.' },
        pressEnter: { type: 'boolean', description: 'Press Enter after typing password if submitX/submitY are omitted (default: true).' },
      },
      required: ['vaultId'],
    },
  },
  {
    name: 'computer_login_request',
    description: 'Show an encrypted secure login request card in the desktop app chat window when no saved login exists. Waits for the user to enter credentials in the encrypted modal, then automatically types them into the target coordinates and optionally saves them with Windows DPAPI for future reuse.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Display name of the site or app requiring login (e.g. "GitHub", "사내 포털").' },
        domain: { type: 'string', description: 'Optional domain or app identifier for future reuse matching.' },
        usernameX: { type: 'number', description: 'Optional desktop X coordinate of the username input field.' },
        usernameY: { type: 'number', description: 'Optional desktop Y coordinate of the username input field.' },
        passwordX: { type: 'number', description: 'Optional desktop X coordinate of the password input field.' },
        passwordY: { type: 'number', description: 'Optional desktop Y coordinate of the password input field.' },
        submitX: { type: 'number', description: 'Optional desktop X coordinate of the login/submit button.' },
        submitY: { type: 'number', description: 'Optional desktop Y coordinate of the login/submit button.' },
        pressEnter: { type: 'boolean', description: 'Press Enter after typing password if submitX/submitY are omitted (default: true).' },
        timeoutSeconds: { type: 'number', description: 'Seconds to wait for user input (10..300, default: 180).' },
      },
      required: ['label'],
    },
  },
];

const ACTION_MAP = {
  computer_status: 'status',
  computer_resume: 'resume',
  computer_end_session: 'end_session',
  computer_screenshot: 'screenshot',
  computer_mouse_move: 'mouse_move',
  computer_click: 'click',
  computer_drag: 'drag',
  computer_scroll: 'scroll',
  computer_type_text: 'type_text',
  computer_press_key: 'press_key',
  computer_list_windows: 'list_windows',
  computer_focus_window: 'focus_window',
  computer_batch: 'batch',
};

const SCREENSHOT_AFTER_TOOLS = new Set([
  'computer_click',
  'computer_type_text',
  'computer_press_key',
  'computer_drag',
  'computer_scroll',
]);

function writeMcpMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleMcpRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  if (!method) return;

  if (method === 'initialize') {
    writeMcpMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'antigravity-computer-use', version: '1.0.0' },
      },
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'initialized') return;
  if (method === 'ping') {
    if (id !== undefined) writeMcpMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    writeMcpMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = (params && params.arguments && typeof params.arguments === 'object') ? params.arguments : {};

    if (toolName === 'computer_stream_status') {
      const settings = readSettings();
      const gate = streamEngine
        ? streamEngine.getStreamingGateStatus(settings)
        : {
            ok: false,
            ready: false,
            enabled: settings.enabled,
            streamingEnabled: settings.streamingEnabled,
            hasApiKey: Boolean(settings.geminiApiKey),
            apiKeyMasked: '',
            error: 'STREAM_ENGINE_MISSING',
            message: 'computer_use_stream.js 모듈을 찾을 수 없습니다.',
          };
      const payload = {
        ok: true,
        enabled: gate.enabled,
        streamingEnabled: gate.streamingEnabled,
        hasApiKey: gate.hasApiKey,
        apiKeyMasked: gate.apiKeyMasked,
        ready: gate.ready,
        model: gate.model,
        error: gate.error,
        message: gate.message,
        settingsPath: SETTINGS_FILE,
      };
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        },
      });
      return;
    }

    if (toolName === 'computer_stream_run') {
      const settings = readSettings();
      const inlineImage = (args.inlineImage !== false) && (args.screenshotInline !== false);
      if (!streamEngine) {
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: 'STREAM_ENGINE_MISSING',
                message: 'computer_use_stream.js 모듈을 찾을 수 없습니다.',
                settingsPath: SETTINGS_FILE,
              }, null, 2),
            }],
          },
        });
        return;
      }
      const gate = streamEngine.getStreamingGateStatus(settings);
      if (!gate.ready) {
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: gate.error,
                message: gate.message,
                enabled: gate.enabled,
                streamingEnabled: gate.streamingEnabled,
                hasApiKey: gate.hasApiKey,
                apiKeyMasked: gate.apiKeyMasked,
                ready: false,
                settingsPath: SETTINGS_FILE,
              }, null, 2),
            }],
          },
        });
        return;
      }
      try {
        const res = await streamEngine.runStreamingComputerUse({
          goal: args.goal,
          callWorker,
          callEndSession,
          settings,
          options: args,
        });
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: res && res.ok === false ? true : undefined,
            content: buildToolResultContent(res, inlineImage),
          },
        });
      } catch (err) {
        const safeErr = streamEngine.redactSecrets
          ? streamEngine.redactSecrets(err && err.message ? err.message : String(err), settings.geminiApiKey)
          : String(err && err.message ? err.message : err);
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Error: ${safeErr}` }],
          },
        });
      }
      return;
    }

    if (toolName === 'computer_login_list') {
      const res = await callLoginBridge('GET', '/vault/list', undefined, 8000);
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: res && res.ok === false ? true : undefined,
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        },
      });
      return;
    }

    if (toolName === 'computer_login_fill') {
      if (!isComputerUseEnabled()) {
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'DISABLED', message: '설정에서 컴퓨터 사용 기능이 꺼져 있습니다.' }, null, 2) }],
          },
        });
        return;
      }
      const res = await callLoginBridge('POST', '/vault/fill', args, 25000);
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: res && res.ok === false ? true : undefined,
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        },
      });
      return;
    }

    if (toolName === 'computer_login_request') {
      if (!isComputerUseEnabled()) {
        writeMcpMessage({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'DISABLED', message: '설정에서 컴퓨터 사용 기능이 꺼져 있습니다.' }, null, 2) }],
          },
        });
        return;
      }
      const timeoutSec = typeof args.timeoutSeconds === 'number' && Number.isFinite(args.timeoutSeconds)
        ? Math.min(300, Math.max(10, Math.round(args.timeoutSeconds)))
        : 180;
      const res = await callLoginBridge('POST', '/vault/request', { ...args, timeoutSeconds: timeoutSec }, (timeoutSec + 15) * 1000);
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: res && res.ok === false ? true : undefined,
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        },
      });
      return;
    }

    const action = ACTION_MAP[toolName];
    if (!action) {
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: `Unknown tool: ${toolName}` }] },
      });
      return;
    }
    try {
      const inlineImage = (args.inlineImage !== false) && (args.screenshotInline !== false);
      const res = toolName === 'computer_end_session'
        ? await callEndSession()
        : await callWorker(action, args);
      if (
        res && res.ok !== false &&
        SCREENSHOT_AFTER_TOOLS.has(toolName) &&
        typeof args.screenshotAfterMs === 'number' &&
        Number.isFinite(args.screenshotAfterMs) &&
        args.screenshotAfterMs >= 0
      ) {
        const delayMs = Math.min(5000, Math.max(0, Math.round(args.screenshotAfterMs)));
        if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
        const shotParams = {
          format: args.screenshotFormat || 'jpeg',
          maxWidth: typeof args.screenshotMaxWidth === 'number' ? args.screenshotMaxWidth : 960,
          quality: typeof args.screenshotQuality === 'number' ? args.screenshotQuality : 65,
        };
        if (typeof args.screenshotMonitor === 'number') shotParams.monitor = args.screenshotMonitor;
        if (typeof args.screenshotHwnd === 'number') shotParams.hwnd = args.screenshotHwnd;
        if (typeof args.screenshotWindowTitle === 'string' && args.screenshotWindowTitle) shotParams.windowTitle = args.screenshotWindowTitle;
        const shotRes = await callWorker('screenshot', shotParams);
        res.screenshot = shotRes;
      }
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: res && res.ok === false ? true : undefined,
          content: buildToolResultContent(res, inlineImage),
        },
      });
    } catch (err) {
      writeMcpMessage({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err && err.message ? err.message : String(err)}` }],
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    writeMcpMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

// Support both newline-delimited JSON and Content-Length framed JSON
if (require.main === module) {
  let inBuf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    inBuf += chunk;
    while (true) {
      const trimmedStart = inBuf.trimStart();
      if (trimmedStart.startsWith('Content-Length:')) {
        const headerEnd = inBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) break;
        const header = inBuf.slice(0, headerEnd);
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) { inBuf = inBuf.slice(headerEnd + 4); continue; }
        const len = parseInt(m[1], 10);
        const bodyStart = headerEnd + 4;
        const rawBuf = Buffer.from(inBuf.slice(bodyStart), 'utf8');
        if (rawBuf.length < len) break;
        const bodyStr = rawBuf.subarray(0, len).toString('utf8');
        inBuf = rawBuf.subarray(len).toString('utf8');
        try { handleMcpRequest(JSON.parse(bodyStr)); } catch {}
      } else {
        const nl = inBuf.indexOf('\n');
        if (nl === -1) break;
        const line = inBuf.slice(0, nl).trim();
        inBuf = inBuf.slice(nl + 1);
        if (!line) continue;
        try { handleMcpRequest(JSON.parse(line)); } catch {}
      }
    }
  });
}

module.exports = {
  TOOLS,
  readSettings,
  isComputerUseEnabled,
  handleMcpRequest,
};
