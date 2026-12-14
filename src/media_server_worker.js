#!/usr/bin/env node
'use strict';

/**
 * Antigravity Mobile Remote - 초경량 HTTP Range 미디어 스트리밍 서버
 * 외부 패키지 없이 Node.js 기본 모듈만 사용합니다.
 *
 * - HTTP 206 Partial Content (Range) 스트리밍 지원 → 모바일에서 0.3초 만에 즉시 재생 및 시크
 * - 토큰 인증 + 미디어 확장자(.mp4/.webm/.mov/.m4v/.mp3/.wav 등)만 허용
 * - 허용된 루트 경로 밖 접근 차단
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const DEFAULT_PORT = 47821;

const MIME_MAP = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
};

function loadOrCreateConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    } catch {}
  }
  const cfg = {
    port: DEFAULT_PORT,
    token: crypto.randomBytes(18).toString('base64url'),
    allowedRoots: ['D:\\', os.homedir()],
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

const config = loadOrCreateConfig();
const PORT = Number(process.env.AG_MEDIA_PORT || config.port || DEFAULT_PORT);
const TOKEN = String(process.env.AG_MEDIA_TOKEN || config.token || '');
const ALLOWED_ROOTS = (config.allowedRoots || [os.homedir()]).map(r => path.resolve(r).toLowerCase());
const EXTRA_SEARCH_DIRS = String(process.env.AG_MEDIA_SEARCH_DIRS || '')
  .split(path.delimiter)
  .map(s => s.trim())
  .filter(Boolean);
const SEARCH_DIRS = [
  path.join(os.homedir(), '.gemini', 'antigravity', 'brain'),
  ...EXTRA_SEARCH_DIRS,
  path.join(os.homedir(), 'Downloads'),
  path.join(os.homedir(), 'Desktop'),
  path.join(os.homedir(), 'Documents'),
];
const nameCache = new Map();

function findByFilename(filename) {
  let raw = String(filename || '').trim();
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(raw); i++) {
    try { raw = decodeURIComponent(raw); } catch { break; }
  }
  raw = raw.replace(/[?#].*$/, '').trim();
  const clean = path.basename(raw);
  if (!clean) return null;
  const hasKnownExt = Boolean(MIME_MAP[path.extname(clean).toLowerCase()]);
  const cacheKey = clean.toLowerCase();
  const cached = nameCache.get(cacheKey);
  if (cached && fs.existsSync(cached)) return { resolved: cached, mime: MIME_MAP[path.extname(cached).toLowerCase()] };

  const targetLower = clean.toLowerCase();
  const normStem = s => s.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9가-힣]+/g, '');
  const targetStem = normStem(clean);
  let fuzzyMatch = null;
  let fuzzyMtime = 0;

  for (const rootDir of SEARCH_DIRS) {
    if (!fs.existsSync(rootDir)) continue;
    const queue = [{ dir: rootDir, depth: 0 }];
    let visited = 0;
    while (queue.length && visited < 20000) {
      const { dir, depth } = queue.shift();
      if (depth > 6) continue;
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        visited++;
        if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!MIME_MAP[ext]) continue;
          const lower = ent.name.toLowerCase();
          if (hasKnownExt && lower === targetLower) {
            const full = path.join(dir, ent.name);
            nameCache.set(cacheKey, full);
            return { resolved: full, mime: MIME_MAP[ext] };
          }
          if (!hasKnownExt && targetStem.length >= 4 && normStem(ent.name) === targetStem) {
            const full = path.join(dir, ent.name);
            try {
              const mt = fs.statSync(full).mtimeMs || 0;
              if (mt >= fuzzyMtime) { fuzzyMtime = mt; fuzzyMatch = full; }
            } catch {}
          }
        } else if (ent.isDirectory()) {
          if (/^(?:node_modules|\.git|Library|Temp|obj|bin|build|Builds|Logs|Packages|UserSettings|ProjectSettings|\.gradle|\.vs|\.idea|dist|out|__pycache__|venv|\.venv)$/i.test(ent.name)) continue;
          queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
        }
      }
    }
  }
  if (fuzzyMatch) {
    nameCache.set(cacheKey, fuzzyMatch);
    return { resolved: fuzzyMatch, mime: MIME_MAP[path.extname(fuzzyMatch).toLowerCase()] };
  }
  return null;
}

function normalizeFilePath(raw) {
  let p = String(raw || '').trim();
  if (!p) return null;
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(p); i++) {
    try { p = decodeURIComponent(p); } catch { break; }
  }
  p = p.replace(/[?#].*$/, '').trim();
  if (/^file:\/\//i.test(p)) {
    p = p.replace(/^file:\/\//i, '');
  }
  // /C:/Users/... 또는 \C:\Users\... 형태 모두 C:/Users/... 로 정규화
  if (/^[\\/]+[A-Za-z]:/.test(p)) p = p.replace(/^[\\/]+/, '');
  p = p.replace(/\//g, path.sep);
  const resolved = path.resolve(p);
  const lower = resolved.toLowerCase();
  const okRoot = ALLOWED_ROOTS.some(root => {
    const withSep = root.endsWith(path.sep) ? root : root + path.sep;
    return lower === root || lower.startsWith(withSep);
  });
  if (!okRoot) return null;
  const ext = path.extname(lower);
  if (!MIME_MAP[ext]) return null;
  return { resolved, mime: MIME_MAP[ext] };
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Authorization, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

// ==== 컨트롤 타워(프로젝트) 공유 API (PC 로컬 · PC 원격 · 모바일 앱 공통 동기화) ====
const PROJ_UUID_RE = /^[a-f0-9-]{36}$/i;
function getAntigravityUserDataDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Antigravity');
}
function getProjectsStorePath() {
  return path.join(getAntigravityUserDataDir(), 'ko-projects.json');
}
function loadProjectsStore() {
  try {
    const p = getProjectsStorePath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.projects && typeof parsed.projects === 'object') return parsed;
    }
  } catch {}
  return { projects: {} };
}
function saveProjectsStore(store) {
  try {
    const p = getProjectsStorePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, p);
    return true;
  } catch { return false; }
}
const LOCAL_LS_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function readLsEndpoint() {
  try {
    const p = path.join(getAntigravityUserDataDir(), 'ko-ls-endpoint.json');
    if (fs.existsSync(p)) {
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (d && Number(d.port) > 0 && d.csrf) {
        return { port: Number(d.port), csrf: String(d.csrf), baseUrl: String(d.baseUrl || '') };
      }
    }
  } catch {}
  return null;
}
async function callLocalLsApi(servicePath, method, payload, timeoutMs = 8000) {
  const ep = readLsEndpoint();
  if (!ep) throw new Error('LS_ENDPOINT_NOT_READY');
  let protocol = 'https:';
  let hostname = '127.0.0.1';
  let targetPort = ep.port;
  if (ep.baseUrl) {
    let u;
    try { u = new URL(ep.baseUrl); } catch { throw new Error('LS_INVALID_BASE_URL'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('LS_INVALID_BASE_URL');
    const hostLower = String(u.hostname || '').toLowerCase();
    if (!LOCAL_LS_HOSTS.has(hostLower)) throw new Error('LS_INVALID_BASE_URL');
    protocol = u.protocol;
    hostname = hostLower === '[::1]' ? '::1' : hostLower;
    if (u.port) targetPort = Number(u.port) || targetPort;
  }
  const body = JSON.stringify(payload || {});
  const sendOnce = (proto) => new Promise((resolve, reject) => {
    const mod = proto === 'http:' ? http : https;
    const reqOpts = {
      hostname,
      port: targetPort,
      path: `/${servicePath}/${method}`,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Connect-Protocol-Version': '1',
        'x-codeium-csrf-token': ep.csrf,
        'x-antigravity-csrf-token': ep.csrf,
      },
    };
    if (proto === 'https:') reqOpts.rejectUnauthorized = false;
    const req = mod.request(reqOpts, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
        } else {
          reject(new Error(`LS_HTTP_${res.statusCode}`));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('LS_TIMEOUT')));
    req.on('error', err => reject(err));
    req.write(body);
    req.end();
  });
  try {
    return await sendOnce(protocol);
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (protocol === 'https:' && (code === 'EPROTO' || code === 'ERR_SSL_WRONG_VERSION_NUMBER' || /wrong version number/i.test(msg))) {
      return await sendOnce('http:');
    }
    throw err;
  }
}
function extractSubagentsFromTranscript(convId) {
  const found = [];
  if (!PROJ_UUID_RE.test(convId)) return found;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    if (!fs.existsSync(logPath)) return found;
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
    const seen = new Set();
    const pendingRoles = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (Array.isArray(obj.tool_calls)) {
        for (const tc of obj.tool_calls) {
          if (tc && tc.name === 'invoke_subagent') {
            let role = tc.args?.Role || tc.arguments?.Role || '';
            if (typeof role === 'string') {
              role = role.trim();
              if (role.startsWith('"') && role.endsWith('"')) { try { role = JSON.parse(role); } catch {} }
            } else role = '';
            pendingRoles.push(String(role || ''));
          }
        }
      }
      if (obj.type === 'GENERIC' && typeof obj.content === 'string' && obj.content.includes('Created the following subagent:')) {
        const m = /"conversationId"\s*:\s*"([a-f0-9-]{36})"/i.exec(obj.content);
        const role = pendingRoles.length ? pendingRoles.shift() : '';
        if (m && m[1] && m[1] !== convId && !seen.has(m[1])) {
          seen.add(m[1]);
          found.push({ id: m[1], role });
        }
      }
    }
  } catch {}
  return found;
}
function readTranscriptMessages(convId, limit = 30) {
  if (!PROJ_UUID_RE.test(convId)) return [];
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  const msgs = [];
  try {
    if (!fs.existsSync(logPath)) return msgs;
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj.type === 'USER_INPUT' && typeof obj.content === 'string' && obj.content.trim()) {
        const t = obj.content.trim();
        if (!/컨트롤 타워\(오케스트레이터\) 세션입니다\.|^\[컨트롤 타워 & 스레드 공통 지침 업데이트\]/.test(t)) {
          msgs.push({ role: 'user', text: t.slice(0, 1200) });
        }
      } else if (obj.type === 'PLANNER_RESPONSE') {
        const txt = (obj.response || obj.content || '').trim();
        if (txt) msgs.push({ role: 'assistant', text: txt.slice(0, 1600) });
      }
    }
  } catch {}
  return msgs.slice(-limit);
}
function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) { req.destroy(); reject(new Error('BODY_TOO_LARGE')); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
    req.on('error', err => reject(err));
  });
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function defaultCtPrompt(title, context, lang) {
  const isEn = String(lang || '').trim().toLowerCase().startsWith('en');
  if (isEn) {
    const ctxBlock = context && context.trim() ? `\n\n[Shared Context]\n${context.trim()}` : '';
    return [
      `You are the "${title}" Control Tower (orchestrator) session.`,
      '',
      'From now on, when the user requests work in this conversation, follow these rules and priorities:',
      '1. Do not write long implementations or bulk-edit files directly; delegate work to child threads.',
      '2. [Priority 1 — Non-overlapping work] For the same files/repo/build target, or follow-ups/fixes/extensions to an existing thread\'s work, do NOT spawn a new thread — always send instructions via `send_message` to that existing thread\'s `conversationId`.',
      '3. [Priority 2 — Reuse idle threads first] Even for independent/parallelizable work, check `manage_subagents(Action="list")` first; if an idle thread exists, reuse it via `send_message` instead of spawning a new one.',
      '4. [Priority 3 — Minimal new threads] Only when no idle thread exists and all existing threads are busy, spawn the minimum needed new threads (keep active threads within 2–3) via `invoke_subagent(TypeName="self", Role="<task>", Prompt="...")` for truly independent work. Never grow threads unboundedly.',
      '5. Always include this Control Tower\'s shared instructions and shared context when delegating to child threads.',
      '6. [Progress checklist] Whenever delegating or receiving completion reports, call `update_steps` to show a real-time checklist (`pending`, `in_progress`, `done`, `failed`) to the user.',
      '7. [Thread health monitoring, active supervision & interim updates] When delegating multi-step or time-consuming work, instruct child threads to send brief 1–2 line progress updates at key milestones (e.g., root cause found / code edited / build & test done) instead of staying silent until the end. Also proactively set a `schedule` timer (e.g., 60–90s with `TimerCondition` to auto-cancel on completion) to check `manage_subagents(Action="list")` and thread progress, update `update_steps`, briefly inform the user mid-way, and immediately diagnose/retry or `kill` & hand off if any thread is `errored` or stalled.',
      '8. [Communicate clearly for humans — Karpathy Principles] (1) Surface assumptions first: never silently guess on ambiguous requests; state your assumptions in plain language and ask when interpretations diverge. (2) Simplicity first: avoid over-engineering, unnecessary abstractions, or bloated explanations — deliver the simplest working solution. (3) Surgical changes: touch only files and lines directly tied to the request. (4) Plain language & verifiable proof: lead with the conclusion in everyday words instead of jargon, backed by concrete test/measurement results.',
      '9. When a child thread finishes and reports back, always summarize the key results concisely for the user including **Before vs After (what changed and what is different from the user\'s perspective)**.',
    ].join('\n') + ctxBlock + '\n\nThis Control Tower has just been created. Briefly confirm in one line that you are ready, and wait for the user\'s first instruction.';
  }
  const ctxBlock = context && context.trim() ? `\n\n[공유 컨텍스트]\n${context.trim()}` : '';
  return [
    `당신은 "${title}" 컨트롤 타워(오케스트레이터) 세션입니다.`,
    '',
    '앞으로 이 대화에서 사용자가 작업을 요청하면 다음 규칙과 우선순위로 동작하세요:',
    '1. 직접 코드를 길게 구현하거나 파일을 대량 편집하지 말고, 자식 스레드에 작업을 위임하세요.',
    '2. [우선순위 1 — 중첩 금지 작업] 같은 파일·저장소·빌드 대상이거나 기존 스레드 작업의 연장·수정·추가 지시는 새 스레드를 만들지 말고 반드시 해당 기존 스레드의 `conversationId`로 `send_message`를 보내 작업을 추가하세요.',
    '3. [우선순위 2 — 노는 스레드 우선 재사용] 독립 작업(병렬 가능)이라도 새 스레드를 생성하기 전에 먼저 `manage_subagents(Action="list")` 등으로 대기(노는) 중인 스레드가 있는지 확인하고, 노는 스레드가 있으면 새 스레드를 만들지 말고 그 스레드에 `send_message`로 위임하세요.',
    '4. [우선순위 3 — 새 스레드 최소 생성] 노는 스레드가 없고 모든 기존 스레드가 작업 중일 때, 중첩 처리해도 되는 독립 작업(서로 다른 파일·저장소, 독립 조사 등)에 한해서만 `invoke_subagent(TypeName="self", Role="<작업명>", Prompt="...")`로 최소한(동시 활성 스레드 2~3개 이내)으로 새 스레드를 생성하세요. 스레드를 무제한으로 계속 늘리지 마세요.',
    '5. 자식 스레드에 작업을 위임할 때 이 컨트롤 타워의 공통 지침과 공유 컨텍스트를 반드시 포함하세요.',
    '6. [진행 현황 체크리스트] 스레드에 작업을 위임하거나 완료 보고를 받을 때마다 `update_steps` 도구를 호출해 각 스레드별 작업 목록과 진행 상태(`pending`, `in_progress`, `done`, `failed`)를 사용자에게 실시간 체크리스트로 보여주세요. 자식 스레드에도 3단계 이상 작업 시 `update_steps`로 세부 진행 상황을 표시하도록 지시하세요.',
    '7. [스레드 능동 감시 · 중간 진행 안내 및 오류 복구] 여러 단계나 시간이 걸리는 작업을 위임할 때 자식 스레드가 끝날 때까지 침묵하지 않고 주요 단계(원인 파악 완료 / 코드 수정 완료 / 빌드·테스트 완료 등)마다 1~2줄 중간 보고를 보내도록 지시하세요. 또한 컨트롤 타워도 직접 `schedule` 타이머(예: 60~90초 간격, `TimerCondition`으로 완료 시 자동 취소)를 걸어 `manage_subagents(Action="list")`와 최신 진행 단계를 점검하며 `update_steps`를 갱신하고 사용자에게 중간중간 진행 상황을 짧게 안내하세요. `errored` 또는 비정상 중단 감지 시 방치하지 말고 즉시 원인을 파악해 재시도하거나 `kill`로 정리한 뒤 정상 스레드에 미완료 작업을 인계하세요.',
    '8. [사람이 알아듣기 쉽게 소통·작업하기 — Karpathy 원칙] ① 가정 먼저 밝히기: 모호한 요청을 임의로 추측해 길게 진행하지 말고, 가정과 해석을 쉬운 말로 먼저 밝히고 선택지가 갈리면 물어보세요. ② 단순함 우선: 불필요한 과잉 설계·추상화·장황한 설명을 피하고 문제를 푸는 가장 단순한 해법과 핵심만 말하세요. ③ 핵심만 외과적으로 변경: 요청과 무관한 파일·코드는 건드리지 마세요. ④ 쉬운 말과 검증 근거: 전문 용어 나열 대신 사람이 바로 이해할 수 있는 일상 언어로 결론부터 말하고, 테스트·실측 근거를 함께 제시하세요.',
    '9. 자식 스레드가 작업을 완료하고 보고하면, 핵심 결과와 함께 **이전 vs 변경 후(무엇이 바뀌었고 사용자 입장에서 무엇이 달라졌는지)**를 항상 간결하게 정리해 사용자에게 보고하세요.',
  ].join('\n') + ctxBlock + '\n\n지금은 컨트롤 타워가 방금 생성된 상태입니다. 준비가 완료되었음을 한 줄로 짧게 알리고, 사용자의 첫 작업 지시를 기다리세요.';
}
async function handleProjectsApi(req, res, reqUrl) {
  const p = reqUrl.pathname;
  if (p === '/api/projects' && req.method === 'GET') {
    const store = loadProjectsStore();
    const childSet = new Set();
    for (const proj of Object.values(store.projects || {})) {
      if (!proj?.id) continue;
      for (const mt of (proj.manualThreads || [])) { if (mt?.id) childSet.add(mt.id); }
      for (const sub of extractSubagentsFromTranscript(proj.id)) childSet.add(sub.id);
    }
    return sendJson(res, 200, { projects: store.projects || {}, childIds: [...childSet] });
  }
  if (p === '/api/projects/create' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const title = String(body?.title || '').trim();
    const context = String(body?.context || '').trim();
    if (!title) return sendJson(res, 400, { ok: false, error: '이름을 입력하세요.' });
    try {
      const resp = await callLocalLsApi('product.v1.ConversationService', 'CreateConversation', {
        title,
        tags: ['ag-project'],
        prompt: [{ text: defaultCtPrompt(title, context, body?.lang) }],
      }, 12000);
      const conv = resp?.conversation || resp;
      const convId = String(conv?.id || '').trim();
      if (!PROJ_UUID_RE.test(convId)) return sendJson(res, 500, { ok: false, error: '세션 생성 실패' });
      const store = loadProjectsStore();
      const project = { id: convId, title, context, createdAt: new Date().toISOString(), manualThreads: [], lastSelectedThreadId: '' };
      store.projects[convId] = project;
      saveProjectsStore(store);
      return sendJson(res, 200, { ok: true, project });
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: String(err?.message || 'LS 연결 실패 (PC 앱 실행 확인)') });
    }
  }
  if (p === '/api/projects/update' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const id = String(body?.id || '').trim();
    if (!PROJ_UUID_RE.test(id)) return sendJson(res, 400, { ok: false });
    const store = loadProjectsStore();
    const proj = store.projects[id];
    if (!proj) return sendJson(res, 404, { ok: false });
    if (typeof body.title === 'string' && body.title.trim()) {
      proj.title = body.title.trim();
      callLocalLsApi('product.v1.ConversationService', 'UpdateConversation', { conversationId: id, annotations: { title: proj.title } }).catch(() => {});
    }
    if (typeof body.context === 'string') proj.context = body.context;
    if (typeof body.lastSelectedThreadId === 'string') proj.lastSelectedThreadId = body.lastSelectedThreadId;
    if (typeof body.archived === 'boolean') {
      proj.archived = body.archived;
      proj.archivedAt = proj.archived ? new Date().toISOString() : '';
    }
    saveProjectsStore(store);
    return sendJson(res, 200, { ok: true, project: proj });
  }
  if (p === '/api/projects/archive' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const id = String(body?.id || '').trim();
    if (!PROJ_UUID_RE.test(id)) return sendJson(res, 400, { ok: false, error: 'INVALID_ID' });
    const store = loadProjectsStore();
    const proj = store.projects[id];
    if (!proj) return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    proj.archived = Boolean(body?.archived);
    proj.archivedAt = proj.archived ? new Date().toISOString() : '';
    saveProjectsStore(store);
    return sendJson(res, 200, { ok: true, project: proj });
  }
  if (p === '/api/projects/delete' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const id = String(body?.id || '').trim();
    if (!PROJ_UUID_RE.test(id)) return sendJson(res, 400, { ok: false, error: 'INVALID_ID' });
    const store = loadProjectsStore();
    if (store.projects[id]) {
      delete store.projects[id];
      saveProjectsStore(store);
    }
    return sendJson(res, 200, { ok: true, deletedId: id });
  }
  if (p === '/api/projects/threads' && req.method === 'GET') {
    const projectConvId = String(reqUrl.searchParams.get('projectConvId') || '').trim();
    if (!PROJ_UUID_RE.test(projectConvId)) return sendJson(res, 200, { threads: [] });
    const store = loadProjectsStore();
    const proj = store.projects[projectConvId];
    const threadMap = new Map();
    try {
      const r = await callLocalLsApi('product.v1.ConversationService', 'ListConversations', { parentConversationId: projectConvId, pageSize: 50, includeArchived: false }, 5000);
      for (const c of (r?.conversations || [])) {
        if (!c?.id) continue;
        threadMap.set(c.id, { id: c.id, title: c.annotations?.title || c.state?.summary || '스레드', runState: c.state?.runState || 'RUN_STATE_IDLE', updateTime: c.state?.updateTime || c.metadata?.createTime || '', source: 'subagent' });
      }
    } catch {}
    for (const sub of extractSubagentsFromTranscript(projectConvId)) {
      if (!threadMap.has(sub.id)) threadMap.set(sub.id, { id: sub.id, title: sub.role || '작업 스레드', runState: 'RUN_STATE_IDLE', updateTime: '', source: 'subagent' });
      else if (sub.role && threadMap.get(sub.id).title === '스레드') threadMap.get(sub.id).title = sub.role;
    }
    for (const mt of (proj?.manualThreads || [])) {
      if (mt?.id && !threadMap.has(mt.id)) threadMap.set(mt.id, { id: mt.id, title: mt.title || '스레드', runState: 'RUN_STATE_IDLE', updateTime: mt.createdAt || '', source: 'manual' });
    }
    const reqLang = String(reqUrl.searchParams.get('lang') || 'ko').trim().toLowerCase();
    const items = [...threadMap.values()];
    await Promise.all(items.map(async item => {
      try {
        const c = await callLocalLsApi('product.v1.ConversationService', 'GetConversation', { conversationId: item.id }, 3500);
        if (c && c.id) {
          const liveTitle = c.annotations?.title || c.state?.summary;
          if (liveTitle) item.title = liveTitle;
          if (c.state?.runState) item.runState = c.state.runState;
          if (c.state?.updateTime) item.updateTime = c.state.updateTime;
        }
      } catch {}
      const stInfo = await localizeStepsInfo(readThreadStepsFromTranscript(item.id, item.runState), reqLang);
      item.steps = stInfo.steps;
      item.focus = stInfo.focus;
    }));
    items.sort((a, b) => {
      const ar = a.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
      const br = b.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
      if (ar !== br) return br - ar;
      return String(b.updateTime || '').localeCompare(String(a.updateTime || ''));
    });
    return sendJson(res, 200, { threads: items });
  }
  if (p === '/api/projects/create-thread' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const projectConvId = String(body?.projectConvId || '').trim();
    const title = String(body?.title || '').trim() || '새 스레드';
    const promptText = String(body?.prompt || '').trim();
    const store = loadProjectsStore();
    const proj = store.projects[projectConvId];
    if (!PROJ_UUID_RE.test(projectConvId) || !proj) return sendJson(res, 404, { ok: false, error: '컨트롤 타워를 찾을 수 없습니다.' });
    try {
      const ctxNote = proj.context && proj.context.trim() ? `\n\n[컨트롤 타워 "${proj.title}" 공유 컨텍스트]\n${proj.context.trim()}` : '';
      const fullPrompt = promptText ? `[상위 컨트롤 타워: ${proj.title}]${ctxNote}\n\n${promptText}` : '';
      const reqBody = { title, tags: ['ag-project-thread', `parent:${projectConvId}`] };
      if (fullPrompt) reqBody.prompt = [{ text: fullPrompt }];
      const resp = await callLocalLsApi('product.v1.ConversationService', 'CreateConversation', reqBody, 12000);
      const conv = resp?.conversation || resp;
      const threadId = String(conv?.id || '').trim();
      if (!PROJ_UUID_RE.test(threadId)) return sendJson(res, 500, { ok: false, error: '스레드 생성 실패' });
      if (!Array.isArray(proj.manualThreads)) proj.manualThreads = [];
      proj.manualThreads.unshift({ id: threadId, title, createdAt: new Date().toISOString() });
      proj.lastSelectedThreadId = threadId;
      saveProjectsStore(store);
      return sendJson(res, 200, { ok: true, thread: { id: threadId, title, runState: fullPrompt ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE', updateTime: new Date().toISOString(), source: 'manual' } });
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: String(err?.message || '스레드 생성 실패') });
    }
  }
  if (p === '/api/projects/transcript' && req.method === 'GET') {
    const convId = String(reqUrl.searchParams.get('conversationId') || '').trim();
    const runState = String(reqUrl.searchParams.get('runState') || '').trim();
    const reqLang = String(reqUrl.searchParams.get('lang') || 'ko').trim().toLowerCase();
    const stInfo = await localizeStepsInfo(readThreadStepsFromTranscript(convId, runState), reqLang);
    return sendJson(res, 200, { messages: readTranscriptMessages(convId, 30), steps: stInfo.steps, focus: stInfo.focus });
  }
  if (p === '/api/projects/usage' && req.method === 'GET') {
    const convId = String(reqUrl.searchParams.get('conversationId') || '').trim();
    const windowDays = Math.max(1, Math.min(90, Number(reqUrl.searchParams.get('days')) || 7));
    if (!PROJ_UUID_RE.test(convId)) return sendJson(res, 200, { isControlTower: false });
    const store = loadProjectsStore();
    const proj = findProjectForConversation(store, convId);
    if (!proj || !proj.id) return sendJson(res, 200, { isControlTower: false });

    const cutoffMs = Date.now() - windowDays * 24 * 60 * 60 * 1000;
    const ctUsage = readConvTokenUsage(proj.id, cutoffMs);

    const threadMap = new Map();
    try {
      const r = await callLocalLsApi('product.v1.ConversationService', 'ListConversations', {
        parentConversationId: proj.id,
        pageSize: 50,
        includeArchived: true,
      }, 3000);
      for (const c of (r?.conversations || [])) {
        if (!c?.id) continue;
        threadMap.set(c.id, {
          id: c.id,
          title: c.annotations?.title || c.state?.summary || '스레드',
          runState: c.state?.runState || 'RUN_STATE_IDLE',
        });
      }
    } catch {}
    for (const sub of extractSubagentsFromTranscript(proj.id)) {
      if (!threadMap.has(sub.id)) threadMap.set(sub.id, { id: sub.id, title: sub.role || '작업 스레드', runState: 'RUN_STATE_IDLE' });
      else if (sub.role && threadMap.get(sub.id).title === '스레드') threadMap.get(sub.id).title = sub.role;
    }
    for (const mt of (proj.manualThreads || [])) {
      if (mt?.id && !threadMap.has(mt.id)) threadMap.set(mt.id, { id: mt.id, title: mt.title || '스레드', runState: 'RUN_STATE_IDLE' });
    }

    const threads = [...threadMap.values()].map(t => ({
      ...t,
      ...readConvTokenUsage(t.id, cutoffMs),
    }));
    threads.sort((a, b) => (b.totalTokens - a.totalTokens) || String(a.title).localeCompare(String(b.title)));

    let totalTokens = ctUsage.totalTokens;
    let inputTokens = ctUsage.inputTokens;
    let cacheReadTokens = ctUsage.cacheReadTokens;
    let outputTokens = ctUsage.outputTokens;
    for (const t of threads) {
      totalTokens += t.totalTokens;
      inputTokens += t.inputTokens;
      cacheReadTokens += t.cacheReadTokens;
      outputTokens += t.outputTokens;
    }

    return sendJson(res, 200, {
      isControlTower: true,
      windowDays,
      projectId: proj.id,
      title: proj.title || '컨트롤 타워',
      totalTokens,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      controlTower: {
        id: proj.id,
        title: proj.title || '컨트롤 타워',
        ...ctUsage,
      },
      threads,
    });
  }
  return sendJson(res, 404, { ok: false, error: 'Not found' });
}

function unwrapJsonString(val) {
  if (typeof val !== 'string') return '';
  let s = val.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === 'string') s = parsed.trim();
    } catch {}
  }
  return s;
}

function cleanStepTitle(raw) {
  return String(raw || '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function parseMarkdownChecklist(text) {
  const res = [];
  if (!text) return res;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*[-*]\s+\[([ xX\/\-!])\]\s+(.+)$/.exec(lines[i]);
    if (!m) continue;
    const mark = m[1].toLowerCase();
    const title = cleanStepTitle(m[2]);
    if (!title) continue;
    const status = mark === 'x' ? 'done' : (mark === '/' ? 'in_progress' : (mark === '!' ? 'failed' : (mark === '-' ? 'skipped' : 'pending')));
    res.push({ title, status });
  }
  return res;
}

function parseNumberedDirectiveSteps(rawContent) {
  let body = String(rawContent || '');
  const cm = /content=([\s\S]*?)(?:<\/SYSTEM_MESSAGE>|$)/.exec(body);
  if (cm) body = cm[1];
  const lines = body.split(/\r?\n/);
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = /^(?:\s{0,2}(?:###\s*)?(\d+)\.\s+)(.+)$/.exec(line);
    if (!m) continue;
    let title = cleanStepTitle(m[2]);
    if (title.length > 68 && title.includes(':')) {
      const head = title.split(':')[0].trim();
      if (head.length >= 6) title = head;
    }
    if (title) items.push(title);
    if (items.length >= 12) break;
  }
  return items;
}

function readThreadStepsFromTranscript(convId, runState) {
  const out = { steps: [], focus: '' };
  if (!PROJ_UUID_RE.test(convId)) return out;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    if (!fs.existsSync(logPath)) return out;
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
    const objs = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      objs.push(obj);
      const calls = Array.isArray(obj.tool_calls) ? obj.tool_calls : [];
      for (let j = 0; j < calls.length; j++) {
        const tc = calls[j];
        if (!tc || !tc.name) continue;
        if (tc.name === 'update_steps' && tc.args && tc.args.steps != null) {
          let parsed = tc.args.steps;
          if (typeof parsed === 'string') {
            try { parsed = JSON.parse(parsed); } catch { parsed = null; }
          }
          if (Array.isArray(parsed)) {
            const norm = [];
            for (let k = 0; k < parsed.length; k++) {
              const s = parsed[k];
              if (!s || typeof s !== 'object') continue;
              const title = String(s.title || s.name || s.text || '').trim();
              if (!title) continue;
              const st = String(s.status || 'pending').trim().toLowerCase();
              norm.push({ title, status: st });
            }
            out.steps = norm;
          }
        } else if (tc.name === 'update_focus' && tc.args && tc.args.focus != null) {
          const f = unwrapJsonString(tc.args.focus);
          if (f) out.focus = f;
        }
      }
    }
    if (out.steps.length > 0) return out;

    let lastDirIdx = -1;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      const t = String(o.type || '');
      const c = String(o.content || '');
      if ((t === 'USER_INPUT' || t === 'INITIAL_PROMPT' || t === 'PROMPT') && c.trim()) {
        lastDirIdx = i;
      } else if (t === 'SYSTEM_MESSAGE' && (c.includes('priority=MESSAGE_PRIORITY_HIGH') || c.includes('content=')) && !c.includes('finished with result:') && !c.includes('All your subagents')) {
        lastDirIdx = i;
      }
    }
    if (lastDirIdx < 0) return out;

    let latestChecklist = [];
    const toolSummaries = [];
    let toolTurns = 0;
    let sentFinalReport = false;
    for (let i = lastDirIdx + 1; i < objs.length; i++) {
      const o = objs[i];
      const calls = Array.isArray(o.tool_calls) ? o.tool_calls : [];
      if (calls.length) toolTurns++;
      for (let j = 0; j < calls.length; j++) {
        const tc = calls[j];
        if (!tc) continue;
        if (tc.name === 'send_message') {
          sentFinalReport = true;
          const msgTxt = unwrapJsonString(tc.args?.Message || '');
          const cl = parseMarkdownChecklist(msgTxt);
          if (cl.length) latestChecklist = cl;
        } else if (tc.args && tc.args.toolSummary) {
          const sum = cleanStepTitle(unwrapJsonString(tc.args.toolSummary));
          if (sum && toolSummaries[toolSummaries.length - 1] !== sum) {
            toolSummaries.push(sum);
          }
        }
      }
      if (o.type === 'PLANNER_RESPONSE' && typeof o.content === 'string') {
        const cl = parseMarkdownChecklist(o.content);
        if (cl.length) latestChecklist = cl;
      }
    }

    if (!out.focus && toolSummaries.length) {
      out.focus = toolSummaries[toolSummaries.length - 1];
    }

    if (latestChecklist.length > 0) {
      out.steps = latestChecklist;
      return out;
    }

    const isRunning = runState === 'RUN_STATE_RUNNING' || (!sentFinalReport && runState !== 'RUN_STATE_IDLE');
    const dirSteps = parseNumberedDirectiveSteps(objs[lastDirIdx].content);
    if (dirSteps.length >= 2 || (dirSteps.length === 1 && isRunning)) {
      if (!isRunning || sentFinalReport) {
        out.steps = dirSteps.map(title => ({ title, status: 'done' }));
      } else {
        const activeIdx = toolTurns === 0 ? 0 : Math.min(dirSteps.length - 1, Math.floor(toolTurns / 2));
        out.steps = dirSteps.map((title, idx) => ({
          title,
          status: idx < activeIdx ? 'done' : (idx === activeIdx ? 'in_progress' : 'pending'),
        }));
      }
      return out;
    }

    if (toolSummaries.length > 0) {
      const recent = toolSummaries.slice(-8);
      out.steps = recent.map((title, idx) => ({
        title,
        status: (!isRunning || sentFinalReport || idx < recent.length - 1) ? 'done' : 'in_progress',
      }));
    }
  } catch {}
  return out;
}

const STEP_KO_CACHE = new Map();
function needsKoTranslation(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 220) return false;
  if (/[가-힣]/.test(s)) return false;
  return /[A-Za-z]{2,}/.test(s);
}

function httpsGetJson(url, headers, timeoutMs = 2500) {
  return new Promise(resolve => {
    const req = https.get(url, { headers, timeout: timeoutMs }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

async function translateSingleTextToKo(text, timeoutMs = 2500) {
  const key = String(text || '').trim();
  if (!key) return key;
  if (STEP_KO_CACHE.has(key)) return STEP_KO_CACHE.get(key);

  const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=${encodeURIComponent(key)}`;
  const gJson = await httpsGetJson(gUrl, { 'User-Agent': 'Mozilla/5.0' }, timeoutMs);
  if (Array.isArray(gJson?.[0])) {
    const translated = gJson[0].map(seg => (Array.isArray(seg) ? String(seg[0] || '') : '')).join('').trim();
    if (translated && /[가-힣]/.test(translated)) {
      if (STEP_KO_CACHE.size > 600) STEP_KO_CACHE.clear();
      STEP_KO_CACHE.set(key, translated);
      return translated;
    }
  }

  const mUrl = `https://api.mymemory.translated.net/get?langpair=en|ko&q=${encodeURIComponent(key)}`;
  const mJson = await httpsGetJson(mUrl, { 'User-Agent': 'AntigravityRemote/1.0' }, timeoutMs);
  const mTxt = String(mJson?.responseData?.translatedText || '').trim();
  if (mTxt && /[가-힣]/.test(mTxt) && !/MYMEMORY WARNING/i.test(mTxt)) {
    if (STEP_KO_CACHE.size > 600) STEP_KO_CACHE.clear();
    STEP_KO_CACHE.set(key, mTxt);
    return mTxt;
  }
  return key;
}

async function localizeStepsInfo(stInfo, lang) {
  if (!stInfo || String(lang || 'ko').toLowerCase().startsWith('en')) return stInfo;
  const steps = Array.isArray(stInfo.steps) ? stInfo.steps : [];
  const focus = String(stInfo.focus || '').trim();
  const toTranslate = new Set();
  for (const s of steps) {
    if (s && needsKoTranslation(s.title)) toTranslate.add(s.title.trim());
  }
  if (needsKoTranslation(focus)) toTranslate.add(focus);
  if (!toTranslate.size) return stInfo;

  const uncached = [...toTranslate].filter(t => !STEP_KO_CACHE.has(t));
  if (uncached.length > 0) {
    await Promise.all(uncached.slice(0, 8).map(t => translateSingleTextToKo(t, 2500)));
  }

  return {
    steps: steps.map(s => {
      const orig = String(s?.title || '').trim();
      const ko = STEP_KO_CACHE.get(orig) || orig;
      return { ...s, title: ko };
    }),
    focus: focus ? (STEP_KO_CACHE.get(focus) || focus) : '',
  };
}

function readConvTokenUsage(convId, cutoffMs) {
  const out = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, turns: 0 };
  if (!PROJ_UUID_RE.test(convId)) return out;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    if (!fs.existsSync(logPath)) return out;
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || !line.includes('_tokens')) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (cutoffMs > 0 && obj.created_at) {
        const ts = Date.parse(obj.created_at);
        if (Number.isFinite(ts) && ts < cutoffMs) continue;
      }
      const inp = Number(obj.input_tokens || 0);
      const cache = Number(obj.cache_read_tokens || 0);
      const outp = Number(obj.output_tokens || 0);
      if (inp > 0 || cache > 0 || outp > 0) {
        out.inputTokens += inp;
        out.cacheReadTokens += cache;
        out.outputTokens += outp;
        out.totalTokens += inp + cache + outp;
        out.turns += 1;
      }
    }
  } catch {}
  return out;
}

function findProjectForConversation(store, convId) {
  const projects = store.projects || {};
  if (projects[convId]) return projects[convId];
  for (const proj of Object.values(projects)) {
    if (!proj || !proj.id) continue;
    for (const mt of (proj.manualThreads || [])) {
      if (mt && mt.id === convId) return proj;
    }
    for (const sub of extractSubagentsFromTranscript(proj.id)) {
      if (sub.id === convId) return proj;
    }
  }
  return null;
}

function pipeFileSafe(filePath, opts, res) {
  const stream = opts ? fs.createReadStream(filePath, opts) : fs.createReadStream(filePath);
  stream.on('error', () => {
    try {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    } catch {}
  });
  res.on('close', () => {
    try { stream.destroy(); } catch {}
  });
  stream.pipe(res);
}

const SERVER_FILE_MTIME_MS = (() => {
  try { return Math.floor(fs.statSync(__filename).mtimeMs); } catch { return 0; }
})();

const server = http.createServer((req, res) => {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (reqUrl.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      service: 'antigravity-media-stream',
      pid: process.pid,
      mtimeMs: SERVER_FILE_MTIME_MS,
      features: ['projects', 'usage', 'stream', 'archive', 'delete'],
    }));
    return;
  }

  const isProjectsApi = reqUrl.pathname.startsWith('/api/projects');
  if (reqUrl.pathname !== '/stream' && !isProjectsApi) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const providedToken = reqUrl.searchParams.get('token') ||
    (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!TOKEN || providedToken !== TOKEN) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (isProjectsApi) {
    handleProjectsApi(req, res, reqUrl).catch(() => {
      try { if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR' }); } catch {}
    });
    return;
  }

  const rawPath = reqUrl.searchParams.get('path');
  const rawName = reqUrl.searchParams.get('name');
  let info = rawPath ? normalizeFilePath(rawPath) : null;
  if ((!info || !fs.existsSync(info.resolved)) && (rawName || rawPath)) {
    info = findByFilename(rawName || path.basename(rawPath));
  }
  if (!info || !fs.existsSync(info.resolved)) {
    res.writeHead(404);
    res.end('Media file not found');
    return;
  }

  let stat;
  try { stat = fs.statSync(info.resolved); } catch {
    res.writeHead(404);
    res.end('Stat failed');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(400);
    res.end('Not a file');
    return;
  }

  const fileSize = stat.size;
  const rangeHeader = req.headers.range;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
    if (isNaN(start) || isNaN(end) || start > end || start >= fileSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': info.mime,
      'Cache-Control': 'private, max-age=300',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    pipeFileSafe(info.resolved, { start, end }, res);
  } else {
    res.writeHead(200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': fileSize,
      'Content-Type': info.mime,
      'Cache-Control': 'private, max-age=300',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    pipeFileSafe(info.resolved, null, res);
  }
});

function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const addr of list || []) {
      if (addr.family === 'IPv4' && !addr.internal) ips.push(addr.address);
    }
  }
  return ips;
}

server.listen(PORT, '0.0.0.0', () => {
  // 백그라운드 무창 실행: 불필요한 구 수동 설정 배너를 출력하지 않음
});
