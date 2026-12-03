'use strict';

const { BrowserWindow, ipcMain } = require('electron');

function isValidHubSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !BrowserWindow.fromWebContents(event.sender)) return false;
  try {
    const u = new URL(frame.url);
    return u.protocol === 'https:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

function getRemoteWindows() {
  let remoteBackendOfWindow;
  try { ({ remoteBackendOfWindow } = require('./remote/windowBackends')); } catch { return []; }
  const out = [];
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) continue;
    const info = remoteBackendOfWindow(win);
    if (!info) continue;
    out.push({ win, info });
  }
  return out;
}

const FETCH_TRAJECTORIES_SCRIPT = `(async () => {
  try {
    let token = null;
    try { token = localStorage.getItem('agy_session_csrf_token'); } catch {}
    if (!token) {
      const html = await (await fetch(location.href, { cache: 'no-store', credentials: 'include' })).text();
      const m = html.match(/"?csrfToken"?\\s*:\\s*"([^"]+)"/);
      if (m) token = m[1];
    }
    const headers = { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1' };
    if (token) headers['x-codeium-csrf-token'] = token;
    const res = await fetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
      method: 'POST', credentials: 'include', signal: AbortSignal.timeout(4000),
      headers, body: '{}',
    });
    if (!res.ok) return { summaries: {}, activePath: location.pathname };
    const data = await res.json();
    return { summaries: data.trajectorySummaries || {}, activePath: location.pathname };
  } catch {
    return { summaries: {}, activePath: location.pathname };
  }
})()`;

ipcMain.handle('ag-ko-list-remote-windows', async (event) => {
  if (!isValidHubSender(event)) return [];
  const remotes = getRemoteWindows();
  const results = await Promise.all(remotes.map(async ({ win, info }) => {
    const hostLabel = info.label || info.host || info.hostId || 'Remote';
    try {
      const data = await win.webContents.executeJavaScript(FETCH_TRAJECTORIES_SCRIPT, true);
      return {
        windowId: win.id,
        hostId: info.hostId || hostLabel,
        hostLabel,
        activePath: data?.activePath || '',
        summaries: data?.summaries || {},
      };
    } catch {
      return { windowId: win.id, hostId: info.hostId || hostLabel, hostLabel, activePath: '', summaries: {} };
    }
  }));
  return results;
});

ipcMain.handle('ag-ko-open-remote-session', async (event, windowId, cascadeId) => {
  if (!isValidHubSender(event)) return false;
  if (typeof windowId !== 'number' || typeof cascadeId !== 'string' || !/^[a-f0-9-]{36}$/i.test(cascadeId)) return false;
  const target = getRemoteWindows().find(({ win }) => win.id === windowId);
  if (!target) return false;
  const { win } = target;
  try {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    const curUrl = win.webContents.getURL();
    const u = new URL(curUrl);
    const nextPath = `/c/${cascadeId}`;
    if (u.pathname !== nextPath) {
      await win.webContents.executeJavaScript(`(() => {
        const row = document.querySelector('[data-testid="conversation-row-sidebar"][data-cascade-id="${cascadeId}"] a, [data-testid="conversation-row-sidebar"][data-cascade-id="${cascadeId}"]');
        if (row) { row.click(); return true; }
        history.pushState({}, '', '${nextPath}');
        window.dispatchEvent(new PopStateEvent('popstate'));
        return true;
      })()`, true);
    }
    return true;
  } catch {
    return false;
  }
});
