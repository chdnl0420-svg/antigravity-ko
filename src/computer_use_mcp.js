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
const WORKER_SCRIPT = fs.existsSync(path.join(STATE_DIR, 'computer_use_worker.ps1'))
  ? path.join(STATE_DIR, 'computer_use_worker.ps1')
  : path.join(__dirname, 'computer_use_worker.ps1');

const CACHE_TTL_MS = 30 * 1000;
const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
let cachedEnabled = null; // { value: boolean, expiresAt: number }
let cachedWorker = null;  // { state: object, expiresAt: number }

function isComputerUseEnabled(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedEnabled && now < cachedEnabled.expiresAt) {
    return cachedEnabled.value;
  }
  let val = true; // 기본 ON
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      if (parsed && typeof parsed.enabled === 'boolean') val = parsed.enabled;
    }
  } catch {}
  cachedEnabled = { value: val, expiresAt: now + CACHE_TTL_MS };
  return val;
}

function invalidateWorkerCache() {
  cachedWorker = null;
  cachedEnabled = null;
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
  const timeoutMs = action === 'batch' ? 60000 : 25000;
  let st = await ensureWorker(false);
  try {
    const res = await httpRequestJson(st.port, 'POST', '/action', st.token, { action, params }, timeoutMs);
    cachedWorker = { state: st, expiresAt: Date.now() + CACHE_TTL_MS };
    return res;
  } catch (err) {
    // 캐시된 워커가 재시작/종료됐을 수 있으므로 캐시 무효화 후 1회 재연결·재시도
    invalidateWorkerCache();
    if (!isComputerUseEnabled(true)) {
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
  screenshotAfterMs: { type: 'number', description: 'Optional delay in ms (0..5000) after the action to capture and inline a lightweight screenshot in the same turn.' },
  screenshotMonitor: { type: 'number', description: 'Optional monitor index for screenshotAfterMs capture.' },
  screenshotFormat: { type: 'string', enum: ['jpeg', 'png'], description: 'Optional format for screenshotAfterMs (default: jpeg).' },
  screenshotMaxWidth: { type: 'number', description: 'Optional maxWidth for screenshotAfterMs (default: 1280, 0 for original).' },
  inlineImage: { type: 'boolean', description: 'Include inline base64 image in MCP response (default: true).' },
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
    name: 'computer_screenshot',
    description: 'Capture full multi-monitor VirtualScreen (default), a specific monitor by index, or a custom region as a DPI-aware JPEG (default, resized to maxWidth 1280) or PNG, returning both inline image and exact screenWidth/screenHeight coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        monitor: { type: 'number', description: 'Optional monitor index (0, 1, ...) from computer_status.monitors' },
        x: { type: 'number', description: 'Optional left coordinate (supports negative multi-monitor coordinates)' },
        y: { type: 'number', description: 'Optional top coordinate' },
        width: { type: 'number', description: 'Optional region width' },
        height: { type: 'number', description: 'Optional region height' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default: jpeg)' },
        maxWidth: { type: 'number', description: 'Resize width cap in px (default: 1280; 0 = original resolution)' },
        quality: { type: 'number', description: 'JPEG quality 10..100 (default: 80)' },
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
    description: 'Move (if x,y provided) and click/double-click mouse button. Supports optional screenshotAfterMs for 1-turn visual verification.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Default: left' },
        clicks: { type: 'number', description: '1 for single click, 2 for double click' },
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
    description: 'Execute up to 30 sequential desktop actions (focus_window, click, mouse_move, drag, scroll, type_text, press_key, wait, screenshot) in a single turn. Stops immediately on Esc emergency stop or step failure, and returns inline image if a screenshot step ran.',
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
];

const ACTION_MAP = {
  computer_status: 'status',
  computer_resume: 'resume',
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
      const args = (params && params.arguments && typeof params.arguments === 'object') ? params.arguments : {};
      const inlineImage = args.inlineImage !== false;
      const res = await callWorker(action, args);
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
          maxWidth: typeof args.screenshotMaxWidth === 'number' ? args.screenshotMaxWidth : 1280,
          quality: 80,
        };
        if (typeof args.screenshotMonitor === 'number') shotParams.monitor = args.screenshotMonitor;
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
