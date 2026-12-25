'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { PATCH_FOLDER, PATCH_REPO_URL, PATCH_REPO_BRANCH, PATCH_REPO_ZIP } = require('./update_files');

const CHECK_INTERVAL_MS = 2 * 60 * 1000;
let installedCommit = null;
let latestCommit = null;
let lastCheckedAt = 0;
let checking = false;
let updating = false;
let lastError = null;
let notesCache = { key: '', fetchedAt: 0, data: null };
// 커밋 SHA별 한글 번역 결과 메모리 캐시 (네트워크 중복 호출 방지, 상한 200건)
const translatedCommitCache = new Map();
const MAX_TRANSLATED_CACHE = 200;
const TRANSLATE_TIMEOUT_MS = 4000;
const TRANSLATE_CONCURRENCY = 5;

const COMMIT_CATEGORY_MAP = {
  feat: '기능',
  fix: '수정',
  perf: '개선',
  refactor: '개선',
  style: '개선',
  improve: '개선',
  chore: '정리',
  docs: '정리',
  build: '정리',
  ci: '정리',
  test: '정리',
  revert: '정리',
};

const CONVENTIONAL_RE = /^(feat|fix|perf|refactor|style|improve|chore|docs|build|ci|test|revert)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;

function parseCommitTitle(rawTitle) {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return { category: '', subject: '' };
  const m = CONVENTIONAL_RE.exec(trimmed);
  if (!m) return { category: '', subject: trimmed };
  const typeKey = m[1].toLowerCase();
  return {
    category: COMMIT_CATEGORY_MAP[typeKey] || '',
    subject: m[4].trim(),
  };
}

// 한글이 이미 포함된 텍스트는 원문을 유지하고, 영문 위주 텍스트만 번역 대상으로 판정
function needsKoTranslation(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (/[가-힣]/.test(s)) return false;
  return /[A-Za-z]{2,}/.test(s);
}

// Google 번역 비공식 GTX 엔드포인트로 영문 -> 한글 번역 (4초 타임아웃, 실패 시 영문 원문 폴백)
async function translateEnToKo(text, fetchImpl = fetch) {
  const raw = String(text || '').trim();
  if (!raw) return { text: raw, translated: false };
  const clipped = raw.length > 500 ? raw.slice(0, 500) : raw;
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=${encodeURIComponent(clipped)}`;
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'antigravity-ko' },
      signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
    });
    if (!res || !res.ok) return { text: raw, translated: false };
    const json = await res.json();
    if (!Array.isArray(json?.[0])) return { text: raw, translated: false };
    const joined = json[0]
      .map(seg => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    if (!joined) return { text: raw, translated: false };
    return { text: joined, translated: true };
  } catch {
    return { text: raw, translated: false };
  }
}

function setTranslatedCache(sha, entry) {
  if (!sha) return;
  if (translatedCommitCache.has(sha)) translatedCommitCache.delete(sha);
  translatedCommitCache.set(sha, entry);
  while (translatedCommitCache.size > MAX_TRANSLATED_CACHE) {
    const oldestKey = translatedCommitCache.keys().next().value;
    if (oldestKey === undefined) break;
    translatedCommitCache.delete(oldestKey);
  }
}

async function localizeSingleCommit(item, fetchImpl) {
  const sha = String(item?.sha || '').trim();
  if (sha && translatedCommitCache.has(sha)) {
    const cached = translatedCommitCache.get(sha);
    return { ...item, ...cached };
  }
  const { category, subject } = parseCommitTitle(item?.title || '');
  let finalSubject = subject;
  let allSucceeded = true;

  if (needsKoTranslation(subject)) {
    const res = await translateEnToKo(subject, fetchImpl);
    finalSubject = res.text;
    if (!res.translated) allSucceeded = false;
  }

  let finalBody = String(item?.body || '').trim();
  if (finalBody && needsKoTranslation(finalBody)) {
    const res = await translateEnToKo(finalBody, fetchImpl);
    finalBody = res.text;
    if (!res.translated) allSucceeded = false;
  }

  const finalTitle = category
    ? `[${category}] ${finalSubject || subject}`
    : (finalSubject || String(item?.title || '').trim());

  const localized = {
    category,
    title: finalTitle,
    body: finalBody,
  };
  // 네트워크 장애 폴백 결과는 캐시에 고정하지 않아 복구 후 재번역 가능하게 유지
  if (sha && allSucceeded) setTranslatedCache(sha, localized);
  return { ...item, ...localized };
}

async function localizeCommitItems(items, fetchImpl = fetch) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(TRANSLATE_CONCURRENCY, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await localizeSingleCommit(items[idx], fetchImpl);
    }
  });
  await Promise.all(workers);
  return results;
}

function parseGithubRepo() {
  const m = /github\.com\/([^/]+)\/([^/.]+)/i.exec(PATCH_REPO_URL);
  return m ? { owner: m[1], repo: m[2] } : null;
}

function formatCommitItems(rawCommits) {
  if (!Array.isArray(rawCommits)) return [];
  const items = [];
  for (const c of rawCommits) {
    const sha = typeof c?.sha === 'string' ? c.sha.slice(0, 7) : '';
    const msg = String(c?.commit?.message || '').trim();
    if (!msg) continue;
    const lines = msg.split(/\r?\n/);
    const title = lines[0].trim();
    const body = lines.slice(1).join('\n').trim();
    const date = String(c?.commit?.author?.date || c?.commit?.committer?.date || '').trim();
    items.push({ sha, title, body, date });
  }
  return items;
}

async function fetchPatchNotes() {
  const current = readInstalledCommit();
  const latest = latestCommit || '';
  const cacheKey = `${current}->${latest}`;
  if (notesCache.key === cacheKey && notesCache.data && Date.now() - notesCache.fetchedAt < 2 * 60 * 1000) {
    return notesCache.data;
  }
  const gh = parseGithubRepo();
  if (!gh) {
    return { ok: false, currentCommit: current, latestCommit: latest, aheadBy: 0, commits: [], error: '저장소 정보를 확인할 수 없습니다.' };
  }
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'antigravity-ko' };
  try {
    if (current) {
      const targetRef = latest || PATCH_REPO_BRANCH;
      const cmpUrl = `https://api.github.com/repos/${gh.owner}/${gh.repo}/compare/${encodeURIComponent(current)}...${encodeURIComponent(targetRef)}`;
      const res = await fetch(cmpUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const json = await res.json();
        const rawCommits = formatCommitItems(json?.commits).reverse().slice(0, 50);
        const commits = await localizeCommitItems(rawCommits);
        const aheadBy = Number(json?.ahead_by || commits.length);
        const data = {
          ok: true,
          source: 'compare',
          upToDate: aheadBy === 0 && commits.length === 0,
          currentCommit: current,
          latestCommit: latest || String(json?.commits?.[json.commits.length - 1]?.sha || ''),
          aheadBy,
          commits,
          error: null,
        };
        notesCache = { key: cacheKey, fetchedAt: Date.now(), data };
        return data;
      }
    }
    const listUrl = `https://api.github.com/repos/${gh.owner}/${gh.repo}/commits?sha=${encodeURIComponent(PATCH_REPO_BRANCH)}&per_page=15`;
    const res = await fetch(listUrl, { headers, signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const json = await res.json();
      const rawCommits = formatCommitItems(json);
      const commits = await localizeCommitItems(rawCommits);
      const data = {
        ok: true,
        source: 'recent',
        currentCommit: current,
        latestCommit: latest || (commits[0]?.sha || ''),
        aheadBy: commits.length,
        commits,
        error: null,
      };
      notesCache = { key: cacheKey, fetchedAt: Date.now(), data };
      return data;
    }
    return { ok: false, currentCommit: current, latestCommit: latest, aheadBy: 0, commits: [], error: `패치노트 조회 실패 (HTTP ${res.status})` };
  } catch (err) {
    return { ok: false, currentCommit: current, latestCommit: latest, aheadBy: 0, commits: [], error: err?.message || '네트워크 오류로 패치노트를 불러오지 못했습니다.' };
  }
}

function readInstalledCommit() {
  if (installedCommit !== null) return installedCommit;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_patch_meta.json'), 'utf8'));
    installedCommit = typeof meta?.commit === 'string' && /^[a-f0-9]{7,40}$/i.test(meta.commit) ? meta.commit.toLowerCase() : '';
  } catch {
    installedCommit = '';
  }
  return installedCommit;
}

function isValidHubSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !BrowserWindow.fromWebContents(event.sender)) return false;
  try {
    const u = new URL(frame.url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

function fetchLatestCommitViaGit() {
  return new Promise(resolve => {
    const child = spawn('git.exe', ['ls-remote', PATCH_REPO_URL, `refs/heads/${PATCH_REPO_BRANCH}`], {
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(null); }, 15000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { if (out.length < 4096) out += chunk; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return resolve(null);
      const m = /^([a-f0-9]{40})\s+/i.exec(out.trim());
      resolve(m ? m[1].toLowerCase() : null);
    });
  });
}

async function fetchLatestCommitViaApi() {
  const m = /github\.com\/([^/]+)\/([^/.]+)/i.exec(PATCH_REPO_URL);
  if (!m) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}/commits/${PATCH_REPO_BRANCH}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'antigravity-ko' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.sha === 'string' && /^[a-f0-9]{40}$/i.test(data.sha) ? data.sha.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function checkForPatchUpdate() {
  if (checking || updating) return;
  checking = true;
  lastCheckedAt = Date.now();
  try {
    const current = readInstalledCommit();
    if (!current) return;
    const remote = (await fetchLatestCommitViaGit()) || (await fetchLatestCommitViaApi());
    if (remote) {
      latestCommit = remote;
      lastError = null;
    }
  } catch (e) {
    lastError = e?.message || String(e);
  } finally {
    checking = false;
  }
}

function getStatus() {
  const current = readInstalledCommit();
  const available = Boolean(current && latestCommit && current !== latestCommit);
  return { available, currentCommit: current, latestCommit: latestCommit || '', updating, error: lastError };
}

function resolveBundledScript(appDir, fileName) {
  const candidates = [
    path.join(__dirname, fileName),
    path.join(appDir, PATCH_FOLDER, 'src', fileName),
  ];
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand)) return cand;
    } catch {}
  }
  throw new Error(`패치 업데이트 워커 파일(${fileName})을 찾지 못했어요. install.cmd로 패치를 다시 적용해 주세요.`);
}

function prepareSelfUpdateJob({ appDir, userDataDir, ownerPid, targetCommit }) {
  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ko-selfupdate-'));
  const srcDir = path.join(jobDir, 'src');
  fs.mkdirSync(srcDir, { recursive: true });

  const workerSrc = resolveBundledScript(appDir, 'self_update_worker.ps1');
  const launcherSrc = resolveBundledScript(appDir, 'update_patch_launcher.vbs');
  const workerScript = path.join(srcDir, 'self_update_worker.ps1');
  const launcherScript = path.join(srcDir, 'update_patch_launcher.vbs');
  fs.writeFileSync(workerScript, fs.readFileSync(workerSrc));
  fs.writeFileSync(launcherScript, fs.readFileSync(launcherSrc));

  const logsDir = path.join(userDataDir, 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const logFile = path.join(logsDir, 'ko-self-update.log');
  const readyFile = path.join(jobDir, 'ready');
  const goFile = path.join(jobDir, 'go');

  fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify({
    appDir,
    ownerPid,
    logFile,
    readyFile,
    goFile,
    repoUrl: PATCH_REPO_URL,
    repoBranch: PATCH_REPO_BRANCH,
    repoZip: PATCH_REPO_ZIP,
    targetCommit: targetCommit || '',
  }), 'utf8');

  return { jobDir, workerScript, launcherScript, logFile, readyFile, goFile };
}

async function startSelfUpdate() {
  if (updating) return { ok: false, error: '이미 업데이트를 진행 중이에요.' };
  updating = true;
  const appDir = path.dirname(process.execPath);
  let jobDir;
  let worker = null;
  let handshakeDone = false;
  try {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    const powershell = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const launcher = path.join(sysRoot, 'System32', 'wscript.exe');
    fs.accessSync(powershell);
    fs.accessSync(launcher);

    const prepared = prepareSelfUpdateJob({
      appDir,
      userDataDir: app.getPath('userData'),
      ownerPid: process.pid,
      targetCommit: latestCommit || '',
    });
    jobDir = prepared.jobDir;

    // 2단계 핸드셰이크(ready -> go) + cwd: os.tmpdir()로 jobDir 잠금과 타임아웃 고아 워커를 모두 차단한다.
    worker = spawn(launcher, [
      '//B', '//Nologo', prepared.launcherScript,
      powershell, prepared.workerScript,
    ], { cwd: os.tmpdir(), detached: true, windowsHide: true, stdio: 'ignore' });

    let stopped = false;
    let spawnErr = null;
    worker.once('error', err => { spawnErr = err; stopped = true; });
    worker.once('exit', () => { stopped = true; });

    for (let attempt = 0; attempt < 120 && !stopped && !fs.existsSync(prepared.readyFile); attempt++) {
      await delay(100);
    }
    if (spawnErr) throw spawnErr;
    if (stopped || !fs.existsSync(prepared.readyFile)) {
      throw new Error('패치 업데이트 워커가 응답하지 않았어요. 다시 시도하거나 install.cmd를 실행해 주세요.');
    }

    // ready가 확인된 경우에만 go 신호를 기록해 워커가 업데이트를 시작하게 한다.
    fs.writeFileSync(prepared.goFile, '1', 'utf8');
    handshakeDone = true;

    worker.unref();
    setTimeout(() => app.quit(), 200);
    return { ok: true };
  } catch (error) {
    updating = false;
    if (worker && !handshakeDone) {
      try { worker.kill(); } catch {}
    }
    if (jobDir && !handshakeDone) {
      try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch {}
    }
    const msg = error?.message || '패치 업데이트를 시작하지 못했어요.';
    dialog.showErrorBox('패치 업데이트', msg);
    return { ok: false, error: msg };
  }
}

ipcMain.handle('ag-ko-patch-update-status', async (event, forceCheck) => {
  if (!isValidHubSender(event)) return { available: false };
  if (forceCheck || Date.now() - lastCheckedAt > 60 * 1000) await checkForPatchUpdate();
  return getStatus();
});

ipcMain.handle('ag-ko-patch-update-notes', async (event) => {
  if (!isValidHubSender(event)) return { ok: false, commits: [] };
  if (!latestCommit) await checkForPatchUpdate();
  return fetchPatchNotes();
});

ipcMain.handle('ag-ko-patch-update-install', async (event) => {
  if (!isValidHubSender(event)) return { ok: false };
  return startSelfUpdate();
});

setTimeout(() => { checkForPatchUpdate().catch(() => {}); }, 3000).unref();
setInterval(() => { checkForPatchUpdate().catch(() => {}); }, CHECK_INTERVAL_MS).unref();

module.exports = {
  parseCommitTitle,
  needsKoTranslation,
  translateEnToKo,
  localizeCommitItems,
  formatCommitItems,
  prepareSelfUpdateJob,
};
