'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');

const POLL_INTERVAL_MS = 15 * 1000;
const MIN_DONE_NOTIFY_DURATION_MS = 2 * 60 * 1000;
const DEDUP_COOLDOWN_MS = 25 * 1000;
const NTFY_TIMEOUT_MS = 5000;
const NTFY_HOST = 'ntfy.sh';
const TOPIC_VALID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const TOPIC_SET_RE = /^[a-zA-Z0-9_-]{4,128}$/;
const CT_TAG_RE = /^\[CT(?:-(?:보관|ARCHIVED))?\]\s*/i;

const QUESTION_OR_CHOICE_RE = /\?|선택해\s*주세요|확인해\s*주세요|승인해\s*주세요|어느\s*쪽|진행할까요|하시겠습니까|알려\s*주세요/;
const FINAL_RESULT_RE = /배포\s*완료|수정\s*완료|구현\s*완료|작업\s*완료|릴리스\s*완료|완료했습니다|완료되었습니다|실패했습니다|오류가\s*발생|에러가\s*발생|중단되었습니다|차단되었습니다/;
const INTERIM_PROGRESS_RE = /1분\s*(?:진행\s*)?점검|감시\s*중|모니터링\s*중|중간\s*보고|도착(?:하면|하는\s*대로)[^\n]{0,30}(?:알려|안내|보고)|완료(?:되면|되는\s*대로)[^\n]{0,30}(?:알려|안내|보고)|마무리되는\s*대로|바로\s*(?:안내해|보고)\s*드리겠습니다|진행\s*중입니다|작업을\s*맡겼습니다|스레드에[^\n]{0,20}(?:위임|맡겼)|진행하고\s*있습니다|기다리고\s*있습니다/;

function getDefaultTopicFilePath() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'ntfy_topic.txt');
}

function getDefaultPcNameFilePath() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'ntfy_pc_name.txt');
}

function writeFileAtomic(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    fs.writeFileSync(filePath, text, { encoding: 'utf8', mode: 0o600 });
  }
}

function getNtfyTopic(topicFilePath = getDefaultTopicFilePath()) {
  try {
    if (fs.existsSync(topicFilePath)) {
      const existing = fs.readFileSync(topicFilePath, 'utf8').trim();
      if (TOPIC_VALID_RE.test(existing) || TOPIC_SET_RE.test(existing)) {
        return existing;
      }
    }
  } catch {}
  const generated = `ag-push-${crypto.randomBytes(12).toString('hex')}`;
  try {
    writeFileAtomic(topicFilePath, generated + '\n');
  } catch {}
  return generated;
}

function setNtfyTopic(topic, topicFilePath = getDefaultTopicFilePath()) {
  const clean = String(topic || '').trim();
  if (!TOPIC_SET_RE.test(clean)) {
    return { ok: false, error: '토픽은 영문/숫자/-/_ 조합 4~128자여야 합니다.' };
  }
  try {
    writeFileAtomic(topicFilePath, clean + '\n');
    return { ok: true, topic: clean };
  } catch (err) {
    return { ok: false, error: String(err?.message || err || 'SAVE_FAILED') };
  }
}

function getPcName(pcNameFilePath = getDefaultPcNameFilePath()) {
  try {
    if (fs.existsSync(pcNameFilePath)) {
      const alias = fs.readFileSync(pcNameFilePath, 'utf8').trim();
      if (alias) return alias.slice(0, 40);
    }
  } catch {}
  try {
    const h = String(os.hostname() || '').trim();
    if (h) return h.slice(0, 40);
  } catch {}
  return 'PC';
}

function normalizeConversationTitle(rawTitle) {
  const cleaned = String(rawTitle || '').replace(CT_TAG_RE, '').replace(/\s+/g, ' ').trim();
  return cleaned || '대화';
}

function isInterimProgressMessage(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (QUESTION_OR_CHOICE_RE.test(s)) return false;
  if (FINAL_RESULT_RE.test(s)) return false;
  return INTERIM_PROGRESS_RE.test(s);
}

function cleanSummaryLine(raw, maxLen) {
  const s = String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + '…' : s;
}

function extractSummariesFromSteps(steps) {
  let taskSummary = '';
  let resultSummary = '';
  if (!Array.isArray(steps)) return { taskSummary, resultSummary };
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    if (!resultSummary) {
      const resp =
        st.plannerResponse?.modifiedResponse ||
        st.plannerResponse?.response ||
        st.assistantMessage?.text ||
        st.notifyUser?.message ||
        '';
      const cleaned = cleanSummaryLine(resp, 120);
      if (cleaned) resultSummary = cleaned;
    }
    if (!taskSummary) {
      let userText = '';
      if (Array.isArray(st.userInput?.items)) {
        userText = st.userInput.items
          .map(it => (it && typeof it.text === 'string' ? it.text : ''))
          .filter(Boolean)
          .join(' ');
      } else if (typeof st.userInput?.userResponse === 'string') {
        userText = st.userInput.userResponse;
      } else if (typeof st.userMessage?.text === 'string') {
        userText = st.userMessage.text;
      }
      const cleaned = cleanSummaryLine(userText, 70);
      if (cleaned) taskSummary = cleaned;
    }
    if (taskSummary && resultSummary) break;
  }
  return { taskSummary, resultSummary };
}

function buildNtfyPayload({ topic, pcName, convTitle, convId, kind, taskSummary, resultSummary }) {
  const safePc = String(pcName || '').trim();
  const safeTitle = normalizeConversationTitle(convTitle);
  const statusLabel = kind === 'waiting' ? '확인 필요' : '작업 완료';
  const header = safePc ? `[${safePc} · ${safeTitle}]` : `[${safeTitle}]`;
  const title = `${header} ${statusLabel}`;

  const taskLine = cleanSummaryLine(taskSummary, 70);
  const resLine = cleanSummaryLine(resultSummary, 120);
  let message = '';
  if (kind === 'waiting') {
    if (taskLine && resLine) message = `작업: ${taskLine}\n질문: ${resLine}`;
    else if (resLine) message = `질문: ${resLine}`;
    else if (taskLine) message = `작업: ${taskLine}\n확인이 필요합니다.`;
    else message = '입력을 기다리고 있습니다.';
  } else {
    if (taskLine && resLine) message = `작업: ${taskLine}\n결과: ${resLine}`;
    else if (resLine) message = `결과: ${resLine}`;
    else if (taskLine) message = `작업: ${taskLine}\n작업이 완료되었습니다.`;
    else message = '작업이 완료되었습니다.';
  }

  const click = `antigravity://open?convId=${encodeURIComponent(String(convId || ''))}&pc=${encodeURIComponent(safePc)}`;
  return {
    topic: String(topic || '').trim(),
    title,
    message,
    priority: 4,
    click,
  };
}

function sendNtfyPush(payload, { timeoutMs = NTFY_TIMEOUT_MS, httpsModule = https } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      if (!payload || !payload.topic) {
        return done({ ok: false, error: 'MISSING_TOPIC' });
      }
      const body = JSON.stringify(payload);
      const req = httpsModule.request({
        hostname: NTFY_HOST,
        port: 443,
        path: '/',
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body, 'utf8'),
        },
      }, (res) => {
        res.resume();
        res.on('end', () => {
          const code = Number(res.statusCode || 0);
          done({ ok: code >= 200 && code < 300, statusCode: code });
        });
        res.on('error', (err) => {
          done({ ok: false, error: String(err?.code || err?.message || 'RESPONSE_ERROR') });
        });
      });
      req.on('timeout', () => {
        try { req.destroy(); } catch {}
        done({ ok: false, error: 'TIMEOUT' });
      });
      req.on('error', (err) => {
        done({ ok: false, error: String(err?.code || err?.message || 'NETWORK_ERROR') });
      });
      req.write(body, 'utf8');
      req.end();
    } catch (err) {
      done({ ok: false, error: String(err?.message || 'SEND_FAILED') });
    }
  });
}

function classifyRunState(summaryObj) {
  if (!summaryObj || typeof summaryObj !== 'object') return 'idle';
  const st = String(summaryObj.status || summaryObj.runState || '');
  const isWait = Boolean(
    summaryObj.needsAttention ||
    summaryObj.needs_attention ||
    summaryObj.waitingForInput ||
    summaryObj.waiting_for_input ||
    summaryObj.needsConfirmation ||
    /WAITING|PENDING_APPROVAL/i.test(st)
  );
  if (isWait) return 'waiting';
  if (/RUNNING|BUSY/i.test(st)) return 'running';
  return 'idle';
}

function createNtfyMonitor(deps = {}) {
  const callLocalLs = deps.callLocalLs;
  const loadStore = typeof deps.loadStore === 'function' ? deps.loadStore : () => ({ projects: {} });
  const extractSubagentIds = typeof deps.extractSubagentIds === 'function' ? deps.extractSubagentIds : () => [];
  const getTopic = typeof deps.getTopic === 'function' ? deps.getTopic : () => getNtfyTopic();
  const getPcNameFn = typeof deps.getPcName === 'function' ? deps.getPcName : () => getPcName();
  const sendPush = typeof deps.sendPush === 'function' ? deps.sendPush : (p) => sendNtfyPush(p);
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const pollIntervalMs = Number(deps.pollIntervalMs || POLL_INTERVAL_MS);

  let baselineReady = false;
  let inFlight = false;
  let initTimer = null;
  let timer = null;
  const prevStates = new Map();       // convId -> 'running' | 'waiting' | 'idle'
  const runningStartedAt = new Map(); // convId -> ms
  const lastSentAt = new Map();       // `${convId}:${kind}` -> ms

  function shouldSendWithDedup(convId, kind) {
    const t = now();
    const key = `${convId}:${kind}`;
    const prev = lastSentAt.get(key) || 0;
    if (prev > 0 && (t - prev) < DEDUP_COOLDOWN_MS) return false;
    lastSentAt.set(key, t);
    if (lastSentAt.size > 500) {
      for (const [k, ts] of lastSentAt) {
        if ((t - ts) > DEDUP_COOLDOWN_MS * 4) lastSentAt.delete(k);
      }
    }
    return true;
  }

  async function fetchStepSummarySafe(convId, stepCount) {
    if (typeof callLocalLs !== 'function') return { taskSummary: '', resultSummary: '' };
    try {
      const offset = Math.max(0, Number(stepCount || 0) - 12);
      const res = await callLocalLs(
        'exa.language_server_pb.LanguageServerService',
        'GetCascadeTrajectorySteps',
        { cascadeId: convId, stepOffset: offset, stepLimit: 12 },
        3000
      );
      return extractSummariesFromSteps(res?.steps || []);
    } catch {
      return { taskSummary: '', resultSummary: '' };
    }
  }

  async function pollOnce() {
    if (inFlight || typeof callLocalLs !== 'function') return;
    inFlight = true;
    try {
      const traj = await callLocalLs('exa.language_server_pb.LanguageServerService', 'GetAllCascadeTrajectories', {}, 2500);
      const summaries = traj?.trajectorySummaries || traj?.summaries || {};
      const store = loadStore() || { projects: {} };

      const convMap = new Map();
      const childrenByParent = new Map();
      const allChildIds = new Set();

      const addChildLink = (parentId, childId) => {
        if (!parentId || !childId || parentId === childId) return;
        allChildIds.add(childId);
        let set = childrenByParent.get(parentId);
        if (!set) {
          set = new Set();
          childrenByParent.set(parentId, set);
        }
        set.add(childId);
      };

      for (const [cid, s] of Object.entries(summaries)) {
        if (!cid || !s || typeof s !== 'object') continue;
        const state = classifyRunState(s);
        const parentId = String(s.parentConversationId || s.parent_conversation_id || '').trim();
        if (parentId) addChildLink(parentId, cid);
        const storeProj = store.projects?.[cid];
        const title = storeProj?.title || s.summary || s.title || '대화';
        convMap.set(cid, {
          state,
          title,
          stepCount: Number(s.stepCount || s.step_count || 0),
          parentId,
        });
      }

      for (const proj of Object.values(store.projects || {})) {
        if (!proj || !proj.id) continue;
        for (const mt of (proj.manualThreads || [])) {
          if (mt && mt.id) addChildLink(proj.id, mt.id);
        }
        try {
          for (const sub of (extractSubagentIds(proj.id) || [])) {
            if (sub && sub.id) addChildLink(proj.id, sub.id);
          }
        } catch {}
      }

      const tNow = now();
      const pendingAlerts = [];

      for (const [cid, cur] of convMap.entries()) {
        if (allChildIds.has(cid) || cur.parentId) continue;
        const prev = prevStates.get(cid);
        prevStates.set(cid, cur.state);

        if (cur.state === 'running') {
          if (!runningStartedAt.has(cid)) runningStartedAt.set(cid, tNow);
          continue;
        }

        const startedAt = runningStartedAt.get(cid) || 0;
        runningStartedAt.delete(cid);

        if (!baselineReady) continue;

        let kind = '';
        if (cur.state === 'waiting' && prev !== 'waiting') {
          kind = 'waiting';
        } else if (cur.state === 'idle' && prev === 'running') {
          kind = 'done';
        }
        if (!kind) continue;

        if (kind === 'done') {
          if (startedAt <= 0 || (tNow - startedAt) < MIN_DONE_NOTIFY_DURATION_MS) continue;
          const childSet = childrenByParent.get(cid);
          if (childSet && childSet.size > 0) {
            let anyChildRunning = false;
            for (const childId of childSet) {
              const childInfo = convMap.get(childId);
              if (childInfo && childInfo.state === 'running') {
                anyChildRunning = true;
                break;
              }
            }
            if (anyChildRunning) continue;
          }
        }

        pendingAlerts.push({ cid, cur, kind });
      }

      baselineReady = true;

      for (const item of pendingAlerts) {
        const { taskSummary, resultSummary } = await fetchStepSummarySafe(item.cid, item.cur.stepCount);
        if (item.kind === 'done' && isInterimProgressMessage(resultSummary)) continue;
        if (!shouldSendWithDedup(item.cid, item.kind)) continue;
        const topic = getTopic();
        const pcName = getPcNameFn();
        const payload = buildNtfyPayload({
          topic,
          pcName,
          convTitle: item.cur.title,
          convId: item.cid,
          kind: item.kind,
          taskSummary,
          resultSummary,
        });
        await sendPush(payload);
      }
    } catch {
      // LS not ready or transient failure — safely ignore
    } finally {
      inFlight = false;
    }
  }

  async function sendTestNotification() {
    const topic = getTopic();
    const pcName = getPcNameFn();
    const payload = buildNtfyPayload({
      topic,
      pcName,
      convTitle: '알림 연결 테스트',
      convId: '',
      kind: 'done',
      taskSummary: 'PC 푸시 알림 테스트',
      resultSummary: '정상적으로 연결되었습니다.',
    });
    const res = await sendPush(payload);
    return { ...res, topic, pcName };
  }

  function start() {
    if (timer || initTimer) return;
    initTimer = setTimeout(() => {
      initTimer = null;
      void pollOnce();
    }, 3000);
    if (initTimer && typeof initTimer.unref === 'function') initTimer.unref();
    timer = setInterval(() => { void pollOnce(); }, pollIntervalMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (initTimer) {
      clearTimeout(initTimer);
      initTimer = null;
    }
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    pollOnce,
    sendTestNotification,
    start,
    stop,
  };
}

module.exports = {
  POLL_INTERVAL_MS,
  MIN_DONE_NOTIFY_DURATION_MS,
  DEDUP_COOLDOWN_MS,
  NTFY_TIMEOUT_MS,
  getDefaultTopicFilePath,
  getDefaultPcNameFilePath,
  getNtfyTopic,
  setNtfyTopic,
  getPcName,
  normalizeConversationTitle,
  isInterimProgressMessage,
  extractSummariesFromSteps,
  buildNtfyPayload,
  sendNtfyPush,
  classifyRunState,
  createNtfyMonitor,
};
