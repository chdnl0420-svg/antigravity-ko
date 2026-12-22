'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');

const UUID_RE = /^[a-f0-9-]{36}$/i;
// 단독 1줄 /compact 슬래시 명령만 인정 (개행 없는 단일 라인 + [ \t] 공백만 허용)
const MANUAL_COMPACT_RE = /^[ \t]*\/compact(?:[ \t]+[^\r\n]*)?[ \t]*$/i;
const REINJECT_HEADER_RE = /\[컨트롤 타워 기본 지침 재적용\]|\[Control Tower Default Instructions Re-applied\]|\[CT-REINJECT-MARKER:/;
const DEFAULT_REINJECT_COOLDOWN_MS = 60 * 1000;
const READ_CHUNK_BYTES = 256 * 1024;

function extractUserRequestBody(content) {
  const raw = String(content || '');
  const m = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  return (m ? m[1] : raw).trim();
}

function isExplicitIdleStatus(summary) {
  if (!summary || typeof summary !== 'object') return false;
  const status = String(summary.status || summary.runState || '').trim().toUpperCase();
  return status === 'CASCADE_RUN_STATUS_IDLE' || status === 'RUN_STATE_IDLE';
}

function createIncrementalTranscriptScanner() {
  const cacheByPath = new Map();

  function makeEmptyState() {
    return {
      exists: false,
      initialized: false,
      byteOffset: 0,
      ino: 0,
      partialLine: '',
      decoder: new StringDecoder('utf8'),
      lineIndex: 0,
      latestCompactKey: '',
      latestCompactKind: '',
      latestCompactLineIndex: -1,
      latestReinjectLineIndex: -1,
      alreadyReinjectedInTranscript: false,
    };
  }

  function processLine(st, line, idx) {
    if (!line || line[0] !== '{') return;
    const maybeCheckpoint = line.includes('"CHECKPOINT"');
    const maybeUserInput = line.includes('"USER_INPUT"');
    if (!maybeCheckpoint && !maybeUserInput) return;

    let obj = null;
    try { obj = JSON.parse(line); } catch { return; }
    if (!obj || typeof obj !== 'object') return;

    const type = String(obj.type || '').toUpperCase();
    const stepIdx = (obj.step_index !== undefined && obj.step_index !== null) ? String(obj.step_index) : String(idx);
    const createdAt = String(obj.created_at || obj.timestamp || '').trim();

    if (type === 'CHECKPOINT') {
      const status = String(obj.status || '').toUpperCase();
      if (!status || status === 'DONE') {
        st.latestCompactKey = `cp:${stepIdx}:${createdAt}`;
        st.latestCompactKind = 'checkpoint';
        st.latestCompactLineIndex = idx;
      }
      return;
    }

    if (type === 'USER_INPUT') {
      const body = extractUserRequestBody(obj.content);
      if (!body) return;
      if (REINJECT_HEADER_RE.test(body)) {
        st.latestReinjectLineIndex = idx;
        return;
      }
      if (!/[\r\n]/.test(body) && MANUAL_COMPACT_RE.test(body)) {
        st.latestCompactKey = `cmd:${stepIdx}:${createdAt}`;
        st.latestCompactKind = 'manual';
        st.latestCompactLineIndex = idx;
      }
    }
  }

  function toSnapshot(st) {
    return {
      exists: st.exists,
      byteOffset: st.byteOffset,
      latestCompactKey: st.latestCompactKey,
      latestCompactKind: st.latestCompactKind,
      latestCompactLineIndex: st.latestCompactLineIndex,
      alreadyReinjectedInTranscript: st.latestCompactLineIndex >= 0 && st.latestReinjectLineIndex > st.latestCompactLineIndex,
    };
  }

  function scan(transcriptPath) {
    if (!transcriptPath) return null;
    let fstat;
    try {
      fstat = fs.statSync(transcriptPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        cacheByPath.delete(transcriptPath);
        return toSnapshot(makeEmptyState());
      }
      // 일시적 접근 오류는 캐시하지 않고 null 반환 -> 다음 주기에 재시도
      return null;
    }

    const prev = cacheByPath.get(transcriptPath);
    const curIno = Number(fstat.ino || 0);
    const needsReset = !prev
      || !prev.initialized
      || fstat.size < prev.byteOffset
      || (curIno && prev.ino && curIno !== prev.ino);

    if (!needsReset && fstat.size === prev.byteOffset) {
      return toSnapshot(prev);
    }

    const next = needsReset
      ? { ...makeEmptyState(), exists: true, ino: curIno }
      : { ...prev, exists: true, ino: curIno };

    let fd = null;
    try {
      fd = fs.openSync(transcriptPath, 'r');
      let pos = next.byteOffset;
      const targetEnd = fstat.size;
      const buf = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, Math.max(1, targetEnd - pos)));
      let textChunk = next.partialLine;

      const decoder = next.decoder || new StringDecoder('utf8');
      next.decoder = decoder;
      while (pos < targetEnd) {
        const toRead = Math.min(buf.length, targetEnd - pos);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, pos);
        if (bytesRead <= 0) break;
        pos += bytesRead;
        textChunk += decoder.write(buf.subarray(0, bytesRead));

        let nlIdx = textChunk.indexOf('\n');
        while (nlIdx >= 0) {
          const rawLine = textChunk.slice(0, nlIdx).replace(/\r$/, '');
          processLine(next, rawLine, next.lineIndex);
          next.lineIndex++;
          textChunk = textChunk.slice(nlIdx + 1);
          nlIdx = textChunk.indexOf('\n');
        }
      }

      // 파일 끝이 개행 없이 완전한 JSON 한 줄로 끝난 경우도 처리하되, 미완성 조각이면 partialLine에 보존
      if (textChunk.length > 0 && textChunk[0] === '{' && textChunk[textChunk.length - 1] === '}') {
        try {
          JSON.parse(textChunk);
          processLine(next, textChunk, next.lineIndex);
          next.lineIndex++;
          textChunk = '';
        } catch {}
      }

      next.byteOffset = pos;
      next.partialLine = textChunk;
      next.initialized = true;
      next.alreadyReinjectedInTranscript = next.latestCompactLineIndex >= 0 && next.latestReinjectLineIndex > next.latestCompactLineIndex;
      cacheByPath.set(transcriptPath, next);
      return toSnapshot(next);
    } catch {
      // 읽기 실패는 캐시에 저장하지 않음
      return null;
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
    }
  }

  return { scan };
}

function scanTranscriptCompactState(transcriptPath) {
  const scanner = createIncrementalTranscriptScanner();
  const res = scanner.scan(transcriptPath);
  return res || {
    exists: false,
    byteOffset: 0,
    latestCompactKey: '',
    latestCompactKind: '',
    latestCompactLineIndex: -1,
    alreadyReinjectedInTranscript: false,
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
  const cooldownMs = Number.isFinite(opts.cooldownMs) ? Number(opts.cooldownMs) : DEFAULT_REINJECT_COOLDOWN_MS;
  const logger = opts.logger || null;

  const scanner = createIncrementalTranscriptScanner();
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

  function readIncrementalTranscriptState(convId) {
    const tp = path.join(brainRoot, convId, '.system_generated', 'logs', 'transcript.jsonl');
    return scanner.scan(tp);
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
        const scanned = readIncrementalTranscriptState(cid);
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

      let didSendAny = false;
      const fetchSummaries = async () => {
        const traj = await callLocalLs('exa.language_server_pb.LanguageServerService', 'GetAllCascadeTrajectories', {}, 5000);
        return (traj && (traj.trajectorySummaries || traj.summaries)) || {};
      };

      let summaries = {};
      try {
        summaries = await fetchSummaries();
      } catch {
        // LS가 아직 준비되지 않았으면 다음 주기에 재시도
        return { checked, reinjected };
      }

      for (const { proj, compactKey } of pendingTargets) {
        const cid = proj.id;
        if (inFlight.has(cid)) continue;
        const now = Date.now();
        const lastAt = lastReinjectAt.get(cid) || 0;
        if (lastAt && (now - lastAt) < cooldownMs) continue;

        // 앞선 CT 발송(await) 이후에는 대상 CT의 최신 IDLE 상태를 반드시 개별 재조회
        if (didSendAny) {
          try {
            summaries = await fetchSummaries();
          } catch {
            continue;
          }
        }

        const sum = summaries[cid];
        // 명시적으로 확정된 IDLE 상태(CASCADE_RUN_STATUS_IDLE / RUN_STATE_IDLE)에서만 발송
        if (!isExplicitIdleStatus(sum)) continue;

        // 비동기 LS 조회 직후 발송 바로 직전에 transcript를 증분 재확인해 타 경로 중복 발송 원천 차단
        const fresh = readIncrementalTranscriptState(cid);
        if (!fresh || !fresh.exists || !fresh.latestCompactKey) continue;
        if (fresh.alreadyReinjectedInTranscript) {
          persisted.baselines[cid] = fresh.latestCompactKey;
          savePersistedState(persisted);
          continue;
        }
        const effectiveKey = fresh.latestCompactKey;
        if (effectiveKey === 'none' || effectiveKey === persisted.baselines[cid]) {
          continue;
        }

        inFlight.add(cid);
        try {
          const msg = buildCompactReinjectPrompt(proj, effectiveKey, lang, defaultInstructionsFn);
          await callLocalLs('exa.language_server_pb.LanguageServerService', 'SendUserCascadeMessage', {
            cascadeId: cid,
            items: [{ text: msg }],
          }, 10000);
          persisted.baselines[cid] = effectiveKey;
          lastReinjectAt.set(cid, Date.now());
          savePersistedState(persisted);
          didSendAny = true;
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

  return {
    pollOnce,
    syncInstructionFiles: () => syncPerCtInstructionFiles(loadProjects(), instructionsDir, defaultInstructionsFn, getAppLang()),
  };
}

module.exports = {
  isExplicitIdleStatus,
  createIncrementalTranscriptScanner,
  scanTranscriptCompactState,
  buildCompactReinjectPrompt,
  buildPerCtInstructionDoc,
  syncPerCtInstructionFiles,
  createCtCompactWatcher,
};
