'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { PATCH_FOLDER, PATCH_REPO_URL, PATCH_REPO_BRANCH, PATCH_REPO_ZIP, PATCH_INSTALLER_URL } = require('./update_files');

const CHECK_INTERVAL_MS = 2 * 60 * 1000;
let installedCommit = null;
let latestCommit = null;
let lastCheckedAt = 0;
let checking = false;
let updating = false;
let lastError = null;
let notesCache = { key: '', fetchedAt: 0, data: null };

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
        const commits = formatCommitItems(json?.commits).reverse().slice(0, 50);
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
      const commits = formatCommitItems(json);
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
    return u.protocol === 'https:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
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

const MIN_INSTALLER_BYTES = 50 * 1024;

async function downloadInstallerExe(url, destPath) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'antigravity-ko' },
    signal: AbortSignal.timeout(30000),
  });
  if (res.status !== 200) {
    throw new Error(`설치 프로그램 다운로드 실패 (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < MIN_INSTALLER_BYTES) {
    throw new Error(`설치 파일 크기가 비정상입니다 (${buf.length} bytes).`);
  }
  // Windows PE 실행 파일 매직 바이트('MZ') 검증
  if (buf[0] !== 0x4d || buf[1] !== 0x5a) {
    throw new Error('올바른 Windows 실행 파일(PE)이 아닙니다.');
  }
  fs.writeFileSync(destPath, buf);
}

async function startSelfUpdate() {
  if (updating) return { ok: false, error: '이미 업데이트를 진행 중이에요.' };
  updating = true;
  const appDir = path.dirname(process.execPath);
  let jobDir;
  try {
    jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ko-selfupdate-'));
    const installerExePath = path.join(jobDir, 'Antigravity-ko-Installer.exe');
    await downloadInstallerExe(PATCH_INSTALLER_URL, installerExePath);

    const worker = spawn(installerExePath, [
      '--app-dir', appDir,
      '--wait-pid', String(process.pid),
    ], { cwd: jobDir, detached: true, windowsHide: false, stdio: 'ignore' });

    let spawnErr = null;
    worker.once('error', err => { spawnErr = err; });
    await delay(100);
    if (spawnErr) throw spawnErr;

    worker.unref();
    setTimeout(() => app.quit(), 200);
    return { ok: true };
  } catch (error) {
    updating = false;
    if (jobDir) {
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

setTimeout(() => { checkForPatchUpdate().catch(() => {}); }, 3000);
setInterval(() => { checkForPatchUpdate().catch(() => {}); }, CHECK_INTERVAL_MS);
