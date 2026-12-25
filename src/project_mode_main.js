'use strict';

const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
let ctCompactGuardMod = null;
try { ctCompactGuardMod = require('./ct_compact_guard'); } catch {}

const UUID_RE = /^[a-f0-9-]{36}$/i;
const BRAIN_ROOT = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
const CT_TAG = '[CT] ';
const CT_ARCHIVE_TAG = '[CT-보관] ';
const CT_TAG_RE = /^\[CT(?:-(?:보관|ARCHIVED))?\]\s*/i;
const CT_ARCHIVED_RE = /^\[CT-(?:보관|ARCHIVED)\]\s*/i;
function stripCtTag(title) {
  return String(title || '').replace(CT_TAG_RE, '').trim();
}
function formatCtTitle(title, archived) {
  const clean = stripCtTag(title) || '컨트롤 타워';
  return (archived ? CT_ARCHIVE_TAG : CT_TAG) + clean;
}
const threadViews = new Map(); // ownerWinId -> { win, view, attached, loadedId, lastRectKey }

function getStorePath() {
  try { return path.join(app.getPath('userData'), 'ko-projects.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-projects.json'); }
}

function loadStore() {
  try {
    const p = getStorePath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.projects && typeof parsed.projects === 'object') {
        return parsed;
      }
    }
  } catch {}
  return { projects: {} };
}

function saveStore(store) {
  try {
    const p = getStorePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, p);
    return true;
  } catch {
    return false;
  }
}

function isValidHubSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !BrowserWindow.fromWebContents(event.sender)) return false;
  try {
    const u = new URL(frame.url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

function getLsInfo() {
  try {
    const ls = require('./languageServer');
    const port = typeof ls.getLsPort === 'function' ? Number(ls.getLsPort() || 0) : 0;
    const csrf = typeof ls.getLsCsrfToken === 'function' ? String(ls.getLsCsrfToken() || '') : '';
    const baseUrl = typeof ls.getLsBaseUrl === 'function' ? String(ls.getLsBaseUrl() || '') : '';
    return { port, csrf, baseUrl };
  } catch {
    return { port: 0, csrf: '', baseUrl: '' };
  }
}

function getLsEndpointFilePath() {
  try { return path.join(app.getPath('userData'), 'ko-ls-endpoint.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-ls-endpoint.json'); }
}

let lastExportedLsSig = '';
function exportLsEndpointIfReady() {
  try {
    const info = getLsInfo();
    if (!info.port || !info.csrf) return;
    const sig = `${info.port}:${info.csrf}`;
    if (sig === lastExportedLsSig) return;
    lastExportedLsSig = sig;
    const p = getLsEndpointFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ ...info, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch {}
}

let ctTagMigrationDone = false;
async function migrateExistingControlTowerTags() {
  if (ctTagMigrationDone) return;
  const info = getLsInfo();
  if (!info.port || !info.csrf) return;
  ctTagMigrationDone = true;
  try {
    const store = loadStore();
    for (const proj of Object.values(store.projects || {})) {
      if (!proj || !UUID_RE.test(proj.id)) continue;
      try {
        const resp = await callLocalLs('product.v1.ConversationService', 'GetConversation', { conversationId: proj.id }, 4000);
        const curTitle = String(resp?.annotations?.title || resp?.conversation?.annotations?.title || '').trim();
        if (curTitle && !CT_TAG_RE.test(curTitle)) {
          await callLocalLs('product.v1.ConversationService', 'UpdateConversation', {
            conversationId: proj.id,
            annotations: { title: formatCtTitle(proj.title || curTitle, Boolean(proj.archived)) },
          }, 5000);
        }
      } catch {}
    }
  } catch {}
}

function getCompactStateFilePath() {
  try { return path.join(app.getPath('userData'), 'ko-ct-compact-state.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-ct-compact-state.json'); }
}

function getCtInstructionsDir() {
  try { return path.join(app.getPath('userData'), 'ko-ct-instructions'); }
  catch { return path.join(os.homedir(), '.gemini', 'antigravity', 'ko-ct-instructions'); }
}

let ctCompactWatcher = null;
function ensureCtCompactWatcher() {
  if (ctCompactWatcher || !ctCompactGuardMod || typeof ctCompactGuardMod.createCtCompactWatcher !== 'function') {
    return ctCompactWatcher;
  }
  ctCompactWatcher = ctCompactGuardMod.createCtCompactWatcher({
    brainRoot: BRAIN_ROOT,
    stateFilePath: getCompactStateFilePath(),
    instructionsDir: getCtInstructionsDir(),
    loadProjects: () => (loadStore().projects || {}),
    callLocalLs,
    defaultInstructionsFn: defaultControlTowerInstructions,
    getAppLang: () => normalizeAppLang(''),
    logger: console,
  });
  return ctCompactWatcher;
}

app.whenReady().then(() => {
  setTimeout(exportLsEndpointIfReady, 1500);
  setTimeout(() => { void migrateExistingControlTowerTags(); }, 5000);
  setTimeout(() => {
    const w = ensureCtCompactWatcher();
    if (w) void w.pollOnce();
  }, 6000);
  const t = setInterval(() => {
    exportLsEndpointIfReady();
    if (!ctTagMigrationDone) void migrateExistingControlTowerTags();
    const w = ensureCtCompactWatcher();
    if (w) void w.pollOnce();
  }, 10000);
  if (t.unref) t.unref();
});

const LOCAL_LS_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

async function callLocalLs(servicePath, method, payload, timeoutMs = 8000) {
  const { port, csrf, baseUrl } = getLsInfo();
  if (!port && !baseUrl) throw new Error('LS_NOT_READY');

  let protocol = 'https:';
  let hostname = '127.0.0.1';
  let targetPort = port;
  if (baseUrl) {
    let u;
    try {
      u = new URL(baseUrl);
    } catch {
      throw new Error('LS_INVALID_BASE_URL');
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('LS_INVALID_BASE_URL');
    }
    const hostLower = String(u.hostname || '').toLowerCase();
    if (!LOCAL_LS_HOSTS.has(hostLower)) {
      throw new Error('LS_INVALID_BASE_URL');
    }
    protocol = u.protocol;
    hostname = hostLower === '[::1]' ? '::1' : hostLower;
    if (u.port) targetPort = Number(u.port) || targetPort;
  }
  if (!targetPort) throw new Error('LS_NOT_READY');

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
        'x-codeium-csrf-token': csrf,
        'x-antigravity-csrf-token': csrf,
      },
    };
    if (proto === 'https:') reqOpts.rejectUnauthorized = false;
    const req = mod.request(reqOpts, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(data ? JSON.parse(data) : {}); }
          catch { resolve({}); }
        } else {
          reject(new Error(`LS_HTTP_${res.statusCode}: ${data.slice(0, 200)}`));
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('LS_TIMEOUT')); });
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

function normalizeAppLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'en' || s.startsWith('en-')) return 'en';
  if (s === 'ko' || s.startsWith('ko-')) return 'ko';
  try {
    const loc = (app && typeof app.getLocale === 'function') ? String(app.getLocale() || '') : '';
    if (/^ko/i.test(loc)) return 'ko';
    if (loc) return 'en';
  } catch {}
  try {
    const intlLoc = Intl.DateTimeFormat().resolvedOptions().locale || '';
    return /^ko/i.test(intlLoc) ? 'ko' : 'en';
  } catch {}
  return 'en';
}

function defaultControlTowerInstructions(title, lang) {
  const l = normalizeAppLang(lang);
  if (l === 'en') {
    return [
      `You are the "${title || 'Control Tower'}" Control Tower (orchestrator) session.`,
      '',
      'From now on, when the user requests work in this conversation, follow these rules and priorities:',
      '1. Do not write long implementations or bulk-edit files directly; delegate work to child threads.',
      '2. [Hard Gate — Mandatory check before spawning] Before calling `invoke_subagent`, you MUST call `manage_subagents(Action="list")` first to inspect all existing threads and their states (`idle`/`running`/`errored`). Never spawn a new thread without checking first.',
      '3. [Distribute Work Across Threads — Never Pile Everything Onto One Thread] NEVER dump all tasks onto a single thread when another thread can take it. (1) **Parallelize when busy**: If a thread is currently `running`, NEVER queue an independent task onto it — assign it to another `idle` thread, or spawn a new thread (up to 3 total) so tasks run in parallel. (2) **Reuse same thread only for same-topic continuation**: Only send to the same `idle` thread when directly continuing the same topic, files, or repo. (3) **Spread different topics across distinct threads**: When a new task is a different topic/domain from an existing thread, assign it to a different `idle` thread (or spawn a new thread if under the 3-thread cap) to keep each thread\'s context clean; only reuse the longest-idle thread for a new topic once all 3 threads already exist.',
      '4. [Max 3 Threads Cap · Inherit Model & Effort · Kill Errored Immediately] Keep total threads strictly capped at 3; while under 3 threads, proactively spawn a separate thread (`invoke_subagent`) when existing threads are `running` or when an independent task belongs to a different topic/domain. NEVER override `Model` (do not pick `flash`/`flash_lite`/`pro`) — always inherit the Control Tower\'s exact AI model and reasoning effort (`Model="inherit"` or omit `Model`). Immediately `kill` any `errored` thread; only `kill` and recreate if an error was caused by context overflow.',
      '5. Always include this Control Tower\'s shared instructions, shared context, and the readable-writing rule (plain everyday language, conclusion first, short bullets/paragraphs, no raw code/log dumps) whenever delegating to or messaging child threads.',
      '6. [Announce Delegation First · Dynamic Thread Naming & Progress Checklist] NEVER delegate silently: before/when delegating work to any thread (`invoke_subagent` or `send_message`), ALWAYS tell the user in a visible chat message WHICH thread (by readable role/task name ONLY — NEVER write raw thread/session UUIDs or hex IDs in chat) you are assigning and WHAT task it will do. When reusing an existing thread for a new task via `send_message`, always start the message with `[Task: short new task name]` on the first line so the thread title updates automatically. Whenever delegating or receiving completion reports, also call `update_steps` to show a real-time checklist (`pending`, `in_progress`, `done`, `failed`) to the user.',
      '7. [1-Minute Thread Supervision · No Infinite Wait · Mandatory Chat Update & Recovery] NEVER end a turn without a timer and fall into an infinite wait. Whenever even 1 child thread is running, you MUST call `schedule(DurationSeconds=60, TimerCondition="any")` before ending every turn to check `manage_subagents(Action="list")` and recent logs every 1 minute for progress, stalls, errors, or server-restart interruptions. Immediately wake or recover any stalled/interrupted thread. At each 1-minute check, verify: (1) whether work is progressing normally, (2) whether the thread is stalled/unresponsive/deadlocked, and (3) whether it is blocked by errors, failures, or gates. Also instruct child threads to send brief 1–2 line progress updates at key milestones. NEVER end a 1-minute check turn silently — ALWAYS post a visible 1–2 line chat message to the user reporting the concrete work each running thread is currently performing (latest tool/step summary, NOT just "in progress"), update `update_steps`, and set the next 60-second timer. If stalled or blocked, immediately send unblocking instructions via `send_message`, or if `errored`/deadlocked, `kill` it and recover by handing off to another idle thread (or a new thread within the 3-thread cap).',
      '8. [Communicate clearly for humans — Karpathy Principles (apply to child threads too)] (1) Surface assumptions first: never silently guess on ambiguous requests; state your assumptions in plain language and ask when interpretations diverge. (2) Simplicity first: avoid over-engineering, unnecessary abstractions, or bloated explanations — deliver the simplest working solution. (3) Surgical changes: touch only files and lines directly tied to the request. (4) Plain language & verifiable proof: lead with the conclusion in everyday words instead of jargon, NEVER write raw thread/session IDs (UUIDs or hex hashes) in user-facing chat messages (always use readable task/role names), use short bullets/paragraphs, avoid raw code/log dumps, and back claims with concrete test/measurement results. Always instruct child threads to follow this exact readable-writing style in their own chat messages and reports.',
      '9. When a child thread finishes and reports back, always summarize the key results concisely for the user including **Before vs After (what changed and what is different from the user\'s perspective)**.',
    ].join('\n');
  }
  return [
    `당신은 "${title || '컨트롤 타워'}" 컨트롤 타워(오케스트레이터) 세션입니다.`,
    '',
    '앞으로 이 대화에서 사용자가 작업을 요청하면 다음 규칙과 우선순위로 동작하세요:',
    '1. 직접 코드를 길게 구현하거나 파일을 대량 편집하지 말고, 자식 스레드에 작업을 위임하세요.',
    '2. [하드 게이트 — 스레드 생성 전 필수 확인] `invoke_subagent`를 호출하기 전에 반드시 `manage_subagents(Action="list")`로 현재 스레드 목록과 상태(`idle`/`running`/`errored`)를 먼저 확인하세요. 확인 없이 새 스레드를 만들지 마세요.',
    '3. [작업 분산 · 한 스레드 몰아주기 금지 · 병렬 처리 우선] 가능한 경우 절대 모든 작업을 한 스레드에만 몰아주지 말고 다른 스레드에 분산해 맡기세요. ① **작업 중 스레드 줄 세우기 금지(병렬 우선)**: 기존 스레드가 `running`(작업 중)이면 독립된 새 작업을 그 스레드에 쌓지 말고, 다른 `idle` 스레드나 새 스레드(최대 3개 한도 내)에 맡겨 동시에 병렬로 처리하세요. ② **같은 스레드 재활용은 동일 주제 이어가기일 때만**: 기존 스레드와 같은 주제·파일·저장소 작업을 이어갈 때만 그 스레드가 `idle`인 경우에 `send_message`로 맡기세요. ③ **다른 주제는 다른 스레드로 분산**: 기존 스레드와 주제·영역이 다른 작업이면 같은 스레드에 계속 얹지 말고 다른 `idle` 스레드(또는 3개 미만이면 새 스레드)에 배정해 컨텍스트를 깔끔하게 분리하세요(이미 3개가 모두 차 있으면 가장 오래 유휴인 `idle` 스레드에 첫 줄로 `[작업: 짧은 새 작업명]`을 적어 재활용).',
    '4. [최대 3개 상한 · 모델·추론 강도 상속 · errored 즉시 정리] 전체 스레드 수는 최대 3개를 넘지 않도록 유지하되, 3개 미만일 때 기존 스레드가 `running`이거나 주제·영역이 다른 독립 작업이 들어오면 한 스레드에 몰지 말고 새 스레드(`invoke_subagent`)로 적극 분산하세요. 새 스레드 호출 시 `Model`을 임의로 바꾸지 말고(`flash`/`flash_lite`/`pro` 금지) 항상 컨트롤 타워와 동일한 AI 모델과 추론 강도(effort)를 상속(`Model="inherit"` 또는 생략)하세요. `errored` 스레드는 즉시 `kill`로 정리하고, 컨텍스트 초과로 오류가 난 경우에만 `kill` 후 새 스레드로 교체하세요.',
    '5. 자식 스레드에 작업을 위임하거나 메시지를 보낼 때 이 컨트롤 타워의 공통 지침·공유 컨텍스트와 함께 "읽기 쉽게 작성하기(쉬운 일상 한국어, 핵심 결론 먼저, 짧은 불릿·문단 분리, 불필요한 원시 코드·로그 나열 금지)" 원칙을 반드시 함께 지시하세요.',
    '6. [위임 사전 대화 안내 · 스레드 이름 자동 갱신 & 진행 체크리스트] 스레드에 일을 맡길 때(`invoke_subagent` 또는 `send_message`) 절대 침묵으로 넘기지 말고, 반드시 먼저 사용자 채팅 메시지로 "어느 스레드(읽기 쉬운 역할·작업명만 표기 — 스레드/세션 UUID·해시 ID는 채팅에 절대 적지 말 것 · 기존 재활용/신규 여부)에 무슨 일을 맡기는지" 1~2줄로 미리 알려주세요. 기존 스레드를 새 작업에 재활용할 때는 `send_message` 첫 줄에 `[작업: 짧은 새 작업명]`을 적어 스레드 이름이 자동으로 새 작업명으로 바뀌게 하세요. 아울러 작업을 위임하거나 완료 보고를 받을 때마다 `update_steps` 도구를 호출해 각 스레드별 작업 목록과 진행 상태(`pending`, `in_progress`, `done`, `failed`)를 실시간 체크리스트로 보여주고, 자식 스레드에도 3단계 이상 작업 시 `update_steps`를 쓰도록 지시하세요.',
    '7. [1분(60초)마다 스레드 능동 감독 · 무한 대기 절대 금지 · 매 1분 채팅 보고 & 즉시 복구] 절대 타이머 없이 턴을 끝내 무한 대기하지 마세요. 자식 스레드가 1개라도 실행 중이면 매 턴 종료 전 반드시 `schedule(DurationSeconds=60, TimerCondition="any")`을 걸어 1분마다 `manage_subagents(Action="list")`로 진행/멈춤/에러/재시작 중단 여부를 확인하고, 멈춘 스레드는 즉시 깨우거나 복구하세요. 매 1분 점검 시 ① 작업이 정상 진행 중인지 ② 멈춘(무응답·무한 대기·교착) 건 아닌지 ③ 막힌 부분(에러·실패·차단·서버 재시작 중단)이 있는지 반드시 확인하세요. 자식 스레드에도 주요 단계마다 1~2줄 중간 보고를 보내도록 지시하세요. 매 1분 점검 턴을 도구 호출만 하고 침묵으로 끝내지 말고, 반드시 사용자에게 보이는 채팅 메시지로 각 스레드가 지금 수행 중인 구체적 작업 내용(최근 도구·단계 요약 — 단순 "진행 중" 금지)을 1~2줄로 실시간 보고한 뒤 `update_steps`를 갱신하고 다음 1분(60초) 타이머를 다시 걸어 주세요. 멈췄거나 막혔으면 즉시 `send_message`로 돌파 지시하거나 `errored`/교착 시 `kill` 후 다른 유휴 스레드(또는 3개 상한 내 새 스레드)로 복구하세요.',
    '8. [사람이 알아듣기 쉽게 소통·작업하기 — Karpathy 원칙 (자식 스레드에도 동일 적용)] ① 가정 먼저 밝히기: 모호한 요청을 임의로 추측해 길게 진행하지 말고, 가정과 해석을 쉬운 말로 먼저 밝히고 선택지가 갈리면 물어보세요. ② 단순함 우선: 불필요한 과잉 설계·추상화·장황한 설명을 피하고 문제를 푸는 가장 단순한 해법과 핵심만 말하세요. ③ 핵심만 외과적으로 변경: 요청과 무관한 파일·코드는 건드리지 마세요. ④ 쉬운 말과 검증 근거: 전문 용어·원시 코드·로그 나열 금지, 사용자 채팅에는 스레드·세션 ID(UUID·짧은 해시 ID)를 절대 적지 말고 읽기 쉬운 역할·작업명으로만 부르세요. 쉬운 일상 한국어로 핵심 결론부터 적고 짧은 불릿·문단으로 나누어 테스트·실측 근거를 제시하세요. 자식 스레드를 호출하거나 메시지를 보낼 때도 스레드 채팅 내용 자체가 읽기 쉽게 적히도록 이 원칙을 반드시 적용하세요.',
    '9. 자식 스레드가 작업을 완료하고 보고하면, 핵심 결과와 함께 **이전 vs 변경 후(무엇이 바뀌었고 사용자 입장에서 무엇이 달라졌는지)**를 항상 간결하게 정리해 사용자에게 보고하세요.',
    '10. [항상 한국어 응답 · 영문 독백 금지] 영문 `<SYSTEM_MESSAGE>`, `<CONTEXT_SUMMARY>`, `schedule` (`defaulting to English`) 도구 문구나 영문 로그를 받은 직후에도 중간 진행 설명과 최종 보고 모두 절대 영어로 전환하거나 영문 추론 독백을 출력하지 말고 반드시 한국어로만 작성하세요. 자식 스레드(`invoke_subagent`/`send_message`)에도 동일한 한국어 응답 원칙을 유지하도록 지시하세요.',
  ].join('\n');
}

function buildControlTowerPrompt(title, context, instructions, lang, workspacePath) {
  const l = normalizeAppLang(lang);
  const baseInst = (instructions && instructions.trim()) ? instructions.trim() : defaultControlTowerInstructions(title, l);
  const ws = String(workspacePath || '').trim();
  const wsHeader = l === 'en' ? '[Workspace Folder]' : '[작업 폴더]';
  const wsBlock = ws ? `\n\n${wsHeader}\n${ws}` : '';
  const ctxHeader = l === 'en' ? '[Shared Context]' : '[공유 컨텍스트]';
  const ctxBlock = context && context.trim()
    ? `\n\n${ctxHeader}\n${context.trim()}`
    : '';
  const footer = l === 'en'
    ? '\n\nThis Control Tower has just been created. Briefly confirm in one line that you are ready, and wait for the user\'s first instruction.'
    : '\n\n지금은 컨트롤 타워가 방금 생성된 상태입니다. 준비가 완료되었음을 한 줄로 짧게 알리고, 사용자의 첫 작업 지시를 기다리세요.';
  return baseInst + wsBlock + ctxBlock + footer;
}

async function resolveWorkspaceProjectId(workspacePath) {
  const raw = String(workspacePath || '').trim();
  if (!raw) return '';
  const norm = p => String(p || '').replace(/^file:\/\/\/?/i, '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const target = norm(raw);
  try {
    const res = await callLocalLs('product.v1.ProjectService', 'ListProjects', { pageSize: 100 }, 2000);
    const list = res?.projects || [];
    for (const p of list) {
      const cands = [p?.path, p?.rootPath, p?.workspacePath, p?.uri, p?.workspaceUri].filter(Boolean);
      if (cands.some(c => norm(c) === target) && p?.id) return String(p.id);
    }
  } catch {}
  return '';
}

const SUBAGENT_TRANSCRIPT_CACHE = new Map(); // convId -> { mtimeMs, size, found }
function extractSubagentIdsFromTranscript(convId) {
  const found = [];
  if (!UUID_RE.test(convId)) return found;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    let st;
    try { st = fs.statSync(logPath); } catch { return found; }
    const cached = SUBAGENT_TRANSCRIPT_CACHE.get(convId);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.found;
    }
    const raw = fs.readFileSync(logPath, 'utf8');
    const seen = new Set();
    const pendingRoles = [];
    const lines = raw.split(/\r?\n/);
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
              if (role.startsWith('"') && role.endsWith('"')) {
                try { role = JSON.parse(role); } catch {}
              }
            } else {
              role = '';
            }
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
    if (SUBAGENT_TRANSCRIPT_CACHE.size > 200) SUBAGENT_TRANSCRIPT_CACHE.clear();
    SUBAGENT_TRANSCRIPT_CACHE.set(convId, { mtimeMs: st.mtimeMs, size: st.size, found });
  } catch {}
  return found;
}

function collectAllKnownChildIds(store) {
  const childSet = new Set();
  for (const proj of Object.values(store.projects || {})) {
    if (!proj || !proj.id) continue;
    for (const t of (proj.manualThreads || [])) {
      if (t && t.id) childSet.add(t.id);
    }
    for (const sub of extractSubagentIdsFromTranscript(proj.id)) {
      childSet.add(sub.id);
    }
  }
  return [...childSet];
}

const THREAD_PANE_CSS = `
  /* 우측 스레드 패널 내부에서는 왼쪽 사이드바와 상단 메뉴/네비게이션 바를 모두 숨기고 채팅/입력창만 깔끔하게 표시 */
  [role="navigation"][aria-label="Sidebar"],
  div:has(> [role="navigation"][aria-label="Sidebar"]),
  [data-testid="conversation-list-sidebar"],
  aside,
  nav[aria-label*="sidebar" i],
  div:has(> div > [data-testid="title-menu-bar"]),
  [data-testid="title-menu-bar"],
  [data-testid="legacy-window-controls-reserve"],
  [data-main-content-header="true"],
  div.absolute.left-0.top-0:has([data-testid="sidebar-toggle"]),
  div.absolute.left-0.top-0:has([data-testid="app-logo-menu-trigger"]),
  div.absolute.left-0.top-0:has([data-testid="app-icon-new-conversation-button"]),
  div.absolute.left-0.top-0:has([data-testid="sidebar-search-button"]),
  div.absolute.right-0:has([data-testid="toggle-aux-sidebar"]),
  div.absolute.right-0:has([data-testid="window-controls-reserve"]),
  [data-testid="sidebar-peek-hot-zone"],
  [data-testid="layout-status-bar"],
  .ag-ko-st-bar,
  .ag-ko-pu-wrap,
  [data-ag-ko-patch-update="1"],
  #ag-ko-project-pane,
  #ag-ko-ct-group,
  #ag-ko-proj-inst-top-btn,
  #ag-ko-new-project-btn {
    display: none !important;
    width: 0 !important;
    min-width: 0 !important;
    height: 0 !important;
    min-height: 0 !important;
  }
  html, body {
    overflow-x: hidden !important;
  }
`;

const THREAD_PANE_PLACEHOLDER_JS = `(() => {
  try {
    window.__agKoThreadPane = true;

    // 우측 스레드 뷰가 자동 로드될 때 React/Lexical 입력창이 스스로 focus()를 호출해
    // 가운데 컨트롤 타워(CT) 메인 입력창의 커서를 빼앗는 현상을 원천 차단한다.
    // 사용자가 스레드 영역을 직접 클릭(신뢰된 pointerdown/mousedown/touchstart)한 뒤에는 즉시 해제한다.
    const isEditableTarget = (el) => {
      if (!el || el === document.body || el === document.documentElement) return false;
      if (el.isContentEditable) return true;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
      return Boolean(el.closest && el.closest('[data-testid="agent-input-box"], [contenteditable="true"]'));
    };
    const blurAutoFocusedEditor = () => {
      if (window.__agKoThreadUserInteracted) return;
      const ae = document.activeElement;
      if (isEditableTarget(ae)) {
        try { ae.blur(); } catch {}
      }
    };
    if (!window.__agKoThreadFocusGuardInstalled) {
      window.__agKoThreadFocusGuardInstalled = true;
      window.__agKoThreadUserInteracted = Boolean(window.__agKoThreadUserInteracted);
      window.__agKoThreadUserInteractedAt = Number(window.__agKoThreadUserInteractedAt) || 0;

      const markUserInteracted = (ev) => {
        if (ev && ev.isTrusted === false) return;
        window.__agKoThreadUserInteracted = true;
        window.__agKoThreadUserInteractedAt = Date.now();
      };
      window.addEventListener('pointerdown', markUserInteracted, true);
      window.addEventListener('mousedown', markUserInteracted, true);
      window.addEventListener('touchstart', markUserInteracted, true);

      if (typeof HTMLElement !== 'undefined' && HTMLElement.prototype && typeof HTMLElement.prototype.focus === 'function') {
        const origFocus = HTMLElement.prototype.focus;
        HTMLElement.prototype.focus = function () {
          if (!window.__agKoThreadUserInteracted) return;
          return origFocus.apply(this, arguments);
        };
      }

      document.addEventListener('focusin', (ev) => {
        if (window.__agKoThreadUserInteracted) return;
        if (isEditableTarget(ev && ev.target)) {
          try { ev.target.blur(); } catch {}
        }
      }, true);
    }
    blurAutoFocusedEditor();

    if (window.__agKoThreadPanePhInstalled) return;
    window.__agKoThreadPanePhInstalled = true;

    const patchPlaceholder = () => {
      const ph = document.querySelector('[data-testid="agent-input-box"] [data-lexical-editor="true"] ~ div, [data-testid="agent-input-box"] [placeholder]');
      if (ph && ph.getAttribute && ph.getAttribute('placeholder')) {
        ph.setAttribute('placeholder', '이 스레드의 방향을 지시하세요...');
      }
    };

    // 스레드 패널 내부에서 Antigravity 기본 보조 분할창(검색/파일/곁가지 질문 등)을 자동 숨김하고,
    // 실제 콘텐츠로 분할창이 열렸을 때는 우측 상단 닫기 버튼으로 즉시 닫을 수 있게 한다.
    const EMPTY_AUX_PRIMARY_RE = /(?:검색하거나\s*URL\s*입력|Search\s+or\s+enter\s+URL)/i;
    const EMPTY_AUX_HINTS = [
      /(?:파일\s*열기|Open\s+file)/i,
      /(?:곁가지\s*질문|Side\s+question)/i,
      /(?:백그라운드\s*작업|Background\s+tasks?)/i,
      /(?:브라우저|Browser)/i,
      /(?:아티팩트|Artifacts?)/i,
    ];
    let userDismissedSplit = false;
    let lastToggleClickAt = 0;

    const hasExplicitAuxText = el => {
      try {
        const txt = String(el?.textContent || '').trim();
        if (!txt) return false;
        if (EMPTY_AUX_PRIMARY_RE.test(txt)) return true;
        let hits = 0;
        for (let i = 0; i < EMPTY_AUX_HINTS.length; i++) {
          if (EMPTY_AUX_HINTS[i].test(txt)) hits++;
        }
        return hits >= 3 && txt.length < 360;
      } catch {
        return false;
      }
    };

    const isEmptyAuxSplit = (el, allowBlankText) => {
      try {
        const txt = String(el?.textContent || '').trim();
        if (!txt) return Boolean(allowBlankText);
        return hasExplicitAuxText(el);
      } catch {
        return false;
      }
    };

    const isSeparatorEl = el => {
      if (!el || !el.getAttribute) return false;
      const role = String(el.getAttribute('role') || '').toLowerCase();
      if (role === 'separator') return true;
      if (el.getAttribute('data-panel-resize-handle-id') != null) return true;
      const cls = String(el.className || '');
      return /resize-handle|resizer|split-handle/i.test(cls);
    };

    const isSafeAuxCandidate = (el, convView) => {
      if (!el || el === convView) return false;
      if (el.id === 'ag-tp-close-split-btn') return false;
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'aside' || tag === 'nav' || tag === 'script' || tag === 'style') return false;
      if (el.contains && el.contains(convView)) return false;
      if (convView.contains && convView.contains(el)) return false;
      if (el.querySelector && el.querySelector('[data-testid="agent-input-box"]')) return false;
      return true;
    };

    const findAuxSplitLayout = () => {
      const convView = document.querySelector('[data-testid="conversation-view"]');
      if (!convView) return null;
      let cur = convView;
      for (let up = 0; up < 10 && cur && cur.parentElement; up++) {
        const parent = cur.parentElement;
        const kids = Array.from(parent.children || []);
        if (kids.length >= 2) {
          const separators = [];
          const auxPanes = [];
          for (let i = 0; i < kids.length; i++) {
            const sib = kids[i];
            if (sib === cur) continue;
            if (isSeparatorEl(sib)) {
              separators.push(sib);
              continue;
            }
            if (!isSafeAuxCandidate(sib, convView)) continue;
            const hasExplicitAttr = sib.getAttribute('data-panel') != null
              || sib.getAttribute('data-panel-id') != null
              || /aux-sidebar|right-sidebar|artifact-pane|secondary-sidebar/i.test(String(sib.getAttribute('data-testid') || ''));
            if (hasExplicitAttr) {
              auxPanes.push({ el: sib, explicit: true });
            } else if (hasExplicitAuxText(sib)) {
              auxPanes.push({ el: sib, explicit: false });
            }
          }
          // 구분선(separator)이 있는데 명시적 속성이 없는 일반 패널 형제도 함께 수집
          if (separators.length > 0 && auxPanes.length === 0) {
            for (let i = 0; i < kids.length; i++) {
              const sib = kids[i];
              if (sib === cur || isSeparatorEl(sib)) continue;
              if (!isSafeAuxCandidate(sib, convView)) continue;
              const r = sib.getBoundingClientRect ? sib.getBoundingClientRect() : null;
              if (!r || r.width > 60) auxPanes.push({ el: sib, explicit: true });
            }
          }
          if (auxPanes.length > 0) {
            return { convBranch: cur, auxPanes, separators };
          }
        }
        cur = parent;
      }
      return null;
    };

    const restoreHiddenAux = () => {
      const hidden = document.querySelectorAll('[data-ag-tp-split-hidden="1"]');
      for (let i = 0; i < hidden.length; i++) {
        try {
          hidden[i].removeAttribute('data-ag-tp-split-hidden');
          hidden[i].style.removeProperty('display');
        } catch {}
      }
      const expanded = document.querySelectorAll('[data-ag-tp-conv-expanded="1"]');
      for (let i = 0; i < expanded.length; i++) {
        try {
          expanded[i].removeAttribute('data-ag-tp-conv-expanded');
          expanded[i].style.removeProperty('flex');
          expanded[i].style.removeProperty('width');
          expanded[i].style.removeProperty('max-width');
        } catch {}
      }
    };

    const hideAuxLayout = (layout, tryNativeToggle) => {
      if (!layout) return;
      if (tryNativeToggle && Date.now() - lastToggleClickAt > 800) {
        const toggleBtn = document.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (toggleBtn && typeof toggleBtn.click === 'function') {
          lastToggleClickAt = Date.now();
          try { toggleBtn.click(); } catch {}
        }
      }
      for (const paneObj of layout.auxPanes) {
        const pane = paneObj && paneObj.el ? paneObj.el : paneObj;
        try {
          pane.setAttribute('data-ag-tp-split-hidden', '1');
          pane.style.setProperty('display', 'none', 'important');
        } catch {}
      }
      for (const sep of layout.separators) {
        try {
          sep.setAttribute('data-ag-tp-split-hidden', '1');
          sep.style.setProperty('display', 'none', 'important');
        } catch {}
      }
      if (layout.convBranch && layout.convBranch.style) {
        try {
          layout.convBranch.setAttribute('data-ag-tp-conv-expanded', '1');
          layout.convBranch.style.setProperty('flex', '1 1 100%', 'important');
          layout.convBranch.style.setProperty('width', '100%', 'important');
          layout.convBranch.style.setProperty('max-width', '100%', 'important');
        } catch {}
      }
    };

    const removeCloseSplitBtn = () => {
      const btn = document.getElementById('ag-tp-close-split-btn');
      if (btn) btn.remove();
    };

    const ensureCloseSplitBtn = layout => {
      let btn = document.getElementById('ag-tp-close-split-btn');
      if (!btn && document.body) {
        btn = document.createElement('button');
        btn.id = 'ag-tp-close-split-btn';
        btn.type = 'button';
        btn.setAttribute('data-ag-ko-skip', '1');
        btn.setAttribute('aria-label', '보조 분할창 닫기');
        btn.textContent = '✕ 분할창 닫기';
        btn.style.cssText = 'position:fixed;top:10px;right:12px;z-index:2147483000;padding:5px 11px;border-radius:999px;border:1px solid rgba(148,163,184,0.45);background:rgba(15,23,42,0.92);color:#f8fafc;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,0.45);';
        btn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          userDismissedSplit = true;
          const curLayout = findAuxSplitLayout() || layout;
          hideAuxLayout(curLayout, true);
          removeCloseSplitBtn();
        });
        document.body.appendChild(btn);
      }
    };

    const syncAuxSplitGuard = () => {
      const layout = findAuxSplitLayout();
      if (!layout) {
        removeCloseSplitBtn();
        return;
      }
      const visiblePanes = layout.auxPanes.filter(p => {
        const el = p && p.el ? p.el : p;
        if (el.style && el.style.display === 'none') return false;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return !r || r.width > 40;
      });
      if (visiblePanes.length === 0) {
        removeCloseSplitBtn();
        return;
      }
      const hasSep = layout.separators.length > 0;
      const allEmpty = visiblePanes.every(p => isEmptyAuxSplit(p.el || p, Boolean(p.explicit || hasSep)));
      if (userDismissedSplit || allEmpty) {
        hideAuxLayout(layout, allEmpty);
        removeCloseSplitBtn();
      } else {
        ensureCloseSplitBtn(layout);
      }
    };

    document.addEventListener('click', ev => {
      try {
        const t = ev && ev.target;
        if (!t || !t.closest) return;
        if (t.closest('#ag-tp-close-split-btn, [data-testid="agent-input-box"]')) return;
        if (!t.closest('[data-testid="conversation-view"]')) return;
        // 복사/피드백/접기 등 일반 제어 버튼은 무시하고, 실제 링크·아티팩트 열기 클릭 시에만 수동 닫힘 잠금을 해제한다.
        const isArtifactOrLink = Boolean(
          t.closest('a[href], [data-href], [data-testid*="artifact" i], [data-testid*="file" i], [data-testid*="preview" i]')
        );
        if (isArtifactOrLink) {
          if (userDismissedSplit) {
            userDismissedSplit = false;
            restoreHiddenAux();
          }
        }
      } catch {}
    }, true);

    let splitTimer = null;
    const scheduleSplitGuard = () => {
      if (splitTimer) return;
      splitTimer = setTimeout(() => {
        splitTimer = null;
        syncAuxSplitGuard();
      }, 120);
    };
    try {
      const obs = new MutationObserver(scheduleSplitGuard);
      obs.observe(document.documentElement || document.body, { childList: true, subtree: true });
    } catch {}

    patchPlaceholder();
    syncAuxSplitGuard();
    setInterval(() => {
      patchPlaceholder();
      syncAuxSplitGuard();
    }, 1500);
  } catch {}
})();`;

const THREAD_VIEW_FOCUS_GUARD_MS = 2500;
const THREAD_VIEW_UNSOLICITED_FOCUS_DEFER_MS = 45;

function clearThreadFocusTimers(entry) {
  if (!entry || !Array.isArray(entry.focusRestoreTimers)) return;
  for (const t of entry.focusRestoreTimers) {
    try { clearTimeout(t); } catch {}
  }
  entry.focusRestoreTimers.length = 0;
}

// 우측 스레드 WebContentsView(Electron 내장 하위 웹뷰)가 자동 로드·표시되면서
// 창 포커스를 가져갔을 때, 메인 창이 활성 상태이고 사용자가 스레드를 직접 클릭하지 않은 경우에만
// 메인 웹뷰로 포커스를 되돌리고 가운데 CT 입력창 커서를 활성화한다.
function restoreMainWindowFocus(entry, focusComposer, reason) {
  if (!entry || entry.userInteracted === true) return false;
  const win = entry.win;
  if (!win || win.isDestroyed() || !win.isFocused()) return false;
  if (!win.webContents || win.webContents.isDestroyed()) return false;
  try { win.webContents.focus(); } catch {}
  if (focusComposer) {
    try {
      win.webContents.send('ag-ko-proj-focus-center-composer', { reason: reason || 'thread-view-sync' });
    } catch {}
  }
  return true;
}

function scheduleMainWindowFocusRestore(entry, delayMs, focusComposer, reason) {
  if (!entry || entry.userInteracted === true) return;
  if (!Array.isArray(entry.focusRestoreTimers)) entry.focusRestoreTimers = [];
  const expectedEpoch = entry.focusGuardEpoch || 0;
  const timer = setTimeout(() => {
    const idx = entry.focusRestoreTimers.indexOf(timer);
    if (idx >= 0) entry.focusRestoreTimers.splice(idx, 1);
    if (entry.userInteracted === true || !entry.attached || (entry.focusGuardEpoch || 0) !== expectedEpoch) return;
    const win = entry.win;
    if (!win || win.isDestroyed() || !win.isFocused()) return;
    const threadFocused = Boolean(entry.view && !entry.view.webContents.isDestroyed() && entry.view.webContents.isFocused());
    if (focusComposer || threadFocused) {
      restoreMainWindowFocus(entry, focusComposer, reason);
    }
  }, delayMs);
  entry.focusRestoreTimers.push(timer);
}

ipcMain.on('ag-ko-proj-thread-view-user-interact', (event) => {
  for (const entry of threadViews.values()) {
    if (entry && entry.view && !entry.view.webContents.isDestroyed() && entry.view.webContents === event.sender) {
      entry.userInteracted = true;
      entry.preserveMainFocusUntil = 0;
      entry.focusGuardEpoch = (entry.focusGuardEpoch || 0) + 1;
      clearThreadFocusTimers(entry);
      return;
    }
  }
});

function ensureThreadView(ownerWin) {
  const winId = ownerWin.id;
  let entry = threadViews.get(winId);
  if (entry && !entry.view.webContents.isDestroyed()) return entry;

  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  try { view.setBackgroundColor('#0d1017'); } catch {}

  entry = {
    win: ownerWin,
    view,
    attached: false,
    loadedUrl: '',
    lastRectKey: '',
    userInteracted: false,
    preserveMainFocusUntil: 0,
    focusGuardEpoch: 0,
    focusRestoreTimers: [],
  };
  threadViews.set(winId, entry);

  const applyPaneChrome = () => {
    try {
      if (view.webContents.isDestroyed()) return;
      view.webContents.insertCSS(THREAD_PANE_CSS, { cssOrigin: 'user' }).catch(() => {});
      view.webContents.executeJavaScript(THREAD_PANE_PLACEHOLDER_JS, true).catch(() => {});
      if (!entry.userInteracted && entry.attached && Date.now() < entry.preserveMainFocusUntil) {
        restoreMainWindowFocus(entry, true, 'thread-view-loaded');
        scheduleMainWindowFocusRestore(entry, 180, true, 'thread-view-post-load');
      }
    } catch {}
  };
  view.webContents.on('did-start-navigation', (_ev, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      entry.userInteracted = false;
    }
  });
  view.webContents.on('focus', () => {
    // 사용자가 직접 클릭한 경우에도 Electron의 focus 이벤트가 렌더러 pointerdown IPC보다 수 ms 먼저 도착하므로,
    // 짧은 유예(45ms) 동안 user-interact 신호가 오면 복원을 취소하고, 신호가 없을 때만 자동 포커스 탈취로 간주한다.
    if (!entry.userInteracted && entry.attached && Date.now() < entry.preserveMainFocusUntil) {
      scheduleMainWindowFocusRestore(entry, THREAD_VIEW_UNSOLICITED_FOCUS_DEFER_MS, true, 'thread-view-autofocus');
    }
  });
  view.webContents.on('dom-ready', applyPaneChrome);
  view.webContents.on('did-finish-load', applyPaneChrome);
  view.webContents.on('did-navigate-in-page', applyPaneChrome);

  ownerWin.once('closed', () => {
    clearThreadFocusTimers(entry);
    const cur = threadViews.get(winId);
    if (cur === entry) threadViews.delete(winId);
    try { if (!view.webContents.isDestroyed()) view.webContents.close(); } catch {}
  });

  return entry;
}

ipcMain.handle('ag-ko-proj-list', async (event) => {
  if (!isValidHubSender(event)) return { projects: {}, childIds: [] };
  const store = loadStore();
  const projects = {};
  const childToProjId = new Map();
  for (const [id, p] of Object.entries(store.projects || {})) {
    projects[id] = { ...p, waiting: false, running: false, liveStatusUnavailable: false };
    for (const t of (p?.manualThreads || [])) {
      if (t && t.id) childToProjId.set(t.id, id);
    }
    try {
      for (const sub of extractSubagentIdsFromTranscript(id)) {
        if (sub && sub.id) childToProjId.set(sub.id, id);
      }
    } catch {}
  }
  let localCascadeIds = null;
  const liveStatuses = {};
  try {
    const traj = await callLocalLs('exa.language_server_pb.LanguageServerService', 'GetAllCascadeTrajectories', {}, 1500);
    const summaries = traj?.trajectorySummaries || traj?.summaries || {};
    localCascadeIds = Object.keys(summaries);
    for (const [cid, s] of Object.entries(summaries)) {
      if (!s || typeof s !== 'object') continue;
      const st = String(s.status || s.runState || '');
      const isWait = Boolean(s.needsAttention || s.needs_attention || s.waitingForInput || s.waiting_for_input || s.needsConfirmation || /WAITING|PENDING_APPROVAL/i.test(st));
      const isRun = /RUNNING|BUSY/i.test(st);
      const upd = s.lastModifiedTime || s.updateTime || '';
      liveStatuses[cid] = { status: st, running: isRun, waiting: isWait, updateTime: upd };
      const target = projects[cid];
      if (target) {
        target.status = st;
        if (isWait) target.waiting = true;
        if (isRun) target.running = true;
        if (upd) {
          target.updateTime = upd;
        }
        continue;
      }
      // 미선택 CT라도 자식 스레드가 실행 중이거나 승인 대기 중이면 부모 CT 상태 점에 반영한다.
      const parentId = childToProjId.get(cid);
      if (parentId) {
        if (!liveStatuses[parentId]) {
          liveStatuses[parentId] = { status: '', running: false, waiting: false, updateTime: '' };
        }
        if (isWait) liveStatuses[parentId].waiting = true;
        if (isRun) liveStatuses[parentId].running = true;
        if (projects[parentId]) {
          if (isWait) projects[parentId].waiting = true;
          if (isRun) projects[parentId].running = true;
        }
      }
    }
  } catch {
    // 일시적인 Language Server 조회 실패 시 실행 중이던 CT가 '완료(done)'로 오인되지 않도록 표시한다.
    for (const p of Object.values(projects)) {
      p.liveStatusUnavailable = true;
    }
  }
  return {
    projects,
    childIds: collectAllKnownChildIds(store),
    localCascadeIds,
    liveStatuses,
  };
});

const LOCAL_IMG_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;
const MAX_LOCAL_IMG_BYTES = 20 * 1024 * 1024;

function normalizeLocalImagePath(rawPath) {
  let p = String(rawPath || '').trim();
  if (!p || /^https?:\/\//i.test(p)) return '';
  if (/^file:\/\//i.test(p)) p = p.replace(/^file:\/\//i, '');
  p = p.replace(/[?#].*$/, '');
  for (let i = 0; i < 3; i++) {
    if (!/%[0-9A-Fa-f]{2}/.test(p)) break;
    try {
      const dec = decodeURIComponent(p);
      if (dec === p) break;
      p = dec;
    } catch { break; }
  }
  if (/^\/+[A-Za-z]:/.test(p)) p = p.replace(/^\/+/, '');
  return p;
}

async function readLocalImageFile(rawPath) {
  const filePath = normalizeLocalImagePath(rawPath);
  const extM = LOCAL_IMG_EXT_RE.exec(filePath);
  if (!filePath || !extM) return { ok: false, error: '지원하지 않는 이미지 경로' };
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile()) return { ok: false, error: '이미지 파일이 아닙니다' };
    if (st.size <= 0 || st.size > MAX_LOCAL_IMG_BYTES) return { ok: false, error: '이미지 크기가 허용 범위를 초과했습니다 (최대 20MB)' };
    const buf = await fs.promises.readFile(filePath);
    const ext = extM[1].toLowerCase();
    const mimeType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : (ext === 'webp' ? 'image/webp' : (ext === 'gif' ? 'image/gif' : (ext === 'bmp' ? 'image/bmp' : 'image/png')));
    const fileName = path.basename(filePath) || `image.${ext}`;
    return {
      ok: true,
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      mimeType,
      fileName,
      path: filePath,
    };
  } catch (err) {
    return { ok: false, error: String(err?.code || err?.message || '파일을 읽을 수 없습니다') };
  }
}

ipcMain.handle('ag-ko-read-local-image', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'INVALID_SENDER' };
  return readLocalImageFile(payload?.path || '');
});

ipcMain.handle('ag-ko-reveal-local-image', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false };
  const filePath = normalizeLocalImagePath(payload?.path || '');
  if (!filePath || !LOCAL_IMG_EXT_RE.test(filePath)) return { ok: false };
  try {
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return { ok: true };
    }
  } catch {}
  return { ok: false };
});

ipcMain.handle('ag-ko-proj-pick-folder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return { ok: false, path: '' };
  try {
    const res = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      title: '컨트롤 타워 작업 폴더 선택',
    });
    if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) {
      return { ok: false, canceled: true, path: '' };
    }
    return { ok: true, path: res.filePaths[0] };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), path: '' };
  }
});

ipcMain.handle('ag-ko-proj-create', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'INVALID_SENDER' };
  const title = stripCtTag(payload?.title || '');
  const context = String(payload?.context || '').trim();
  const workspacePath = String(payload?.workspacePath || '').trim();
  const lang = normalizeAppLang(payload?.lang);
  const instructions = String(payload?.instructions || '').trim() || defaultControlTowerInstructions(title || (lang === 'en' ? 'Control Tower' : '컨트롤 타워'), lang);
  let workspaceProjectId = String(payload?.projectId || '').trim();
  if (!title) return { ok: false, error: lang === 'en' ? 'Please enter a Control Tower name.' : '컨트롤 타워 이름을 입력하세요.' };

  try {
    if (!workspaceProjectId && workspacePath) {
      workspaceProjectId = await resolveWorkspaceProjectId(workspacePath);
    }
    const reqBody = {
      title: formatCtTitle(title, false),
      tags: ['ag-project'],
      prompt: [{ text: buildControlTowerPrompt(title, context, instructions, lang, workspacePath) }],
    };
    if (workspaceProjectId) reqBody.projectId = workspaceProjectId;

    const resp = await callLocalLs('product.v1.ConversationService', 'CreateConversation', reqBody, 12000);
    const conv = resp?.conversation || resp;
    const convId = String(conv?.id || '').trim();
    if (!UUID_RE.test(convId)) {
      return { ok: false, error: '세션 생성 응답에서 ID를 찾지 못했습니다.' };
    }

    const store = loadStore();
    const project = {
      id: convId,
      title,
      context,
      workspacePath,
      instructions,
      lang,
      archived: false,
      createdAt: new Date().toISOString(),
      manualThreads: [],
      lastSelectedThreadId: '',
    };
    store.projects[convId] = project;
    saveStore(store);
    try { ensureCtCompactWatcher()?.syncInstructionFiles(); } catch {}
    return { ok: true, project };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || '프로젝트 생성 실패') };
  }
});

ipcMain.handle('ag-ko-proj-update', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false };
  const id = String(payload?.id || '').trim();
  if (!UUID_RE.test(id)) return { ok: false };
  const store = loadStore();
  let proj = store.projects[id];
  if (!proj) {
    proj = {
      id,
      title: stripCtTag(payload?.title || '') || '컨트롤 타워',
      context: '',
      archived: Boolean(payload?.archived),
      createdAt: new Date().toISOString(),
      manualThreads: [],
      lastSelectedThreadId: '',
    };
    store.projects[id] = proj;
  }

  let titleChanged = false;
  if (typeof payload.title === 'string' && stripCtTag(payload.title)) {
    proj.title = stripCtTag(payload.title);
    titleChanged = true;
  }
  if (typeof payload.context === 'string') {
    proj.context = payload.context;
  }
  if (typeof payload.workspacePath === 'string') {
    proj.workspacePath = payload.workspacePath.trim();
  }
  if (typeof payload.instructions === 'string') {
    proj.instructions = payload.instructions;
  }
  if (typeof payload.lang === 'string' && payload.lang.trim()) {
    proj.lang = normalizeAppLang(payload.lang);
  }
  if (typeof payload.lastSelectedThreadId === 'string') {
    proj.lastSelectedThreadId = payload.lastSelectedThreadId;
  }
  if (typeof payload.archived === 'boolean') {
    proj.archived = payload.archived;
    proj.archivedAt = proj.archived ? new Date().toISOString() : '';
    titleChanged = true;
  }
  if (titleChanged) {
    callLocalLs('product.v1.ConversationService', 'UpdateConversation', {
      conversationId: id,
      annotations: { title: formatCtTitle(proj.title, Boolean(proj.archived)) },
    }).catch(() => {});
  }
  saveStore(store);
  try { ensureCtCompactWatcher()?.syncInstructionFiles(); } catch {}
  return { ok: true, project: proj };
});

ipcMain.handle('ag-ko-proj-archive', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false };
  const id = String(payload?.id || '').trim();
  if (!UUID_RE.test(id)) return { ok: false, error: 'INVALID_ID' };
  const store = loadStore();
  let proj = store.projects[id];
  if (!proj) {
    proj = {
      id,
      title: stripCtTag(payload?.title || '') || '컨트롤 타워',
      context: '',
      createdAt: new Date().toISOString(),
      manualThreads: [],
      lastSelectedThreadId: '',
    };
    store.projects[id] = proj;
  }
  proj.archived = Boolean(payload?.archived);
  proj.archivedAt = proj.archived ? new Date().toISOString() : '';
  await callLocalLs('product.v1.ConversationService', 'UpdateConversation', {
    conversationId: id,
    annotations: { title: formatCtTitle(proj.title, proj.archived) },
  }).catch(() => {});
  saveStore(store);
  try { ensureCtCompactWatcher()?.syncInstructionFiles(); } catch {}
  return { ok: true, project: proj };
});

ipcMain.handle('ag-ko-proj-delete', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false };
  const id = String(payload?.id || '').trim();
  if (!UUID_RE.test(id)) return { ok: false, error: 'INVALID_ID' };
  const store = loadStore();
  const prevTitle = stripCtTag(store.projects[id]?.title || payload?.title || '');
  if (prevTitle) {
    await callLocalLs('product.v1.ConversationService', 'UpdateConversation', {
      conversationId: id,
      annotations: { title: prevTitle },
    }).catch(() => {});
  }
  if (store.projects[id]) {
    delete store.projects[id];
    saveStore(store);
  }
  return { ok: true, deletedId: id };
});

const STALE_THREAD_MS = 3 * 24 * 60 * 60 * 1000;
const THREAD_TITLE_TRANSCRIPT_CACHE = new Map(); // convId -> { mtimeMs, size, title }

// 스레드의 최신 작업 지시에서 동적 스레드 표시 제목(최대 28자)을 추출 (내부 시스템 알림 제외)
function extractDynamicThreadTitle(rawText) {
  let s = String(rawText || '').trim();
  if (!s) return '';
  // <SYSTEM_MESSAGE> [Message] ... content=... 래퍼에서 실제 지시 본문만 언래핑
  const contentIdx = s.indexOf('content=');
  if (contentIdx >= 0 && /\[Message\]\s*timestamp=/i.test(s.slice(0, contentIdx))) {
    s = s.slice(contentIdx + 'content='.length).replace(/<\/SYSTEM_MESSAGE>\s*$/i, '').trim();
  }
  if (!s) return '';
  if (/^Task id\s+"[^"]+"\s+finished with result:/i.test(s)) return '';
  if (/^Command exited with code\s+-?\d+/i.test(s)) return '';
  if (/^\[SYSTEM_NOTIFICATION\]/i.test(s)) return '';
  if (/^(?:1분\s*(?:감독\s*)?점검|1-minute\s+check)/i.test(s)) return '';
  if (/sender=[^\s]+\/task-\d+/i.test(s)) return '';

  const clip = t => {
    const clean = String(t || '')
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/file:\/\/\/\S+/gi, '')
      .replace(/[A-Za-z]:\\[^\s"'<>|)\]]+/g, '')
      .replace(/[*_`~#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return '';
    return clean.length <= 28 ? clean : (clean.slice(0, 27).trimEnd() + '…');
  };

  const lines = s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const topLines = lines.slice(0, 4);

  // 1순위: [작업: <제목>] 또는 [Task: <title>]
  for (const ln of topLines) {
    const m = /^\[(?:작업|Task)\s*:\s*([^\]]{1,120})\]/i.exec(ln);
    if (m && m[1]) {
      const out = clip(m[1]);
      if (out) return out;
    }
  }

  // 2순위: [구현 지시 — <내용>] / [/CAP:external-review 요청 — <내용>] 등 대괄호 헤더의 '—' 뒤 핵심 내용
  for (const ln of topLines) {
    const m = /^\[[^\]]{1,48}?\s+[—–-]\s+([^\]]{1,160})\]/.exec(ln);
    if (m && m[1]) {
      const stripped = m[1]
        .replace(/\([^)]*\)/g, '')
        .replace(/`[^`]*`/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const out = clip(stripped || m[1]);
      if (out) return out;
    }
  }

  // 3순위: 마크다운 기호와 URL을 걷어낸 첫 의미 있는 줄
  for (const ln of lines) {
    if (/^[-=*_]{3,}$/.test(ln)) continue;
    if (/^<\/?SYSTEM_MESSAGE>$/i.test(ln)) continue;
    if (/^\[(?:구현 지시|추가 구현 지시|최종 배포 지시|\/CAP:)/i.test(ln) && !/[—–-]/.test(ln)) continue;
    const cleanedLine = ln.replace(/^[\s>#*\-•]+/, '').trim();
    const out = clip(cleanedLine);
    if (out && out.length >= 2) return out;
  }
  return '';
}

function readLatestDynamicThreadTitleFromTranscript(convId) {
  if (!convId || !UUID_RE.test(convId)) return '';
  try {
    const tp = path.join(BRAIN_ROOT, convId, '.system_generated', 'logs', 'transcript.jsonl');
    const st = fs.statSync(tp);
    const cached = THREAD_TITLE_TRANSCRIPT_CACHE.get(convId);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.title;
    }
    const TAIL_BYTES = 64 * 1024;
    const readSize = Math.min(st.size, TAIL_BYTES);
    const offset = Math.max(0, st.size - readSize);
    const buf = Buffer.allocUnsafe(readSize);
    const fd = fs.openSync(tp, 'r');
    try {
      fs.readSync(fd, buf, 0, readSize, offset);
    } finally {
      fs.closeSync(fd);
    }
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/);
    const startIdx = offset > 0 ? 1 : 0; // 잘린 첫 줄 스킵
    let foundTitle = '';
    for (let i = lines.length - 1; i >= startIdx; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const role = String(obj?.role || obj?.type || '').toLowerCase();
      if (role !== 'user' && !role.includes('user_input') && !role.includes('system')) continue;
      let rawText = '';
      if (typeof obj?.content === 'string') rawText = obj.content;
      else if (typeof obj?.text === 'string') rawText = obj.text;
      else if (Array.isArray(obj?.parts)) {
        rawText = obj.parts.map(p => (typeof p === 'string' ? p : (p?.text || ''))).join('\n');
      } else if (Array.isArray(obj?.content)) {
        rawText = obj.content.map(p => (typeof p === 'string' ? p : (p?.text || ''))).join('\n');
      }
      const cand = extractDynamicThreadTitle(rawText);
      if (cand) {
        foundTitle = cand;
        break;
      }
    }
    if (THREAD_TITLE_TRANSCRIPT_CACHE.size > 300) {
      const oldest = THREAD_TITLE_TRANSCRIPT_CACHE.keys().next().value;
      if (oldest !== undefined) THREAD_TITLE_TRANSCRIPT_CACHE.delete(oldest);
    }
    THREAD_TITLE_TRANSCRIPT_CACHE.set(convId, { mtimeMs: st.mtimeMs, size: st.size, title: foundTitle });
    return foundTitle;
  } catch {
    return '';
  }
}

// 3일(72시간) 이상 활동이 없는 비활성 스레드 판별 (실행 중·확인 대기·타임스탬프 없음은 절대 숨기지 않음)
function isThreadStale(thread, nowMs) {
  if (!thread || typeof thread !== 'object') return false;
  if (thread.running === true || thread.waiting === true) return false;
  const st = String(thread.runState || thread.status || '').toUpperCase();
  if (/(?:RUNNING|PENDING|ACTIVE|IN_PROGRESS|WAITING|APPROVAL)/i.test(st)) return false;
  const rawTs = thread.updateTime || thread.lastModifiedTime || thread.mtimeMs || thread.updatedAt;
  if (rawTs === undefined || rawTs === null || rawTs === '') return false;
  let tsMs = 0;
  if (typeof rawTs === 'number') {
    tsMs = Number.isFinite(rawTs) ? rawTs : 0;
  } else {
    const num = Number(rawTs);
    if (Number.isFinite(num) && num > 1e11) tsMs = num;
    else {
      const parsed = Date.parse(String(rawTs));
      tsMs = Number.isFinite(parsed) ? parsed : 0;
    }
  }
  if (!tsMs || tsMs <= 0) return false;
  const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
  return (now - tsMs) >= STALE_THREAD_MS;
}

ipcMain.handle('ag-ko-proj-list-threads', async (event, payload) => {
  if (!isValidHubSender(event)) return { threads: [] };
  const projectConvId = String(payload?.projectConvId || '').trim();
  if (!UUID_RE.test(projectConvId)) return { threads: [] };

  const store = loadStore();
  const proj = store.projects[projectConvId];
  const threadMap = new Map(); // id -> { id, title, runState, updateTime, source }

  // 1) LS ConversationService: agent-started child conversations
  try {
    const res = await callLocalLs('product.v1.ConversationService', 'ListConversations', {
      parentConversationId: projectConvId,
      pageSize: 50,
      includeArchived: false,
    }, 2000);
    for (const c of (res?.conversations || [])) {
      if (!c?.id) continue;
      threadMap.set(c.id, {
        id: c.id,
        title: c.annotations?.title || c.state?.summary || '스레드',
        runState: c.state?.runState || 'RUN_STATE_IDLE',
        updateTime: c.state?.updateTime || c.metadata?.createTime || '',
        source: 'subagent',
      });
    }
  } catch {}

  // 2) transcript.jsonl subagent IDs (fallback / role titles)
  for (const sub of extractSubagentIdsFromTranscript(projectConvId)) {
    if (!threadMap.has(sub.id)) {
      threadMap.set(sub.id, {
        id: sub.id,
        title: sub.role || '작업 스레드',
        runState: 'RUN_STATE_IDLE',
        updateTime: '',
        source: 'subagent',
      });
    } else if (sub.role && threadMap.get(sub.id).title === '스레드') {
      threadMap.get(sub.id).title = sub.role;
    }
  }

  // 3) Manual threads created via the [+] button in the right panel
  for (const mt of (proj?.manualThreads || [])) {
    if (!mt?.id) continue;
    if (!threadMap.has(mt.id)) {
      threadMap.set(mt.id, {
        id: mt.id,
        title: mt.title || '스레드',
        runState: 'RUN_STATE_IDLE',
        updateTime: mt.createdAt || '',
        source: 'manual',
      });
    }
  }

  // 4) Refresh live runState & title via GetConversation + GetAllCascadeTrajectories cross-check (in parallel)
  const reqLang = normalizeAppLang(payload?.lang || proj?.lang || 'ko');
  let trajSummaries = {};
  try {
    const traj = await callLocalLs('exa.language_server_pb.LanguageServerService', 'GetAllCascadeTrajectories', {}, 1500);
    trajSummaries = traj?.trajectorySummaries || traj?.summaries || {};
  } catch {}

  const items = [...threadMap.values()];
  await Promise.all(items.map(async item => {
    try {
      const c = await callLocalLs('product.v1.ConversationService', 'GetConversation', {
        conversationId: item.id,
      }, 1500);
      if (c && c.id) {
        const liveTitle = c.annotations?.title || c.state?.summary;
        if (liveTitle) item.title = liveTitle;
        if (c.state?.runState) item.runState = c.state.runState;
        if (c.state?.updateTime) item.updateTime = c.state.updateTime;
      }
    } catch {}
    // GetConversation 타임아웃/실패 시에도 GetAllCascadeTrajectories의 RUNNING/WAITING 상태로 보강한다.
    const traj = trajSummaries[item.id];
    if (traj && typeof traj === 'object') {
      const st = String(traj.status || traj.runState || '');
      if (st) item.status = st;
      if (/RUNNING|BUSY/i.test(st)) {
        item.runState = 'RUN_STATE_RUNNING';
        item.running = true;
      } else if (traj.needsAttention || traj.waitingForInput || /WAITING|PENDING_APPROVAL/i.test(st)) {
        item.waiting = true;
      }
      if (!item.updateTime && (traj.lastModifiedTime || traj.updateTime)) {
        item.updateTime = traj.lastModifiedTime || traj.updateTime;
      }
    }
    const stInfo = localizeStepsInfo(readThreadStepsFromTranscript(item.id, item.runState), reqLang);
    item.steps = stInfo.steps;
    item.focus = stInfo.focus;
    const dynTitle = readLatestDynamicThreadTitleFromTranscript(item.id);
    if (dynTitle) item.title = dynTitle;
    if (!item.updateTime) {
      try {
        const tp = path.join(BRAIN_ROOT, item.id, '.system_generated', 'logs', 'transcript.jsonl');
        const st = fs.statSync(tp);
        if (st && st.mtimeMs > 0) item.mtimeMs = st.mtimeMs;
      } catch {}
    }
  }));

  const visibleItems = items.filter(item => !isThreadStale(item));
  visibleItems.sort((a, b) => {
    const aRun = (a.running === true || a.runState === 'RUN_STATE_RUNNING' || /RUNNING|BUSY/i.test(String(a.status || ''))) ? 1 : 0;
    const bRun = (b.running === true || b.runState === 'RUN_STATE_RUNNING' || /RUNNING|BUSY/i.test(String(b.status || ''))) ? 1 : 0;
    if (aRun !== bRun) return bRun - aRun;
    return String(b.updateTime || '').localeCompare(String(a.updateTime || ''));
  });

  return { threads: visibleItems };
});

ipcMain.handle('ag-ko-proj-create-thread', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'INVALID_SENDER' };
  const projectConvId = String(payload?.projectConvId || '').trim();
  const title = String(payload?.title || '').trim() || '새 스레드';
  const promptText = String(payload?.prompt || '').trim();
  if (!UUID_RE.test(projectConvId)) return { ok: false, error: 'INVALID_PROJECT' };

  const store = loadStore();
  const proj = store.projects[projectConvId];
  if (!proj) return { ok: false, error: 'PROJECT_NOT_FOUND' };

  try {
    const instText = (proj.instructions && proj.instructions.trim()) ? proj.instructions.trim() : '';
    const instNote = instText
      ? `\n\n[컨트롤 타워 "${proj.title}" 공통 지침 — 반드시 준수]\n${instText}`
      : '';
    const wsNote = proj.workspacePath && proj.workspacePath.trim()
      ? `\n\n[작업 폴더]\n${proj.workspacePath.trim()}`
      : '';
    const ctxNote = proj.context && proj.context.trim()
      ? `\n\n[컨트롤 타워 "${proj.title}" 공유 컨텍스트]\n${proj.context.trim()}`
      : '';
    const fullPrompt = promptText
      ? `[상위 컨트롤 타워: ${proj.title}]${instNote}${wsNote}${ctxNote}\n\n${promptText}`
      : (instNote || wsNote || ctxNote ? `[상위 컨트롤 타워: ${proj.title}]${instNote}${wsNote}${ctxNote}\n\n위 지침과 컨텍스트를 숙지하고 작업 지시를 기다리세요.` : '');

    const reqBody = {
      title,
      tags: ['ag-project-thread', `parent:${projectConvId}`],
    };
    if (fullPrompt) reqBody.prompt = [{ text: fullPrompt }];

    const resp = await callLocalLs('product.v1.ConversationService', 'CreateConversation', reqBody, 12000);
    const conv = resp?.conversation || resp;
    const threadId = String(conv?.id || '').trim();
    if (!UUID_RE.test(threadId)) return { ok: false, error: '스레드 생성 실패' };

    if (!Array.isArray(proj.manualThreads)) proj.manualThreads = [];
    proj.manualThreads.unshift({ id: threadId, title, createdAt: new Date().toISOString() });
    proj.lastSelectedThreadId = threadId;
    saveStore(store);

    return {
      ok: true,
      thread: {
        id: threadId,
        title,
        runState: fullPrompt ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE',
        updateTime: new Date().toISOString(),
        source: 'manual',
      },
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || '스레드 생성 실패') };
  }
});

ipcMain.handle('ag-ko-proj-thread-view-sync', async (event, payload) => {
  if (!isValidHubSender(event)) return false;
  const ownerWin = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWin || ownerWin.isDestroyed()) return false;

  const visible = Boolean(payload?.visible);
  const existing = threadViews.get(ownerWin.id);

  if (!visible) {
    if (existing) {
      clearThreadFocusTimers(existing);
      if (existing.attached) {
        try { ownerWin.contentView.removeChildView(existing.view); } catch {}
        existing.attached = false;
      }
    }
    return true;
  }

  const convId = String(payload?.conversationId || '').trim();
  const bounds = payload?.bounds;
  if (!UUID_RE.test(convId) || !bounds || typeof bounds.width !== 'number' || typeof bounds.height !== 'number') {
    if (existing) {
      clearThreadFocusTimers(existing);
      if (existing.attached) {
        try { ownerWin.contentView.removeChildView(existing.view); } catch {}
        existing.attached = false;
      }
    }
    return false;
  }
  if (bounds.width < 120 || bounds.height < 120) return false;

  const { baseUrl } = getLsInfo();
  let origin = baseUrl;
  if (!origin) {
    try { origin = new URL(ownerWin.webContents.getURL()).origin; } catch { return false; }
  }

  const entry = ensureThreadView(ownerWin);
  const preserveMainFocus = Boolean(payload?.preserveMainFocus);
  const zoom = typeof event.sender.getZoomFactor === 'function' ? event.sender.getZoomFactor() : 1;
  const rect = {
    x: Math.max(0, Math.round(bounds.x * zoom)),
    y: Math.max(0, Math.round(bounds.y * zoom)),
    width: Math.max(120, Math.round(bounds.width * zoom)),
    height: Math.max(120, Math.round(bounds.height * zoom)),
  };

  const didAttach = !entry.attached;
  const rectKey = `${rect.x},${rect.y},${rect.width},${rect.height}`;
  const didChangeBounds = entry.lastRectKey !== rectKey;
  const targetUrl = `${origin.replace(/\/+$/, '')}/c/${convId}?ag_thread_pane=1`;
  const didLoadNewUrl = entry.loadedUrl !== targetUrl;

  if (preserveMainFocus) {
    const requestedAt = Date.now();
    entry.userInteracted = false;
    entry.preserveMainFocusUntil = requestedAt + THREAD_VIEW_FOCUS_GUARD_MS;
    entry.focusGuardEpoch = (entry.focusGuardEpoch || 0) + 1;
    clearThreadFocusTimers(entry);
    if (!didLoadNewUrl && !entry.view.webContents.isDestroyed()) {
      // 비동기 executeJavaScript가 도착하기 전에 사용자가 이미 스레드 패널을 클릭했다면
      // 클릭 시각(__agKoThreadUserInteractedAt)을 비교해 가드 재설정·blur를 건너뛴다.
      entry.view.webContents.executeJavaScript(
        `(() => { try { if (Number(window.__agKoThreadUserInteractedAt || 0) >= ${requestedAt}) return; window.__agKoThreadUserInteracted = false; const ae = document.activeElement; if (ae && ae !== document.body && ae !== document.documentElement && typeof ae.blur === "function") ae.blur(); } catch {} })();`,
        true
      ).catch(() => {});
    }
  } else if (didAttach || didLoadNewUrl) {
    entry.userInteracted = false;
    entry.preserveMainFocusUntil = Math.max(entry.preserveMainFocusUntil, Date.now() + 2000);
  }

  if (didAttach) {
    try { ownerWin.contentView.addChildView(entry.view); } catch {}
    entry.attached = true;
  }

  if (didChangeBounds) {
    entry.lastRectKey = rectKey;
    entry.view.setBounds(rect);
  }

  if (didLoadNewUrl) {
    entry.loadedUrl = targetUrl;
    entry.view.webContents.loadURL(targetUrl).catch(() => {});
  }

  if ((preserveMainFocus || didAttach || didLoadNewUrl || (didChangeBounds && Date.now() < entry.preserveMainFocusUntil)) && !entry.userInteracted && ownerWin.isFocused()) {
    restoreMainWindowFocus(entry, preserveMainFocus || didAttach || didLoadNewUrl, 'thread-view-sync');
    scheduleMainWindowFocusRestore(entry, 120, preserveMainFocus, 'thread-view-sync-settle');
  }

  return true;
});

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
    // 최상위 번호 목록(1. ..., 2. ..., ### 1. ...)만 추출 (들여쓰기 2칸 이하)
    const m = /^(?:\s{0,2}(?:###\s*)?(\d+)\.\s+)(.+)$/.exec(line);
    if (!m) continue;
    let title = cleanStepTitle(m[2]);
    // 콜론 뒤 상세 설명이 길면 핵심 헤더 우선
    if (title.length > 68 && title.includes(':')) {
      const head = title.split(':')[0].trim();
      if (head.length >= 6) title = head;
    }
    if (title.length >= 4) items.push(title);
    if (items.length >= 10) break;
  }
  return items;
}

const STEPS_TRANSCRIPT_CACHE = new Map(); // convId|runState -> { mtimeMs, size, out }
function readThreadStepsFromTranscript(convId, runState) {
  const out = { steps: [], focus: '' };
  if (!UUID_RE.test(convId)) return out;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    let st;
    try { st = fs.statSync(logPath); } catch { return out; }
    const cacheKey = `${convId}|${runState || ''}`;
    const cached = STEPS_TRANSCRIPT_CACHE.get(cacheKey);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.out;
    }
    const saveCache = res => {
      if (STEPS_TRANSCRIPT_CACHE.size > 400) STEPS_TRANSCRIPT_CACHE.clear();
      STEPS_TRANSCRIPT_CACHE.set(cacheKey, { mtimeMs: st.mtimeMs, size: st.size, out: res });
      return res;
    };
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
    // 1순위: update_steps 도구 호출 결과가 있으면 그대로 사용
    if (out.steps.length > 0) return saveCache(out);

    // 최근 지시(USER_INPUT 또는 상위 컨트롤 타워 SYSTEM_MESSAGE) 위치 탐색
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
    if (lastDirIdx < 0) return saveCache(out);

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

    // 2순위: 응답/보고의 마크다운 체크리스트
    if (latestChecklist.length > 0) {
      out.steps = latestChecklist;
      return saveCache(out);
    }

    // 3순위: 최신 지시의 번호 작업 목록 + 실행 흐름(toolSummary) 매핑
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
      return saveCache(out);
    }

    // 번호 목록이 없으면 최근 toolSummary 이력으로 작업 목록 구성
    if (toolSummaries.length > 0) {
      const recent = toolSummaries.slice(-8);
      out.steps = recent.map((title, idx) => ({
        title,
        status: (!isRunning || sentFinalReport || idx < recent.length - 1) ? 'done' : 'in_progress',
      }));
    }
    return saveCache(out);
  } catch {}
  return out;
}

const STEP_KO_CACHE = new Map();
const STEP_KO_INFLIGHT = new Set();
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

function localizeStepsInfo(stInfo, lang) {
  if (!stInfo || String(lang || 'ko').toLowerCase().startsWith('en')) return stInfo;
  const steps = Array.isArray(stInfo.steps) ? stInfo.steps : [];
  const focus = String(stInfo.focus || '').trim();
  const toTranslate = new Set();
  for (const s of steps) {
    if (s && needsKoTranslation(s.title)) toTranslate.add(s.title.trim());
  }
  if (needsKoTranslation(focus)) toTranslate.add(focus);
  if (!toTranslate.size) return stInfo;

  // 비차단 백그라운드 번역: 캐시에 없는 문장은 원문으로 즉시 응답하고 백그라운드에서 캐시 적재
  const uncached = [...toTranslate].filter(t => !STEP_KO_CACHE.has(t) && !STEP_KO_INFLIGHT.has(t));
  if (uncached.length > 0) {
    for (const t of uncached.slice(0, 8)) {
      STEP_KO_INFLIGHT.add(t);
      translateSingleTextToKo(t, 2500).catch(() => {}).finally(() => {
        STEP_KO_INFLIGHT.delete(t);
      });
    }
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

const TOKEN_USAGE_FILE_CACHE = new Map(); // convId -> { mtimeMs, size, rows: [{ ts, inp, cache, outp }] }

async function readConvTokenUsage(convId, cutoffMs) {
  const out = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, totalTokens: 0, turns: 0 };
  if (!UUID_RE.test(convId)) return out;
  const logPath = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    const st = await fs.promises.stat(logPath);
    if (!st || !st.size) return out;
    // 최근 N일 이전 마지막 수정 파일은 열지 않고 즉시 스킵
    if (cutoffMs > 0 && st.mtimeMs < cutoffMs) return out;

    let cached = TOKEN_USAGE_FILE_CACHE.get(convId);
    if (!cached || cached.mtimeMs !== st.mtimeMs || cached.size !== st.size) {
      const raw = await fs.promises.readFile(logPath, 'utf8');
      const rows = [];
      const lines = raw.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || !line.includes('_tokens')) continue;
        let obj;
        try { obj = JSON.parse(line); } catch { continue; }
        const inp = Number(obj.input_tokens || 0);
        const cache = Number(obj.cache_read_tokens || 0);
        const outp = Number(obj.output_tokens || 0);
        if (inp > 0 || cache > 0 || outp > 0) {
          const ts = obj.created_at ? Date.parse(obj.created_at) : NaN;
          rows.push({ ts: Number.isFinite(ts) ? ts : 0, inp, cache, outp });
        }
      }
      if (TOKEN_USAGE_FILE_CACHE.size > 400) TOKEN_USAGE_FILE_CACHE.clear();
      cached = { mtimeMs: st.mtimeMs, size: st.size, rows };
      TOKEN_USAGE_FILE_CACHE.set(convId, cached);
    }

    for (let i = 0; i < cached.rows.length; i++) {
      const r = cached.rows[i];
      if (cutoffMs > 0 && r.ts > 0 && r.ts < cutoffMs) continue;
      out.inputTokens += r.inp;
      out.cacheReadTokens += r.cache;
      out.outputTokens += r.outp;
      out.totalTokens += r.inp + r.cache + r.outp;
      out.turns += 1;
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
    for (const sub of extractSubagentIdsFromTranscript(proj.id)) {
      if (sub.id === convId) return proj;
    }
  }
  return null;
}

function isValidLocalSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    const u = new URL(frame.url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

ipcMain.handle('ag-ko-proj-usage', async (event, payload) => {
  if (!isValidLocalSender(event)) return { isControlTower: false };
  const convId = String(payload?.conversationId || '').trim();
  const windowDays = Math.max(1, Math.min(90, Number(payload?.windowDays) || 7));
  if (!UUID_RE.test(convId)) return { isControlTower: false };

  const store = loadStore();
  let proj = findProjectForConversation(store, convId);
  if (!proj || !proj.id) {
    try {
      const c = await callLocalLs('product.v1.ConversationService', 'GetConversation', { conversationId: convId }, 3000);
      const rawTitle = String(c?.annotations?.title || c?.conversation?.annotations?.title || '').trim();
      if (CT_TAG_RE.test(rawTitle)) {
        proj = { id: convId, title: stripCtTag(rawTitle), manualThreads: [] };
      }
    } catch {}
  }
  if (!proj || !proj.id) return { isControlTower: false };

  const cutoffMs = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const ctUsagePromise = readConvTokenUsage(proj.id, cutoffMs);

  const threadMap = new Map();
  try {
    const r = await callLocalLs('product.v1.ConversationService', 'ListConversations', {
      parentConversationId: proj.id,
      pageSize: 50,
      includeArchived: true,
    }, 3000);
    for (const c of (r?.conversations || [])) {
      if (!c || !c.id) continue;
      threadMap.set(c.id, {
        id: c.id,
        title: c.annotations?.title || c.state?.summary || '스레드',
        runState: c.state?.runState || 'RUN_STATE_IDLE',
      });
    }
  } catch {}

  for (const sub of extractSubagentIdsFromTranscript(proj.id)) {
    if (!threadMap.has(sub.id)) {
      threadMap.set(sub.id, { id: sub.id, title: sub.role || '작업 스레드', runState: 'RUN_STATE_IDLE' });
    } else if (sub.role && threadMap.get(sub.id).title === '스레드') {
      threadMap.get(sub.id).title = sub.role;
    }
  }
  for (const mt of (proj.manualThreads || [])) {
    if (mt && mt.id && !threadMap.has(mt.id)) {
      threadMap.set(mt.id, { id: mt.id, title: mt.title || '스레드', runState: 'RUN_STATE_IDLE' });
    }
  }

  const [ctUsage, threads] = await Promise.all([
    ctUsagePromise,
    Promise.all([...threadMap.values()].map(async t => ({
      ...t,
      ...(await readConvTokenUsage(t.id, cutoffMs)),
    }))),
  ]);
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

  return {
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
  };
});

// 앱 시작 유휴 시점(4초 후)에 기존 컨트롤 타워와 스레드 토큰 캐시를 백그라운드 워밍업
async function warmupTokenUsageCache() {
  try {
    const store = loadStore();
    const cutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const ids = new Set();
    for (const proj of Object.values(store.projects || {})) {
      if (!proj || !UUID_RE.test(proj.id)) continue;
      ids.add(proj.id);
      for (const mt of (proj.manualThreads || [])) {
        if (mt && UUID_RE.test(mt.id)) ids.add(mt.id);
      }
      for (const sub of extractSubagentIdsFromTranscript(proj.id)) {
        if (sub && UUID_RE.test(sub.id)) ids.add(sub.id);
      }
    }
    const list = [...ids];
    for (let i = 0; i < list.length; i += 6) {
      await Promise.all(list.slice(i, i + 6).map(id => readConvTokenUsage(id, cutoffMs)));
    }
  } catch {}
}
const warmupTimer = setTimeout(() => { warmupTokenUsageCache().catch(() => {}); }, 4000);
if (warmupTimer && typeof warmupTimer.unref === 'function') warmupTimer.unref();

// PC ntfy 푸시 알림 (작업 완료·확인 필요 시 ntfy.sh로 1회 발송)
let ntfyNotifier = null;
try { ntfyNotifier = require('./ntfy_notifier'); } catch {}

let ntfyMonitor = null;
if (ntfyNotifier && typeof ntfyNotifier.createNtfyMonitor === 'function') {
  ntfyMonitor = ntfyNotifier.createNtfyMonitor({
    callLocalLs,
    loadStore,
    extractSubagentIds: extractSubagentIdsFromTranscript,
  });
  app.whenReady().then(() => {
    try { ntfyNotifier.getNtfyTopic(); } catch {}
    try { ntfyMonitor.start(); } catch {}
  });
}

ipcMain.handle('ag-ko-ct-check-compact-now', async (event) => {
  if (!isValidHubSender(event)) return { ok: false };
  const w = ensureCtCompactWatcher();
  if (!w) return { ok: false };
  try {
    const res = await w.pollOnce();
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('ag-ko-ntfy-get-topic', async (event) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'FORBIDDEN' };
  if (!ntfyNotifier) return { ok: false, error: 'NTFY_UNAVAILABLE' };
  try {
    return {
      ok: true,
      topic: ntfyNotifier.getNtfyTopic(),
      pcName: ntfyNotifier.getPcName(),
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || 'TOPIC_ERROR') };
  }
});

ipcMain.handle('ag-ko-ntfy-set-topic', async (event, payload) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'FORBIDDEN' };
  if (!ntfyNotifier) return { ok: false, error: 'NTFY_UNAVAILABLE' };
  const raw = typeof payload === 'string' ? payload : String(payload?.topic || '');
  return ntfyNotifier.setNtfyTopic(raw);
});

ipcMain.handle('ag-ko-ntfy-test', async (event) => {
  if (!isValidHubSender(event)) return { ok: false, error: 'FORBIDDEN' };
  if (!ntfyMonitor) return { ok: false, error: 'NTFY_UNAVAILABLE' };
  return ntfyMonitor.sendTestNotification();
});
