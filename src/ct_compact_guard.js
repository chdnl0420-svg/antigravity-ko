'use strict';

const fs = require('node:fs');
const path = require('node:path');

const UUID_RE = /^[a-f0-9-]{36}$/i;
const MANUAL_COMPACT_RE = /(?:^|\n)\s*\/compact(?:\s|$)/i;
const REINJECT_HEADER_RE = /\[컨트롤 타워 기본 지침 재적용\]|\[Control Tower Default Instructions Re-applied\]|\[CT-REINJECT-MARKER:/;
const DEFAULT_REINJECT_COOLDOWN_MS = 60 * 1000;

function extractUserRequestBody(content) {
  const raw = String(content || '');
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  return (m ? m[1] : raw).trim();
}

function scanTranscriptCompactState(transcriptPath) {
  const empty = {
    exists: false,
    latestCompactKey: '',
    latestCompactKind: '',
    latestCompactLineIndex: -1,
    alreadyReinjectedInTranscript: false,
  };
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return empty;
  let raw = '';
  try {
    raw = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return empty;
  }
  const lines = raw.split(/\r?\n/);
  let latestCompactKey = '';
  let latestCompactKind = '';
  let latestCompactLineIndex = -1;
  let latestReinjectLineIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line[0] !== '{') continue;
    // 빠른 사전 필터: 관심 엔트리(CHECKPOINT / USER_INPUT)만 JSON.parse
    const maybeCheckpoint = line.includes('"CHECKPOINT"');
    const maybeUserInput = line.includes('"USER_INPUT"');
    if (!maybeCheckpoint && !maybeUserInput) continue;

    let obj = null;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;

    const type = String(obj.type || '').toUpperCase();
    const stepIdx = (obj.step_index !== undefined && obj.step_index !== null) ? String(obj.step_index) : String(i);
    const createdAt = String(obj.created_at || obj.timestamp || '').trim();

    if (type === 'CHECKPOINT') {
      const status = String(obj.status || '').toUpperCase();
      if (!status || status === 'DONE') {
        latestCompactKey = `cp:${stepIdx}:${createdAt}`;
        latestCompactKind = 'checkpoint';
        latestCompactLineIndex = i;
      }
      continue;
    }

    if (type === 'USER_INPUT') {
      const body = extractUserRequestBody(obj.content);
      if (!body) continue;
      if (REINJECT_HEADER_RE.test(body)) {
        latestReinjectLineIndex = i;
        continue;
      }
      if (MANUAL_COMPACT_RE.test(body)) {
        latestCompactKey = `cmd:${stepIdx}:${createdAt}`;
        latestCompactKind = 'manual';
        latestCompactLineIndex = i;
      }
    }
  }

  return {
    exists: true,
    latestCompactKey,
    latestCompactKind,
    latestCompactLineIndex,
    alreadyReinjectedInTranscript: latestCompactLineIndex >= 0 && latestReinjectLineIndex > latestCompactLineIndex,
  };
}

function buildCompactReinjectPrompt(proj, compactKey, lang, defaultInstructionsFn) {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const title = String(proj?.title || (isEn ? 'Control Tower' : '컨트롤 타워')).trim();
  const baseInst = (proj && typeof proj.instructions === 'string' && proj.instructions.trim())
    ? proj.instructions.trim()
    : (typeof defaultInstructionsFn === 'function' ? defaultInstructionsFn(title, isEn ? 'en' : 'ko') : '');
  const header = isEn
    ? '[Control Tower Default Instructions Re-applied]'
    : '[컨트롤 타워 기본 지침 재적용]';
  const lead = isEn
    ? 'Context was compacted. Re-apply the Control Tower default instructions below with top priority and continue:'
    : '대화가 컴팩트되어 컨트롤 타워 기본 지침을 다시 적용합니다. 아래 지침을 최우선으로 유지하세요:';
  const parts = [header, lead, '', baseInst];
  const ws = String(proj?.workspacePath || '').trim();
  if (ws) {
    parts.push('', isEn ? '[Workspace Folder]' : '[작업 폴더]', ws);
  }
  const ctx = String(proj?.context || '').trim();
  if (ctx) {
    parts.push('', isEn ? '[Shared Context]' : '[공유 컨텍스트]', ctx);
  }
  if (compactKey) {
    parts.push('', `[CT-REINJECT-MARKER:${compactKey}]`);
  }
  return parts.join('\n');
}

function buildPerCtInstructionDoc(proj, lang, defaultInstructionsFn) {
  const isEn = String(lang || '').toLowerCase().startsWith('en');
  const title = String(proj?.title || (isEn ? 'Control Tower' : '컨트롤 타워')).trim();
  const baseInst = (proj && typeof proj.instructions === 'string' && proj.instructions.trim())
    ? proj.instructions.trim()
    : (typeof defaultInstructionsFn === 'function' ? defaultInstructionsFn(title, isEn ? 'en' : 'ko') : '');
  const parts = [`# [CT] ${title}`, '', baseInst];
  const ws = String(proj?.workspacePath || '').trim();
  if (ws) parts.push('', isEn ? '## Workspace Folder' : '## 작업 폴더', ws);
  const ctx = String(proj?.context || '').trim();
  if (ctx) parts.push('', isEn ? '## Shared Context' : '## 공유 컨텍스트', ctx);
  return parts.join('\n') + '\n';
}

function writeFileAtomicIfChanged(filePath, content) {
  try {
    if (fs.existsSync(filePath)) {
      const prev = fs.readFileSync(filePath, 'utf8');
      if (prev === content) return false;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

function syncPerCtInstructionFiles(projectsMap, instructionsDir, defaultInstructionsFn, lang) {
  if (!instructionsDir || !projectsMap || typeof projectsMap !== 'object') return 0;
  let written = 0;
  for (const proj of Object.values(projectsMap)) {
    if (!proj || !UUID_RE.test(String(proj.id || '')) || proj.archived) continue;
    const dst = path.join(instructionsDir, `${proj.id}.md`);
    const doc = buildPerCtInstructionDoc(proj, lang, defaultInstructionsFn);
    if (writeFileAtomicIfChanged(dst, doc)) written++;
  }
  return written;
}

function createCtCompactWatcher(opts = {}) {
  const brainRoot = opts.brainRoot;
  const stateFilePath = opts.stateFilePath;
  const instructionsDir = opts.instructionsDir;
  const loadProjects = opts.loadProjects;
  const callLocalLs = opts.callLocalLs;
  const defaultInstructionsFn = opts.defaultInstructionsFn;
  const getAppLang = typeof opts.getAppLang === 'function' ? opts.getAppLang : () => 'ko';
  const cooldownMs = Number(opts.cooldownMs || DEFAULT_REINJECT_COOLDOWN_MS);
  const logger = opts.logger || null;

  const statCache = new Map(); // convId -> { mtimeMs, size, state }
  const inFlight = new Set();
  const lastReinjectAt = new Map();
  let polling = false;

  function loadPersistedState() {
    try {
      if (stateFilePath && fs.existsSync(stateFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(stateFilePath, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.baselines && typeof parsed.baselines === 'object') {
          return parsed;
        }
      }
    } catch {}
    return { version: 1, baselines: {} };
  }

  function savePersistedState(state) {
    if (!stateFilePath) return;
    writeFileAtomicIfChanged(stateFilePath, JSON.stringify(state, null, 2));
  }

  function readCachedTranscriptState(convId) {
    const tp = path.join(brainRoot, convId, '.system_generated', 'logs', 'transcript.jsonl');
    let st = null;
    try { st = fs.statSync(tp); } catch { return null; }
    const cached = statCache.get(convId);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.state;
    }
    const scanned = scanTranscriptCompactState(tp);
    statCache.set(convId, { mtimeMs: st.mtimeMs, size: st.size, state: scanned });
    return scanned;
  }

  async function pollOnce() {
    if (polling) return { checked: 0, reinjected: 0 };
    polling = true;
    let checked = 0;
    let reinjected = 0;
    try {
      const projects = (typeof loadProjects === 'function' ? loadProjects() : null) || {};
      const lang = getAppLang();
      if (instructionsDir) {
        syncPerCtInstructionFiles(projects, instructionsDir, defaultInstructionsFn, lang);
      }

      const activeList = Object.values(projects).filter(p => p && UUID_RE.test(String(p.id || '')) && !p.archived);
      if (!activeList.length) return { checked: 0, reinjected: 0 };

      const persisted = loadPersistedState();
      let stateDirty = false;
      const pendingTargets = [];

      for (const proj of activeList) {
        const cid = proj.id;
        checked++;
        const scanned = readCachedTranscriptState(cid);
        if (!scanned || !scanned.exists) continue;
        const latestKey = scanned.latestCompactKey || 'none';

        // 최초 관측(콜드스타트): 기존 과거 체크포인트는 베이스라인으로만 기록하고 절대 재주입하지 않음
        if (!Object.prototype.hasOwnProperty.call(persisted.baselines, cid)) {
          persisted.baselines[cid] = latestKey;
          stateDirty = true;
          continue;
        }

        if (latestKey === 'none' || latestKey === persisted.baselines[cid]) {
          continue;
        }

        // 이미 다른 경로(렌더러/모바일)가 재주입 메시지를 보냈다면 베이스라인만 동기화
        if (scanned.alreadyReinjectedInTranscript) {
          persisted.baselines[cid] = latestKey;
          stateDirty = true;
          continue;
        }

        pendingTargets.push({ proj, compactKey: latestKey });
      }

      if (stateDirty) savePersistedState(persisted);
      if (!pendingTargets.length || typeof callLocalLs !== 'function') {
        return { checked, reinjected };
      }

      let summaries = {};
      try {
        const traj = await callLocalLs('exa.language_server_pb.LanguageServerService', 'GetAllCascadeTrajectories', {}, 5000);
        summaries = (traj && (traj.trajectorySummaries || traj.summaries)) || {};
      } catch {
        // LS가 아직 준비되지 않았으면 다음 주기에 재시도
        return { checked, reinjected };
      }

      const now = Date.now();
      for (const { proj, compactKey } of pendingTargets) {
        const cid = proj.id;
        if (inFlight.has(cid)) continue;
        const lastAt = lastReinjectAt.get(cid) || 0;
        if (lastAt && (now - lastAt) < cooldownMs) continue;

        const sum = summaries[cid];
        const status = String(sum?.status || sum?.runState || '').toUpperCase();
        // 작업 실행 중(RUNNING)이면 절대 끼어들지 않고 다음 폴링까지 대기
        if (status.includes('RUNNING')) continue;

        inFlight.add(cid);
        try {
          const msg = buildCompactReinjectPrompt(proj, compactKey, lang, defaultInstructionsFn);
          await callLocalLs('exa.language_server_pb.LanguageServerService', 'SendUserCascadeMessage', {
            cascadeId: cid,
            items: [{ text: msg }],
          }, 10000);
          persisted.baselines[cid] = compactKey;
          lastReinjectAt.set(cid, Date.now());
          savePersistedState(persisted);
          reinjected++;
        } catch (err) {
          if (logger && typeof logger.warn === 'function') {
            logger.warn('[ct-compact-guard] reinject failed:', err?.message || err);
          }
        } finally {
          inFlight.delete(cid);
        }
      }
      return { checked, reinjected };
    } finally {
      polling = false;
    }
  }

  return { pollOnce, syncInstructionFiles: () => syncPerCtInstructionFiles(loadProjects(), instructionsDir, defaultInstructionsFn, getAppLang()) };
}

module.exports = {
  scanTranscriptCompactState,
  buildCompactReinjectPrompt,
  buildPerCtInstructionDoc,
  syncPerCtInstructionFiles,
  createCtCompactWatcher,
};
