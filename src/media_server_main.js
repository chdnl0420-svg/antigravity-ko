'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { app } = require('electron');

const DEFAULT_TUNNEL_REPO = 'chdnl0420-svg/AntigravityApp';
const TUNNEL_TAG = 'media-tunnel';
const MEDIA_PORT = 47821;

function getStatePath() {
  try { return path.join(app.getPath('userData'), 'ko-media-tunnel.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-media-tunnel.json'); }
}

function findMediaServerDir() {
  if (process.env.AG_MEDIA_SERVER_DIR) {
    try {
      fs.mkdirSync(process.env.AG_MEDIA_SERVER_DIR, { recursive: true });
      return process.env.AG_MEDIA_SERVER_DIR;
    } catch {}
  }
  try {
    const runtimeDir = path.join(app.getPath('userData'), 'ko-media-server');
    fs.mkdirSync(runtimeDir, { recursive: true });
    return runtimeDir;
  } catch {}
  const homeDir = path.join(os.homedir(), 'AntiGravityApp', 'media-server');
  try {
    fs.mkdirSync(homeDir, { recursive: true });
    return homeDir;
  } catch {
    return null;
  }
}

function syncBundledServerJs(mediaDir) {
  try {
    const bundledPath = path.join(__dirname, 'media_server_worker.js');
    if (!fs.existsSync(bundledPath)) return false;
    const targetPath = path.join(mediaDir, 'server.js');
    // 개발 저장소(.git 인접)의 server.js는 번들로 덮어쓰지 않음
    if (fs.existsSync(path.join(path.dirname(mediaDir), '.git'))) return false;
    const bundledSrc = fs.readFileSync(bundledPath, 'utf8');
    if (fs.existsSync(targetPath)) {
      const existingSrc = fs.readFileSync(targetPath, 'utf8');
      if (existingSrc === bundledSrc) return false;
      const bundledMtime = fs.statSync(bundledPath).mtimeMs || 0;
      const existingMtime = fs.statSync(targetPath).mtimeMs || 0;
      // 디스크의 server.js가 번들보다 더 최신이면 구버전 역덮어쓰기 차단
      if (existingMtime > bundledMtime) return false;
    }
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(targetPath, bundledSrc, 'utf8');
    return true;
  } catch {
    return false;
  }
}

function killProcessListeningOnPort(port) {
  return new Promise(resolve => {
    if (process.platform === 'win32') {
      const cmd = `Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }`;
      execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, timeout: 5000 }, () => resolve());
    } else {
      execFile('sh', ['-c', `lsof -ti tcp:${Number(port)} | xargs -r kill -9`], { timeout: 5000 }, () => resolve());
    }
  });
}

function readGithubToken(mediaDir) {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  const propCandidates = [];
  if (mediaDir) propCandidates.push(path.join(path.dirname(mediaDir), 'local.properties'));
  propCandidates.push(path.join(os.homedir(), 'AntiGravityApp', 'local.properties'));
  for (const p of propCandidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const m = /^\s*github(?:\.update)?\.token\s*=\s*(.+)\s*$/.exec(line);
        if (m && m[1].trim()) return m[1].trim();
      }
    } catch {}
  }
  return '';
}

async function fetchHealthJson(baseUrl, timeoutMs = 3500) {
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    try { return await res.json(); } catch { return { ok: true }; }
  } catch {
    return null;
  }
}

async function checkHealth(baseUrl, timeoutMs = 3500) {
  return Boolean(await fetchHealthJson(baseUrl, timeoutMs));
}

async function ensureLocalServer(mediaDir) {
  const localUrl = `http://127.0.0.1:${MEDIA_PORT}`;
  const updatedOnDisk = syncBundledServerJs(mediaDir);
  const serverJs = path.join(mediaDir, 'server.js');
  if (!fs.existsSync(serverJs)) return false;

  const diskMtime = (() => { try { return Math.floor(fs.statSync(serverJs).mtimeMs); } catch { return 0; } })();
  const health = await fetchHealthJson(localUrl, 1500);
  if (health) {
    const hasProjects = Array.isArray(health.features) && health.features.includes('projects');
    const upToDate = !updatedOnDisk && hasProjects && (!diskMtime || Number(health.mtimeMs || 0) >= diskMtime);
    if (upToDate) return true;
    // 구버전 detached media-server 프로세스가 살아있으면 종료 후 최신 server.js로 재기동
    if (Number(health.pid) > 0) {
      try { process.kill(Number(health.pid)); } catch {}
    } else {
      await killProcessListeningOnPort(MEDIA_PORT);
    }
    await new Promise(r => setTimeout(r, 600));
  }

  try {
    const child = spawn('node', [serverJs], {
      cwd: mediaDir,
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    return false;
  }

  for (let i = 0; i < 12; i++) {
    await new Promise(r => setTimeout(r, 300));
    if (await checkHealth(localUrl, 1200)) return true;
  }
  return false;
}

function readSavedTunnelUrl() {
  try {
    const p = getStatePath();
    if (!fs.existsSync(p)) return '';
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return typeof parsed?.url === 'string' ? parsed.url.trim().replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

function saveTunnelUrl(url) {
  try {
    const p = getStatePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ url, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch {}
}

function getHostsCachePath() {
  try { return path.join(app.getPath('userData'), 'ko-media-hosts.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-media-hosts.json'); }
}

function saveHostsCache(hosts) {
  try {
    const p = getHostsCachePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(hosts || {}, null, 2), 'utf8');
  } catch {}
}

function readLocalMediaConfig(mediaDir) {
  const res = { token: '', machineName: '', aliases: [], tunnelRepo: '' };
  if (!mediaDir) return res;
  try {
    const p = path.join(mediaDir, 'config.json');
    if (fs.existsSync(p)) {
      const c = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (typeof c?.token === 'string') res.token = c.token.trim();
      if (typeof c?.machineName === 'string') res.machineName = c.machineName.trim();
      if (typeof c?.tunnelRepo === 'string') res.tunnelRepo = c.tunnelRepo.trim();
      if (Array.isArray(c?.aliases)) res.aliases = c.aliases.map(a => String(a || '').trim()).filter(Boolean);
    }
  } catch {}
  return res;
}

function resolveTunnelRepo(mediaDir) {
  if (process.env.AG_TUNNEL_REPO) return process.env.AG_TUNNEL_REPO.trim();
  const cfg = readLocalMediaConfig(mediaDir);
  if (cfg.tunnelRepo) return cfg.tunnelRepo;
  // 기존 AntiGravityApp 로컬 설치 환경에서는 기본 저장소 유지, 불특정 일반 사용자는 config.json의 tunnelRepo 설정 시에만 원격 동기화
  if (mediaDir && fs.existsSync(path.join(path.dirname(mediaDir), 'local.properties'))) {
    return DEFAULT_TUNNEL_REPO;
  }
  return '';
}

function buildHostEntry(url, mediaDir) {
  const hostname = String(os.hostname() || 'pc').trim();
  const localCfg = readLocalMediaConfig(mediaDir);
  const machineName = localCfg.machineName || hostname;
  const aliasSet = new Set();
  if (machineName) aliasSet.add(machineName);
  for (const a of localCfg.aliases) aliasSet.add(a);
  if (hostname) aliasSet.add(hostname);
  return {
    hostKey: hostname,
    entry: {
      url,
      token: localCfg.token || '',
      hostname,
      machineName,
      aliases: [...aliasSet],
      updatedAt: new Date().toISOString(),
    },
  };
}

function readExistingViaGhCli(tunnelRepo) {
  if (!tunnelRepo) return Promise.resolve({});
  return new Promise(resolve => {
    execFile(
      'gh',
      ['release', 'view', TUNNEL_TAG, '--repo', tunnelRepo, '--json', 'body', '-q', '.body'],
      { windowsHide: true, timeout: 10000 },
      (err, stdout) => {
        if (err || !stdout) return resolve({});
        try {
          const parsed = JSON.parse(String(stdout).trim());
          resolve(parsed && typeof parsed === 'object' ? parsed : {});
        } catch {
          resolve({});
        }
      }
    );
  });
}

function publishViaGhCli(tunnelRepo, bodyPayload) {
  if (!tunnelRepo) return Promise.resolve(false);
  return new Promise(resolve => {
    const tmpFile = path.join(os.tmpdir(), `ag-ko-tunnel-notes-${Date.now()}.json`);
    try { fs.writeFileSync(tmpFile, bodyPayload, 'utf8'); } catch { return resolve(false); }
    const cleanup = () => { try { fs.unlinkSync(tmpFile); } catch {} };
    execFile(
      'gh',
      ['release', 'edit', TUNNEL_TAG, '--repo', tunnelRepo, '--notes-file', tmpFile, '--prerelease'],
      { windowsHide: true, timeout: 12000 },
      err => {
        if (!err) { cleanup(); return resolve(true); }
        execFile(
          'gh',
          ['release', 'create', TUNNEL_TAG, '--repo', tunnelRepo, '--title', 'Media Tunnel Endpoint', '--notes-file', tmpFile, '--prerelease'],
          { windowsHide: true, timeout: 12000 },
          err2 => { cleanup(); resolve(!err2); }
        );
      }
    );
  });
}

async function publishTunnelUrlToGithub(url, token, mediaDir) {
  if (!url) return false;
  const tunnelRepo = resolveTunnelRepo(mediaDir);
  const { hostKey, entry } = buildHostEntry(url, mediaDir);
  if (!tunnelRepo) {
    // tunnelRepo 미설정 일반 사용자: 외부 GitHub에 토큰/URL을 올리지 않고 로컬 호스트 캐시만 안전하게 저장
    saveHostsCache({ [hostKey]: entry });
    return false;
  }
  const mergeBody = (prevObj) => {
    const prev = (prevObj && typeof prevObj === 'object') ? prevObj : {};
    const hosts = (prev.hosts && typeof prev.hosts === 'object' && !Array.isArray(prev.hosts)) ? { ...prev.hosts } : {};
    hosts[hostKey] = entry;
    saveHostsCache(hosts);
    return {
      url,
      updatedAt: entry.updatedAt,
      hosts,
    };
  };

  if (token) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'antigravity-ko',
      'Content-Type': 'application/json',
    };
    try {
      const getRes = await fetch(`https://api.github.com/repos/${tunnelRepo}/releases/tags/${TUNNEL_TAG}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (getRes.ok) {
        const existing = await getRes.json();
        let prev = {};
        try { prev = JSON.parse(existing.body || '{}'); } catch {}
        const prevHost = prev?.hosts?.[hostKey];
        const merged = mergeBody(prev);
        if (
          prevHost &&
          prevHost.url === entry.url &&
          prevHost.token === entry.token &&
          prevHost.machineName === entry.machineName &&
          JSON.stringify(prevHost.aliases || []) === JSON.stringify(entry.aliases)
        ) {
          return true;
        }
        const patchRes = await fetch(`https://api.github.com/repos/${tunnelRepo}/releases/${existing.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ body: JSON.stringify(merged), prerelease: true }),
          signal: AbortSignal.timeout(8000),
        });
        if (patchRes.ok) return true;
      } else if (getRes.status === 404) {
        const merged = mergeBody({});
        const createRes = await fetch(`https://api.github.com/repos/${tunnelRepo}/releases`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tag_name: TUNNEL_TAG,
            name: 'Media Tunnel Endpoint',
            body: JSON.stringify(merged),
            prerelease: true,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (createRes.ok) return true;
      }
    } catch {}
  }
  const prevCli = await readExistingViaGhCli(tunnelRepo);
  const mergedCli = mergeBody(prevCli);
  return publishViaGhCli(tunnelRepo, JSON.stringify(mergedCli));
}

async function startDetachedTunnel(mediaDir) {
  const exe = path.join(mediaDir, 'cloudflared.exe');
  const bin = fs.existsSync(exe) ? exe : 'cloudflared';
  const logFile = path.join(os.tmpdir(), `ag-ko-cloudflared-${Date.now()}.log`);
  let fd;
  try {
    fd = fs.openSync(logFile, 'w');
  } catch {
    return '';
  }

  try {
    const child = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${MEDIA_PORT}`], {
      cwd: mediaDir,
      detached: false,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    try { fs.closeSync(fd); } catch {}
    return '';
  }
  try { fs.closeSync(fd); } catch {}

  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 500));
    try {
      const text = fs.readFileSync(logFile, 'utf8');
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
      if (m) return m[0];
      if (/status 429|429 Too Many Requests/i.test(text) && i > 6) break;
    } catch {}
  }
  return '';
}

let running = false;
async function ensureMediaAndTunnel() {
  if (running) return;
  running = true;
  try {
    const mediaDir = findMediaServerDir();
    if (!mediaDir) return;
    const serverOk = await ensureLocalServer(mediaDir);
    if (!serverOk) return;

    const token = readGithubToken(mediaDir);
    const saved = readSavedTunnelUrl();
    if (saved && await checkHealth(saved, 4500)) {
      await publishTunnelUrlToGithub(saved, token, mediaDir);
      return;
    }

    const freshUrl = await startDetachedTunnel(mediaDir);
    if (freshUrl) {
      saveTunnelUrl(freshUrl);
      await publishTunnelUrlToGithub(freshUrl, token, mediaDir);
    }
  } catch {} finally {
    running = false;
  }
}

app.whenReady().then(() => {
  setTimeout(() => { void ensureMediaAndTunnel(); }, 1500);
  const timer = setInterval(() => { void ensureMediaAndTunnel(); }, 10 * 60 * 1000);
  if (timer.unref) timer.unref();
});
