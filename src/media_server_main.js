'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { app } = require('electron');

const TUNNEL_REPO = 'chdnl0420-svg/AntigravityApp';
const TUNNEL_TAG = 'media-tunnel';
const MEDIA_PORT = 47821;

function getStatePath() {
  try { return path.join(app.getPath('userData'), 'ko-media-tunnel.json'); }
  catch { return path.join(os.homedir(), '.ag-ko-media-tunnel.json'); }
}

function findMediaServerDir() {
  const dirs = [
    'D:\\Project\\AntiGravityApp\\media-server',
    path.join(os.homedir(), 'AntiGravityApp', 'media-server'),
  ];
  for (const d of dirs) {
    if (fs.existsSync(path.join(d, 'server.js'))) return d;
  }
  return null;
}

function readGithubToken(mediaDir) {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  const propCandidates = [];
  if (mediaDir) propCandidates.push(path.join(path.dirname(mediaDir), 'local.properties'));
  propCandidates.push('D:\\Project\\AntiGravityApp\\local.properties');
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
  const serverJs = path.join(mediaDir, 'server.js');
  if (!fs.existsSync(serverJs)) return false;

  const diskMtime = (() => { try { return Math.floor(fs.statSync(serverJs).mtimeMs); } catch { return 0; } })();
  const health = await fetchHealthJson(localUrl, 1500);
  if (health) {
    const hasProjects = Array.isArray(health.features) && health.features.includes('projects');
    const upToDate = hasProjects && (!diskMtime || Number(health.mtimeMs || 0) >= diskMtime);
    if (upToDate) return true;
    // 구버전 detached media-server 프로세스가 살아있으면 종료 후 최신 server.js로 재기동
    if (Number(health.pid) > 0) {
      try { process.kill(Number(health.pid)); } catch {}
      await new Promise(r => setTimeout(r, 500));
    }
  }

  try {
    const child = spawn('node', [serverJs], {
      cwd: mediaDir,
      detached: true,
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

function publishViaGhCli(bodyPayload) {
  return new Promise(resolve => {
    execFile(
      'gh',
      ['release', 'edit', TUNNEL_TAG, '--repo', TUNNEL_REPO, '--notes', bodyPayload, '--prerelease'],
      { windowsHide: true, timeout: 12000 },
      err => {
        if (!err) return resolve(true);
        execFile(
          'gh',
          ['release', 'create', TUNNEL_TAG, '--repo', TUNNEL_REPO, '--title', 'Media Tunnel Endpoint', '--notes', bodyPayload, '--prerelease'],
          { windowsHide: true, timeout: 12000 },
          err2 => resolve(!err2)
        );
      }
    );
  });
}

async function publishTunnelUrlToGithub(url, token) {
  if (!url) return false;
  const bodyPayload = JSON.stringify({ url, updatedAt: new Date().toISOString() });
  if (token) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'antigravity-ko',
      'Content-Type': 'application/json',
    };
    try {
      const getRes = await fetch(`https://api.github.com/repos/${TUNNEL_REPO}/releases/tags/${TUNNEL_TAG}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (getRes.ok) {
        const existing = await getRes.json();
        try {
          const prev = JSON.parse(existing.body || '{}');
          if (prev.url === url) return true;
        } catch {}
        const patchRes = await fetch(`https://api.github.com/repos/${TUNNEL_REPO}/releases/${existing.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ body: bodyPayload, prerelease: true }),
          signal: AbortSignal.timeout(8000),
        });
        if (patchRes.ok) return true;
      } else if (getRes.status === 404) {
        const createRes = await fetch(`https://api.github.com/repos/${TUNNEL_REPO}/releases`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tag_name: TUNNEL_TAG,
            name: 'Media Tunnel Endpoint',
            body: bodyPayload,
            prerelease: true,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (createRes.ok) return true;
      }
    } catch {}
  }
  return publishViaGhCli(bodyPayload);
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
      detached: true,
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
      await publishTunnelUrlToGithub(saved, token);
      return;
    }

    const freshUrl = await startDetachedTunnel(mediaDir);
    if (freshUrl) {
      saveTunnelUrl(freshUrl);
      await publishTunnelUrlToGithub(freshUrl, token);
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
