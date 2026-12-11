;/* ==== Antigravity 한글화 패치: 경량 스트리밍 영상 플레이어 & 원격 미디어 설정 중계 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemoteWeb = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    const isLocalApp = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(location.origin);
    if (!isRemoteWeb && !isLocalApp) return;
    if (window.__agKoRemoteMediaInstalled) return;
    window.__agKoRemoteMediaInstalled = true;

    const CHAT_SCOPE = '[data-markdown-root], [data-testid="agent-response"], [data-testid="user-message-bubble"]';
    const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv)(?:[?#].*)?$/i;
    const WIN_PATH_VIDEO_RE = /([a-zA-Z]:[\\/][^\s"'<>|]+?\.(?:mp4|webm|mov|m4v|ogv))/i;
    const MUTE_KEY = 'ag_ko_remote_video_muted';
    const VOL_KEY = 'ag_ko_remote_video_volume';
    const CFG_KEY = 'ag_ko_remote_media_cfg';

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}

    let cachedCfg = null;
    function normalizeCfg(raw) {
      if (!raw || typeof raw !== 'object') return null;
      const url = String(raw.url || '').trim().replace(/\/+$/, '');
      const token = String(raw.token || '').trim();
      const hosts = (raw.hosts && typeof raw.hosts === 'object' && !Array.isArray(raw.hosts)) ? raw.hosts : {};
      return (url || Object.keys(hosts).length) ? { url, token, hosts } : null;
    }

    function readLocalCfg() {
      try {
        const raw = localStorage.getItem(CFG_KEY);
        if (!raw) return null;
        return normalizeCfg(JSON.parse(raw));
      } catch {
        return null;
      }
    }

    const NON_HOST_BTN_RE = /^(?:원격 대화|Remote Conversations|플러그인|Plugins|새 대화|New Chat|대화|Chats?|설정|Settings|열기|닫기|메뉴|Menu|Inbox|컨트롤 타워|새로 만들기|\+\s*새로 만들기|＋\s*새로 만들기)$/i;
    const CLOUD_DISCONNECTED_RE = /^(?:Remote Conversations|원격 대화|Connect|연결되지 않음|Not connected)$/i;
    let syncedTopHostLabel = '';

    function matchSinglePrefixInMap(hosts, label) {
      if (!hosts || typeof hosts !== 'object') return null;
      const entries = Object.entries(hosts).filter(([, h]) => h && h.url);
      const clean1 = String(label || '').toLowerCase().replace(/\.{2,}$|…+$/g, '').trim();
      if (clean1.length !== 1) return null;
      const pfx = entries.filter(([k, h]) => {
        const names = [k, h.machineName, h.hostname, ...(Array.isArray(h.aliases) ? h.aliases : [])]
          .map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
        return names.some(n => n.startsWith(clean1));
      });
      if (pfx.length !== 1) return null;
      const [hk, h] = pfx[0];
      return { hostKey: hk, url: String(h.url).trim().replace(/\/+$/, ''), token: String(h.token || '').trim(), hostname: h.hostname || '', machineName: h.machineName || '' };
    }

    function detectSelectedHostLabel(hosts) {
      // 서브프레임(iframe)에서는 내부 버튼을 PC 이름으로 오인하지 않도록 최상위 프레임 동기화 값만 사용
      if (window !== window.top) return syncedTopHostLabel || '';
      const hostMap = (hosts && typeof hosts === 'object') ? hosts : (cachedCfg?.hosts || {});
      const hasHosts = Object.keys(hostMap).length > 0;
      let sawDisconnectedBtn = false;
      try {
        const btns = document.querySelectorAll('button, [role="button"]');
        // 1) 등록된 hosts 맵의 이름/별칭과 일치하는 상·하단 PC 선택 버튼 최우선 매칭
        if (hasHosts) {
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            const t = (b.textContent || '').replace(/^[\s•●·○◉☁]+/, '').replace(/[\s✓✔⌄∨v▾▼▽❯›⌵﹀^]+$/, '').trim();
            if (!t || t.length > 60) continue;
            const r = b.getBoundingClientRect();
            const inSwitcherZone = (r.bottom > window.innerHeight - 96 && r.left < 340) || (r.bottom > 0 && r.top < 140 && r.left < 280);
            if (!inSwitcherZone) continue;
            if (CLOUD_DISCONNECTED_RE.test(t)) {
              sawDisconnectedBtn = true;
              continue;
            }
            if (NON_HOST_BTN_RE.test(t)) continue;
            if (matchHostInMap(hostMap, t) || matchSinglePrefixInMap(hostMap, t)) return t;
          }
        }
      } catch {}
      // 원격 PC 미연결 상태("Remote Conversations" / "원격 대화")면 로컬/옛 기억값으로 폴백하지 않음
      if (sawDisconnectedBtn) return '__DISCONNECTED__';
      // 2) 사용자가 직접 선택한 인스턴스 기억값 (대화 제목 오탐 방지)
      try {
        const saved = (localStorage.getItem('ag_ko_last_remote_instance') || localStorage.getItem('ag_mobile_last_remote_instance') || '').trim();
        if (saved && !CLOUD_DISCONNECTED_RE.test(saved)) return saved;
      } catch {}
      return '';
    }

    function matchHostInMap(hosts, label) {
      if (!hosts || typeof hosts !== 'object') return null;
      const entries = Object.values(hosts).filter(h => h && h.url);
      if (!entries.length) return null;
      const raw = String(label || '').trim().toLowerCase();
      if (!raw) return null;
      const isEllipsis = /(?:\.{2,}|…)$/.test(raw);
      const clean = raw.replace(/\.{2,}$|…+$/g, '').trim();
      for (const h of entries) {
        const names = [h.machineName, h.hostname, ...(Array.isArray(h.aliases) ? h.aliases : [])]
          .map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
        if (names.includes(raw)) {
          return { url: String(h.url).trim().replace(/\/+$/, ''), token: String(h.token || '').trim(), hostname: h.hostname || '', machineName: h.machineName || '' };
        }
        if (isEllipsis && clean.length >= 1 && names.some(n => n.startsWith(clean))) {
          return { url: String(h.url).trim().replace(/\/+$/, ''), token: String(h.token || '').trim(), hostname: h.hostname || '', machineName: h.machineName || '' };
        }
        if (clean.length >= 2 && names.some(n => n === clean || n.startsWith(clean) || clean.startsWith(n))) {
          return { url: String(h.url).trim().replace(/\/+$/, ''), token: String(h.token || '').trim(), hostname: h.hostname || '', machineName: h.machineName || '' };
        }
      }
      return null;
    }

    function resolveMediaConfig(baseCfg) {
      const cfg = normalizeCfg(baseCfg);
      if (!cfg) return null;
      const entries = Object.entries(cfg.hosts || {}).filter(([, h]) => h && h.url);
      const label = detectSelectedHostLabel(cfg.hosts);
      // 원격 PC 미연결 상태에서는 로컬/기본 PC 터널로 절대 폴백하지 않고 null 반환 (컨트롤 타워 숨김)
      if (label === '__DISCONNECTED__') {
        window.__agKoManualSessionHost = '';
        window.__agKoManualSessionLabel = '';
        return null;
      }
      const manualKey = String(window.__agKoManualSessionHost || '').trim();
      if (manualKey && cfg.hosts && cfg.hosts[manualKey] && cfg.hosts[manualKey].url) {
        const curLbl = String(label || '').trim().toLowerCase();
        const manualLbl = String(window.__agKoManualSessionLabel || '').trim().toLowerCase();
        let switchedToOther = false;
        if (curLbl && curLbl !== manualLbl) {
          const direct = matchHostInMap(cfg.hosts, curLbl) || matchSinglePrefixInMap(cfg.hosts, curLbl);
          if (direct && direct.url && direct.url !== String(cfg.hosts[manualKey].url).trim().replace(/\/+$/, '')) {
            switchedToOther = true;
          }
        }
        if (switchedToOther) {
          window.__agKoManualSessionHost = '';
          window.__agKoManualSessionLabel = '';
        } else {
          const mh = cfg.hosts[manualKey];
          return {
            url: String(mh.url).trim().replace(/\/+$/, ''),
            token: String(mh.token || '').trim() || cfg.token,
            hosts: cfg.hosts,
            hostKey: manualKey,
            matchedHost: mh.machineName || mh.hostname || manualKey,
          };
        }
      }
      if (entries.length) {
        // 1) URL 슬러그 매칭 (iframe URL에 호스트명 포함 시)
        const hrefLower = String(location.href || '').toLowerCase();
        if (hrefLower) {
          for (const [k, h] of entries) {
            const hn = String(h.hostname || k || '').trim().toLowerCase();
            if (hn.length >= 5 && hrefLower.includes(hn)) {
              return { url: String(h.url).trim().replace(/\/+$/, ''), token: String(h.token || '').trim() || cfg.token, hosts: cfg.hosts, hostKey: k, matchedHost: h.machineName || h.hostname || k };
            }
          }
        }
        if (label) {
          const matched = matchHostInMap(cfg.hosts, label) || matchSinglePrefixInMap(cfg.hosts, label);
          if (matched && matched.url) {
            return { url: matched.url, token: matched.token || cfg.token, hosts: cfg.hosts, hostKey: matched.hostKey || '', matchedHost: matched.machineName || matched.hostname };
          }
          // 2) 스마트 소거 매칭: 별명 지정된 호스트 제외 후 남은 미명명 호스트가 1대면 자동 매칭
          const unnamed = entries.filter(([k, h]) => {
            const mn = String(h.machineName || '').trim().toLowerCase();
            const hn = String(h.hostname || k || '').trim().toLowerCase();
            return !mn || mn === hn;
          });
          if (unnamed.length === 1) {
            const [uk, uh] = unnamed[0];
            return { url: String(uh.url).trim().replace(/\/+$/, ''), token: String(uh.token || '').trim() || cfg.token, hosts: cfg.hosts, matchedHost: uh.machineName || uh.hostname || uk };
          }
          return null;
        }
      }
      if (entries.length) {
        // 원격 PC가 아직 선택·연결되지 않은 상태에서는 로컬/단일 기본 URL로 폴백하지 않음
        return null;
      }
      if (cfg.url && label) return cfg;
      return null;
    }
    window.__agKoResolveMediaCfg = resolveMediaConfig;

    function broadcastCfg(cfg) {
      const msg = { type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cfg || null };
      try { window.postMessage(msg, '*'); } catch {}
      try {
        document.querySelectorAll('iframe').forEach(f => {
          try { f.contentWindow.postMessage(msg, '*'); } catch {}
        });
      } catch {}
    }

    function getMediaConfig() {
      if (cachedCfg) return resolveMediaConfig(cachedCfg);
      if (window.__agKoRemoteMediaCfg) {
        cachedCfg = normalizeCfg(window.__agKoRemoteMediaCfg);
        if (cachedCfg) return resolveMediaConfig(cachedCfg);
      }
      const local = readLocalCfg();
      if (local) { cachedCfg = local; return resolveMediaConfig(cachedCfg); }
      return null;
    }

    // 최상위 프레임: Electron IPC에서 미디어 서버 URL/토큰/멀티호스트 자동 로드 및 iframe 브로드캐스트
    if (window === window.top && ipc) {
      ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
        const norm = normalizeCfg(cfg);
        if (norm) {
          cachedCfg = norm;
          try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
          broadcastCfg(cachedCfg);
        }
      }).catch(() => {});
    }

    // 최상위 프레임 ↔ 원격 iframe 간 미디어 서버 설정 동기화 (원격 컨트롤 타워·사용량 팝업 공용)
    window.addEventListener('message', ev => {
      if (!ev || !ev.data) return;
      if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG_REQ' && window === window.top && ev.source) {
        const cur = cachedCfg || normalizeCfg(window.__agKoRemoteMediaCfg) || readLocalCfg();
        if (cur) {
          try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cur }, '*'); } catch {}
        } else if (ipc) {
          ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
            const norm = normalizeCfg(cfg);
            if (norm) {
              cachedCfg = norm;
              try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cachedCfg }, '*'); } catch {}
            }
          }).catch(() => {});
        }
      } else if (ev.data.type === 'AG_KO_REMOTE_HOST_REQ' && window === window.top && ev.source) {
        const label = detectSelectedHostLabel(cachedCfg?.hosts);
        try { ev.source.postMessage({ type: 'AG_KO_REMOTE_HOST_CHANGED', name: label }, '*'); } catch {}
      } else if (ev.data.type === 'AG_KO_REMOTE_HOST_CHANGED' && window !== window.top) {
        const nextName = String(ev.data.name || '').trim();
        if (nextName !== syncedTopHostLabel) {
          syncedTopHostLabel = nextName;
          window.__agKoManualSessionHost = '';
        }
      } else if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG' && ev.data.cfg) {
        const norm = normalizeCfg(ev.data.cfg);
        if (norm) {
          cachedCfg = norm;
          try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
        }
      }
    });
    if (window === window.top && isRemoteWeb) {
      let lastTopHost = '';
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const cur = detectSelectedHostLabel(cachedCfg?.hosts);
        if (cur !== lastTopHost) {
          lastTopHost = cur;
          window.__agKoManualSessionHost = '';
          const msg = { type: 'AG_KO_REMOTE_HOST_CHANGED', name: cur };
          try { window.postMessage(msg, '*'); } catch {}
          try { document.querySelectorAll('iframe').forEach(f => { try { f.contentWindow.postMessage(msg, '*'); } catch {} }); } catch {}
        }
      }, 1500);
    }
    if (window !== window.top) {
      const reqCfg = () => {
        try { window.top.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG_REQ' }, '*'); } catch {}
        try { window.top.postMessage({ type: 'AG_KO_REMOTE_HOST_REQ' }, '*'); } catch {}
      };
      reqCfg();
      setTimeout(() => { if (!getMediaConfig() || !syncedTopHostLabel) reqCfg(); }, 800);
      setTimeout(() => { if (!getMediaConfig() || !syncedTopHostLabel) reqCfg(); }, 2500);
    }

    function buildStreamUrl(pathOrName, isFilenameOnly) {
      const cfg = getMediaConfig();
      if (!cfg || !cfg.url) return null;
      const param = isFilenameOnly ? 'name' : 'path';
      let qs = `${param}=${encodeURIComponent(pathOrName)}`;
      if (!isFilenameOnly) {
        const baseName = String(pathOrName || '').split(/[\\/]/).pop() || '';
        if (baseName) qs += `&name=${encodeURIComponent(baseName)}`;
      }
      if (cfg.token) qs += `&token=${encodeURIComponent(cfg.token)}`;
      return `${cfg.url}/stream?${qs}`;
    }

    function normalizeFilePath(raw) {
      let s = String(raw || '').trim();
      if (!s) return '';
      for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(s); i++) {
        try { s = decodeURIComponent(s); } catch { break; }
      }
      if (/^file:\/\//i.test(s)) {
        s = s.replace(/^file:\/\/\/?/i, '');
      }
      if (/^[\\/]+[a-zA-Z]:/.test(s)) s = s.replace(/^[\\/]+/, '');
      s = s.replace(/\//g, '\\');
      return s.replace(/[?#].*$/, '').trim();
    }

    function resolveVideoTarget(target) {
      if (!target || !target.closest) return null;
      if (!target.closest(CHAT_SCOPE)) return null;

      // 1) 클릭된 <video>
      const vid = target.closest('video');
      if (vid) {
        const src = vid.currentSrc || vid.getAttribute('src') || vid.querySelector('source')?.getAttribute('src') || '';
        if (src) return { url: src, label: src.split(/[\\/]/).pop().split('?')[0] || '영상' };
      }

      // 2) 클릭된 링크(<a>) 또는 파일 경로/파일명 텍스트
      const a = target.closest('a[href]');
      if (a) {
        const href = a.getAttribute('href') || a.href || '';
        const text = (a.textContent || '').trim();
        const winPathInHttp = /^https?:\/\/[^/]+(\/[A-Za-z](?::|%3A)[\\/].+)$/i.exec(href);
        if (winPathInHttp && VIDEO_EXT_RE.test(winPathInHttp[1])) {
          const cleanedWin = normalizeFilePath(winPathInHttp[1]);
          const streamUrl = buildStreamUrl(cleanedWin, false);
          if (streamUrl) return { url: streamUrl, label: text || cleanedWin.split(/[\\/]/).pop() || '영상' };
        }
        if (/^https?:\/\//i.test(href) && VIDEO_EXT_RE.test(href)) {
          const isAppOrigin = href.startsWith(location.origin + '/') || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(href);
          if (isAppOrigin) {
            const fname = (href.split('/').pop() || '').split(/[?#]/)[0];
            const streamUrl = fname ? buildStreamUrl(fname, true) : null;
            if (streamUrl) return { url: streamUrl, label: text || fname || '영상' };
          }
          return { url: href, label: text || href.split('/').pop().split('?')[0] || '영상' };
        }
        const cleaned = normalizeFilePath(href);
        if (VIDEO_EXT_RE.test(cleaned)) {
          const isFullPath = /^[a-zA-Z]:[\\/]/.test(cleaned) || cleaned.startsWith('/');
          const streamUrl = buildStreamUrl(cleaned, !isFullPath);
          if (streamUrl) return { url: streamUrl, label: text || cleaned.split(/[\\/]/).pop() || '영상' };
        }
        if (VIDEO_EXT_RE.test(text)) {
          const m = WIN_PATH_VIDEO_RE.exec(text);
          const streamUrl = m ? buildStreamUrl(m[1], false) : buildStreamUrl(text, true);
          if (streamUrl) return { url: streamUrl, label: text.split(/[\\/]/).pop() || text };
        }
      }

      // 3) 버튼/칩 안의 영상 파일명 또는 경로
      const chip = target.closest('button, [role="button"], code');
      if (chip) {
        const raw = (chip.getAttribute('title') || chip.getAttribute('data-path') || chip.textContent || '').trim();
        if (raw && raw.length < 260 && VIDEO_EXT_RE.test(raw)) {
          const m = WIN_PATH_VIDEO_RE.exec(raw);
          const streamUrl = m ? buildStreamUrl(m[1], false) : buildStreamUrl(raw.split(/\s+/).pop(), true);
          if (streamUrl) return { url: streamUrl, label: raw.split(/[\\/]/).pop() || raw };
        }
      }
      return null;
    }

    function injectPlayerStyles() {
      if (document.getElementById('ag-stream-player-style')) return;
      const st = document.createElement('style');
      st.id = 'ag-stream-player-style';
      st.textContent = `
        #ag-stream-modal-bg {
          position: fixed; inset: 0; z-index: 99999;
          background: rgba(6, 9, 15, 0.86); backdrop-filter: blur(6px);
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          padding: 20px;
        }
        #ag-stream-modal-box {
          width: min(92vw, 1080px); max-height: 90vh;
          display: flex; flex-direction: column; gap: 10px;
          background: #0f131b; border: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: 12px; padding: 12px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
        }
        #ag-stream-modal-hdr {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          color: #e2e8f0; font-size: 13px; font-weight: 600;
        }
        #ag-stream-modal-title {
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        #ag-stream-modal-close {
          border: 1px solid rgba(148, 163, 184, 0.3); background: rgba(255, 255, 255, 0.08);
          color: #f8fafc; border-radius: 8px; padding: 4px 12px; cursor: pointer; font-size: 12px;
        }
        #ag-stream-modal-close:hover { background: rgba(255, 255, 255, 0.16); }
        #ag-stream-modal-video {
          width: 100%; max-height: calc(90vh - 68px); background: #000; border-radius: 8px; outline: none;
        }
      `;
      (document.head || document.documentElement).appendChild(st);
    }

    function openStreamPlayer(url, label) {
      injectPlayerStyles();
      const prev = document.getElementById('ag-stream-modal-bg');
      if (prev) prev.remove();

      const bg = document.createElement('div');
      bg.id = 'ag-stream-modal-bg';
      bg.setAttribute('data-ag-ko-skip', '1');

      const box = document.createElement('div');
      box.id = 'ag-stream-modal-box';

      const hdr = document.createElement('div');
      hdr.id = 'ag-stream-modal-hdr';
      const title = document.createElement('span');
      title.id = 'ag-stream-modal-title';
      title.textContent = label || '스트리밍 영상 재생';
      const closeBtn = document.createElement('button');
      closeBtn.id = 'ag-stream-modal-close';
      closeBtn.type = 'button';
      closeBtn.textContent = '닫기';
      hdr.append(title, closeBtn);

      const video = document.createElement('video');
      video.id = 'ag-stream-modal-video';
      video.controls = true;
      video.autoplay = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = url;

      try {
        video.muted = localStorage.getItem(MUTE_KEY) === '1';
        const v = parseFloat(localStorage.getItem(VOL_KEY) || '1');
        if (Number.isFinite(v) && v >= 0 && v <= 1) video.volume = v;
      } catch {}
      video.addEventListener('volumechange', () => {
        try {
          localStorage.setItem(MUTE_KEY, video.muted ? '1' : '0');
          localStorage.setItem(VOL_KEY, String(video.volume));
        } catch {}
      });

      const close = () => {
        try { video.pause(); video.removeAttribute('src'); video.load(); } catch {}
        bg.remove();
        document.removeEventListener('keydown', onKey, true);
      };
      const onKey = ev => { if (ev.key === 'Escape') { ev.preventDefault(); close(); } };
      closeBtn.addEventListener('click', close);
      bg.addEventListener('click', ev => { if (ev.target === bg) close(); });
      document.addEventListener('keydown', onKey, true);

      box.append(hdr, video);
      bg.appendChild(box);
      document.body.appendChild(bg);
      video.play().catch(() => {});
    }

    document.addEventListener('click', ev => {
      if (ev.defaultPrevented || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      if (ev.target && ev.target.closest && ev.target.closest('#ag-stream-modal-bg')) return;
      const hit = resolveVideoTarget(ev.target);
      if (!hit || !hit.url) return;
      ev.preventDefault();
      ev.stopPropagation();
      openStreamPlayer(hit.url, hit.label);
    }, true);
  } catch (e) {
    try { console.warn('[ag-ko] stream player failed', e); } catch {}
  }
})();
