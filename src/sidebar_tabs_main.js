'use strict';

const { app, BrowserWindow, WebContentsView, webFrameMain, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function isRemoteControlSender(event) {
  for (const entry of remoteViews.values()) {
    if (!entry.view.webContents.isDestroyed() && entry.view.webContents === event.sender) return true;
  }
  return false;
}

ipcMain.handle('ag-ko-get-remote-media-cfg', () => null);
ipcMain.handle('ag-ko-set-remote-media-cfg', () => false);

const remoteViews = new Map(); // ownerWinId -> { win, view, attached, loadedUrl }
let cachedRemotePreloadSource = null;
function getRemotePreloadSource() {
  if (cachedRemotePreloadSource !== null) return cachedRemotePreloadSource;
  try { cachedRemotePreloadSource = fs.readFileSync(path.join(__dirname, 'remote_control_preload.js'), 'utf8'); }
  catch { cachedRemotePreloadSource = ''; }
  return cachedRemotePreloadSource;
}

function isValidHubSender(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent || !BrowserWindow.fromWebContents(event.sender)) return false;
  try {
    const u = new URL(frame.url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch { return false; }
}

function isAllowedRemoteControlUrl(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'antigravity.google' || h.endsWith('.antigravity.google') || h.endsWith('.google.com');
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
  return Promise.all(remotes.map(async ({ win, info }) => {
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
    const u = new URL(win.webContents.getURL());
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

function ensureRemoteView(ownerWin) {
  const winId = ownerWin.id;
  const existing = remoteViews.get(winId);
  if (existing && !existing.view.webContents.isDestroyed()) return existing;

  const view = new WebContentsView({
    webPreferences: {
      partition: 'persist:ag-ko-remote-control',
      preload: path.join(__dirname, 'remote_control_preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  try { view.webContents.setBackgroundThrottling(false); } catch {}
  try {
    const ses = view.webContents.session;
    if (ses && !ses.__agKoMediaPermBound) {
      ses.__agKoMediaPermBound = true;
      ses.setPermissionRequestHandler((_wc, permission, callback) => {
        if (permission === 'media' || permission === 'audioCapture' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write') {
          callback(true);
          return;
        }
        callback(false);
      });
      ses.setPermissionCheckHandler((_wc, permission) => {
        return permission === 'media' || permission === 'audioCapture' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write';
      });
    }
  } catch {}
  view.setBackgroundColor('#0f1115');
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedRemoteControlUrl(url)) return { action: 'allow' };
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url);
    } catch {}
    return { action: 'deny' };
  });

  const entry = { win: ownerWin, view, attached: false, loadedUrl: '' };
  remoteViews.set(winId, entry);

  const focusView = () => {
    if (entry.attached && !view.webContents.isDestroyed()) {
      try { view.webContents.focus(); } catch {}
    }
  };
  const flushCookies = () => {
    try {
      if (!view.webContents.isDestroyed()) view.webContents.session.cookies.flushStore().catch(() => {});
    } catch {}
  };
  // 로컬 탭에 오래 머물러도 원격 탭 세션(WebSocket/RPC 하트비트)이 절전·끊김되지 않도록 유지
  const KEEPALIVE_MAIN_WORLD_JS = `(() => {
    try {
      if (window.__agKoRemoteKeepAlive) return;
      window.__agKoRemoteKeepAlive = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.addEventListener('visibilitychange', e => { e.stopImmediatePropagation(); }, true);
      window.addEventListener('visibilitychange', e => { e.stopImmediatePropagation(); }, true);
    } catch {}
  })();`;

  const MEDIA_PROBE_MAIN_WORLD_JS = `(() => {
    try {
      if (window.__agKoMediaProbeInstalled) return;
      window.__agKoMediaProbeInstalled = true;
      const MEDIA_RE = /\\.(?:mp4|webm|mov|m4v|ogv|mp3|wav|ogg|m4a|flac|aac|opus|png|jpe?g|webp|gif|bmp)(?:[?#].*)?$/i;
      const IMG_RE = /\\.(?:png|jpe?g|webp|gif|bmp)(?:[?#].*)?$/i;
      const isCand = s => {
        if (typeof s !== 'string') return false;
        const t = s.trim();
        if (t.length < 5 || t.length > 600) return false;
        if (/^(?:data:image\\/svg|https?:\\/\\/lh\\d\\.googleusercontent\\.com|https?:\\/\\/www\\.gstatic\\.com|\\/static\\/|\\/assets\\/)/i.test(t)) return false;
        if (!MEDIA_RE.test(t)) return false;
        if (IMG_RE.test(t)) return /^(?:file:|[\\\\/]?[A-Za-z]:[\\\\/]|\\/Users\\/|\\/home\\/|https?:\\/\\/[^/]+\\/[A-Za-z]:\\/)/i.test(t) || /(?:brain|Project|artifact|screenshot|preview)/i.test(t);
        return true;
      };
      const scanVal = (v, depth, seen) => {
        if (!v || depth > 2) return '';
        if (typeof v === 'string') return isCand(v) ? v.trim() : '';
        if (typeof v !== 'object') return '';
        if (seen.has(v)) return '';
        seen.add(v);
        if (Array.isArray(v)) {
          const lim = Math.min(v.length, 160);
          for (let i = 0; i < lim; i++) {
            const it = v[i];
            if (typeof it === 'string' && isCand(it)) return it.trim();
            if (it && typeof it === 'object' && !(it instanceof Node) && depth < 2) {
              const r = scanVal(it, depth + 1, seen);
              if (r) return r;
            }
          }
          return '';
        }
        if (v instanceof Node) return '';
        let n = 0;
        for (const k in v) {
          if (n++ > 28) break;
          if (k === 'children' || k === '_owner' || k === 'stateNode' || k === 'return' || k === 'sibling' || k === 'child' || k === 'parentNode') continue;
          let fv; try { fv = v[k]; } catch { continue; }
          if (typeof fv === 'string' && isCand(fv)) return fv.trim();
          if (fv && typeof fv === 'object' && !(fv instanceof Node) && depth < 2) {
            const r = scanVal(fv, depth + 1, seen);
            if (r) return r;
          }
        }
        return '';
      };
      const probeEl = el => {
        if (!el || el.getAttribute('data-ag-media-raw')) return;
        const seen = new WeakSet();
        let cur = el;
        for (let up = 0; up < 8 && cur && cur !== document.body; up++, cur = cur.parentElement) {
          // 1) Angular Ivy __ngContext__ (LView)
          let lv = cur.__ngContext__;
          for (let hop = 0; hop < 6 && Array.isArray(lv); hop++, lv = lv[3]) {
            const hit = scanVal(lv, 0, seen);
            if (hit) { el.setAttribute('data-ag-media-raw', hit); return; }
          }
          // 2) React Fiber
          const keys = Object.keys(cur);
          for (let i = 0; i < keys.length; i++) {
            if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
              let f = cur[keys[i]];
              for (let hop = 0; hop < 16 && f; hop++, f = f.return) {
                const hit = scanVal(f.memoizedProps || f.pendingProps, 0, seen);
                if (hit) { el.setAttribute('data-ag-media-raw', hit); return; }
                let st = f.memoizedState;
                for (let h = 0; h < 10 && st; h++, st = st.next) {
                  const sh = scanVal(st.memoizedState, 1, seen);
                  if (sh) { el.setAttribute('data-ag-media-raw', sh); return; }
                }
              }
            }
          }
        }
      };
      const deepCollect = (root, sel, out) => {
        if (!root || !root.querySelectorAll) return;
        const hits = root.querySelectorAll(sel);
        for (let i = 0; i < hits.length; i++) out.push(hits[i]);
        const all = root.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
          if (all[i].shadowRoot) deepCollect(all[i].shadowRoot, sel, out);
        }
      };
      const sweep = () => {
        const list = [];
        deepCollect(document, '[class*="animate-spin"], [role="progressbar"], [aria-busy="true"], svg, div[class*="rounded-full"][class*="border"], video, audio', list);
        for (let i = 0; i < list.length; i++) {
          const el = list[i];
          if (el.closest('.ag-video-card, .ag-audio-card, .ag-img-card')) continue;
          probeEl(el);
        }
      };
      sweep();
      setInterval(sweep, 1200);
    } catch {}
  })();`;

  const NO_STRIKE_USER_CSS = `
    del, s, strike, .line-through, [class*="line-through"], [style*="line-through"],
    del *, s *, strike *, .line-through *, [class*="line-through"] * {
      text-decoration: none !important;
      text-decoration-line: none !important;
    }
  `;

  const NO_STRIKE_MAIN_WORLD_JS = `(() => {
    try {
      if (window.__agKoNoStrikeInstalled) return;
      window.__agKoNoStrikeInstalled = true;
      const CSS_TEXT = 'del,s,strike,.line-through,[class*="line-through"],[style*="line-through"],del *,s *,strike *,.line-through *,[class*="line-through"] *{text-decoration:none!important;text-decoration-line:none!important;}';
      const SEL = 'del, s, strike, .line-through, [class*="line-through"], [style*="line-through"]';
      const injectIntoRoot = root => {
        if (!root || (root.querySelector && root.querySelector('style[data-ag-no-strike="1"]'))) return;
        try {
          const st = document.createElement('style');
          st.setAttribute('data-ag-no-strike', '1');
          st.textContent = CSS_TEXT;
          (root.head || root).appendChild(st);
        } catch {}
      };
      const origAttachShadow = Element.prototype.attachShadow;
      if (origAttachShadow && !origAttachShadow.__agWrapped) {
        Element.prototype.attachShadow = function (init) {
          const sr = origAttachShadow.call(this, init);
          try { injectIntoRoot(sr); } catch {}
          return sr;
        };
        Element.prototype.attachShadow.__agWrapped = true;
      }
      const stripEl = el => {
        if (!el || el.nodeType !== 1) return;
        try {
          el.style.setProperty('text-decoration', 'none', 'important');
          el.style.setProperty('text-decoration-line', 'none', 'important');
          if (el.classList && el.classList.contains('line-through')) el.classList.remove('line-through');
        } catch {}
      };
      const cleanRoot = root => {
        if (!root || !root.querySelectorAll) return;
        injectIntoRoot(root);
        const hits = root.querySelectorAll(SEL);
        for (let i = 0; i < hits.length; i++) stripEl(hits[i]);
        const all = root.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
          if (all[i].shadowRoot) cleanRoot(all[i].shadowRoot);
        }
      };
      let raf = 0;
      const schedule = () => {
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; cleanRoot(document); });
      };
      cleanRoot(document);
      new MutationObserver(schedule).observe(document.documentElement || document, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'],
      });
      setInterval(() => cleanRoot(document), 1500);
    } catch {}
  })();`;

  const PROXY_SPY_MAIN_WORLD_JS = `(() => {
    try {
      if (window.__agKoProxySpyMainInstalled) return;
      window.__agKoProxySpyMainInstalled = true;
      const PROXY_RE = /\\/ProxyCommand\\b|\\/ForwardProxyCommand\\b/;
      const readVarint = (u8, pos) => {
        let val = 0, shift = 0;
        while (pos < u8.length) {
          const b = u8[pos++];
          val |= (b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7;
        }
        return [val >>> 0, pos];
      };
      const extractField1 = u8 => {
        try {
          let offset = 0;
          if (u8.length > 5 && u8[0] === 0) {
            const fl = (u8[1] << 24) | (u8[2] << 16) | (u8[3] << 8) | u8[4];
            if (fl > 0 && fl <= u8.length - 5) offset = 5;
          }
          let pos = offset;
          while (pos < u8.length) {
            const [tag, p1] = readVarint(u8, pos); pos = p1;
            const fnum = tag >>> 3, wtype = tag & 7;
            if (wtype === 2) {
              const [len, p2] = readVarint(u8, pos); pos = p2;
              if (fnum === 1) return new TextDecoder().decode(u8.subarray(pos, pos + len));
              pos += len;
            } else if (wtype === 0) {
              const [, p2] = readVarint(u8, pos); pos = p2;
            } else break;
          }
        } catch {}
        return null;
      };
      const inspect = (urlStr, headersObj, body) => {
        if (!urlStr || !PROXY_RE.test(urlStr)) return;
        try {
          let mode = null, uuid = null;
          if (typeof body === 'string' && body.trim().startsWith('[')) {
            const arr = JSON.parse(body.trim());
            if (Array.isArray(arr) && typeof arr[0] === 'string' && arr[0].length >= 8) {
              mode = 'json';
              uuid = arr[0];
            }
          } else if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
            const u8 = body instanceof Uint8Array ? body : new Uint8Array(body);
            const u = extractField1(u8);
            if (u && u.length >= 8) {
              const ct = Object.entries(headersObj || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
              mode = /grpc-web/i.test(ct) ? 'grpc-web' : 'proto';
              uuid = u;
            }
          }
          if (uuid) {
            window.postMessage({ type: 'AG_PROXY_SPY_SYNC', url: urlStr, headers: headersObj || {}, mode, uuid }, '*');
          }
        } catch {}
      };
      const origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
      if (origFetch) {
        window.fetch = function (input, init) {
          try {
            const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
            if (urlStr && PROXY_RE.test(urlStr)) {
              const hdrs = {};
              const raw = (init && init.headers) || (input && input.headers);
              if (raw && typeof raw.forEach === 'function') raw.forEach((v, k) => { hdrs[k] = v; });
              else if (Array.isArray(raw)) raw.forEach(([k, v]) => { hdrs[k] = v; });
              else if (raw && typeof raw === 'object') Object.assign(hdrs, raw);
              inspect(urlStr, hdrs, init && init.body);
            }
          } catch {}
          return origFetch.apply(window, arguments);
        };
      }
      if (window.XMLHttpRequest && window.XMLHttpRequest.prototype) {
        const origOpen = window.XMLHttpRequest.prototype.open;
        const origSetHdr = window.XMLHttpRequest.prototype.setRequestHeader;
        const origSend = window.XMLHttpRequest.prototype.send;
        window.XMLHttpRequest.prototype.open = function (_m, u) {
          try { this.__agSpyUrl = String(u || ''); this.__agSpyHdrs = {}; } catch {}
          return origOpen.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
          try { if (this.__agSpyHdrs) this.__agSpyHdrs[k] = v; } catch {}
          return origSetHdr.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.send = function (body) {
          try { if (this.__agSpyUrl) inspect(this.__agSpyUrl, this.__agSpyHdrs, body); } catch {}
          return origSend.apply(this, arguments);
        };
      }
    } catch {}
  })();`;

  const applyKeepAliveToMain = () => {
    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.setBackgroundThrottling(false);
        view.webContents.insertCSS(NO_STRIKE_USER_CSS, { cssOrigin: 'user' }).catch(() => {});
        view.webContents.executeJavaScript(KEEPALIVE_MAIN_WORLD_JS, true).catch(() => {});
        view.webContents.executeJavaScript(NO_STRIKE_MAIN_WORLD_JS, true).catch(() => {});
        view.webContents.executeJavaScript(MEDIA_PROBE_MAIN_WORLD_JS, true).catch(() => {});
        view.webContents.executeJavaScript(PROXY_SPY_MAIN_WORLD_JS, true).catch(() => {});
      }
    } catch {}
  };

  view.webContents.on('dom-ready', () => { applyKeepAliveToMain(); });
  view.webContents.on('did-finish-load', () => { focusView(); flushCookies(); applyKeepAliveToMain(); });
  view.webContents.on('did-navigate-in-page', () => { focusView(); applyKeepAliveToMain(); });
  view.webContents.on('did-frame-finish-load', (_ev, isMainFrame, frameProcessId, frameRoutingId) => {
    if (isMainFrame) return;
    try {
      const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
      if (!frame || frame.isDestroyed()) return;
      const fUrl = frame.url || '';
      if (/^https:\/\/(?:accounts|myaccount|gds)\.google\.com\b/i.test(fUrl)) return;
      frame.executeJavaScript(KEEPALIVE_MAIN_WORLD_JS, true).catch(() => {});
      frame.executeJavaScript(NO_STRIKE_MAIN_WORLD_JS, true).catch(() => {});
      frame.executeJavaScript(MEDIA_PROBE_MAIN_WORLD_JS, true).catch(() => {});
      const cfgPrefix = '';
      const src = getRemotePreloadSource();
      if (src) frame.executeJavaScript(cfgPrefix + src, true).catch(() => {});
    } catch {}
  });

  // 백그라운드 상태에서도 45초마다 렌더러 프로세스 활성 상태 유지
  const keepAliveTimer = setInterval(() => {
    try {
      if (view.webContents.isDestroyed()) { clearInterval(keepAliveTimer); return; }
      if (!entry.attached && entry.loadedUrl) {
        view.webContents.executeJavaScript('void 0', true).catch(() => {});
      }
    } catch {}
  }, 45000);

  ownerWin.on('focus', focusView);
  ownerWin.once('closed', () => {
    clearInterval(keepAliveTimer);
    flushCookies();
    try { ownerWin.off('focus', focusView); } catch {}
    const cur = remoteViews.get(winId);
    if (cur === entry) remoteViews.delete(winId);
    try { if (!view.webContents.isDestroyed()) view.webContents.close(); } catch {}
  });
  return entry;
}

ipcMain.handle('ag-ko-remote-view-sync', async (event, payload) => {
  if (!isValidHubSender(event)) return false;
  const ownerWin = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWin || ownerWin.isDestroyed()) return false;

  const visible = Boolean(payload?.visible);
  const existing = remoteViews.get(ownerWin.id);

  if (!visible) {
    if (existing && existing.attached) {
      try { ownerWin.contentView.removeChildView(existing.view); } catch {}
      existing.attached = false;
      // Windows Electron에서 child WebContentsView 분리 직후 메인 webContents가 즉시 리페인트되도록 무효화(포커스는 창이 활성일 때만)
      try {
        if (ownerWin && !ownerWin.isDestroyed() && ownerWin.webContents && !ownerWin.webContents.isDestroyed()) {
          ownerWin.webContents.invalidate();
          if (typeof ownerWin.isFocused === 'function' && ownerWin.isFocused()) {
            ownerWin.webContents.focus();
          }
        }
      } catch {}
    }
    return true;
  }

  const url = payload?.url;
  const bounds = payload?.bounds;
  if (!bounds || typeof bounds.width !== 'number' || typeof bounds.height !== 'number') return false;
  if (bounds.width < 40 || bounds.height < 40) return false;

  const entry = ensureRemoteView(ownerWin);
  const zoom = typeof event.sender.getZoomFactor === 'function' ? event.sender.getZoomFactor() : 1;
  const rect = {
    x: Math.max(0, Math.round(bounds.x * zoom)),
    y: Math.max(0, Math.round(bounds.y * zoom)),
    width: Math.max(40, Math.round(bounds.width * zoom)),
    height: Math.max(40, Math.round(bounds.height * zoom)),
  };

  if (!entry.attached) {
    try { ownerWin.contentView.addChildView(entry.view); } catch {}
    entry.attached = true;
    try { entry.view.webContents.focus(); } catch {}
  }
  entry.view.setBounds(rect);

  if (isAllowedRemoteControlUrl(url)) {
    const forceNav = Boolean(payload?.navigate);
    if (!entry.loadedUrl || forceNav) {
      entry.loadedUrl = url;
      entry.view.webContents.loadURL(url).catch(() => {});
    }
  }
  return true;
});

ipcMain.handle('ag-ko-remote-view-action', async (event, action, url) => {
  if (!isValidHubSender(event)) return false;
  const ownerWin = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWin || ownerWin.isDestroyed()) return false;
  const entry = remoteViews.get(ownerWin.id);
  if (!entry || entry.view.webContents.isDestroyed()) return false;
  if (action === 'back') {
    if (entry.view.webContents.navigationHistory?.canGoBack?.()) {
      entry.view.webContents.navigationHistory.goBack();
    } else if (entry.view.webContents.canGoBack?.()) {
      entry.view.webContents.goBack();
    }
    return true;
  }
  if (action === 'reload') {
    entry.view.webContents.reload();
    return true;
  }
  if (action === 'home' && isAllowedRemoteControlUrl(url)) {
    entry.loadedUrl = url;
    entry.view.webContents.loadURL(url).catch(() => {});
    return true;
  }
  if (action === 'open-external') {
    const cur = entry.view.webContents.getURL() || url;
    if (isAllowedRemoteControlUrl(cur)) shell.openExternal(cur);
    return true;
  }
  return false;
});

ipcMain.on('ag-ko-remote-view-focus', (event) => {
  for (const entry of remoteViews.values()) {
    if (entry.attached && !entry.view.webContents.isDestroyed() && entry.view.webContents === event.sender) {
      try { entry.view.webContents.focus(); } catch {}
      break;
    }
  }
});

ipcMain.handle('ag-ko-get-quota', async (event, force) => {
  const isRemoteViewSender = [...remoteViews.values()].some(
    entry => !entry.view.webContents.isDestroyed() && entry.view.webContents === event.sender
  );
  if (!isRemoteViewSender) return null;
  try {
    const { getLocalHubWindows, getHubWebContents } = require('./utils');
    const localWeb = getLocalHubWindows().map(getHubWebContents).find(w => w && !w.isDestroyed());
    if (!localWeb) return null;
    const f = Boolean(force);
    return await localWeb.executeJavaScript(`(async () => {
      try {
        let token = null;
        try { token = localStorage.getItem('agy_session_csrf_token'); } catch {}
        if (!token) {
          const html = await (await fetch(location.href, { cache: 'no-store', credentials: 'include' })).text();
          const m = html.match(/"?csrfToken"?\\s*:\\s*"([^"]+)"/);
          if (m) token = m[1];
        }
        const res = await fetch('/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary', {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', ...(token ? { 'x-codeium-csrf-token': token } : {}) },
          body: JSON.stringify({ forceRefresh: ${f} }),
        });
        return res.ok ? await res.json() : null;
      } catch { return null; }
    })()`, true);
  } catch {
    return null;
  }
});
