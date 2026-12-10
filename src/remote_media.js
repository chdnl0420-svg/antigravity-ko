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
    function readLocalCfg() {
      try {
        const raw = localStorage.getItem(CFG_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const url = String(parsed?.url || '').trim().replace(/\/+$/, '');
        const token = String(parsed?.token || '').trim();
        return url ? { url, token } : null;
      } catch {
        return null;
      }
    }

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
      if (cachedCfg && cachedCfg.url) return cachedCfg;
      if (window.__agKoRemoteMediaCfg && window.__agKoRemoteMediaCfg.url) {
        cachedCfg = window.__agKoRemoteMediaCfg;
        return cachedCfg;
      }
      const local = readLocalCfg();
      if (local) { cachedCfg = local; return cachedCfg; }
      return null;
    }

    // 최상위 프레임: Electron IPC에서 미디어 서버 URL/토큰 자동 로드 및 iframe 브로드캐스트
    if (window === window.top && ipc) {
      ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
        if (cfg && cfg.url) {
          cachedCfg = { url: String(cfg.url).trim().replace(/\/+$/, ''), token: String(cfg.token || '').trim() };
          try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
          broadcastCfg(cachedCfg);
        }
      }).catch(() => {});
    }

    // 최상위 프레임 ↔ 원격 iframe 간 미디어 서버 설정 동기화 (원격 컨트롤 타워·사용량 팝업 공용)
    window.addEventListener('message', ev => {
      if (!ev || !ev.data) return;
      if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG_REQ' && window === window.top && ev.source) {
        const cur = getMediaConfig();
        if (cur) {
          try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cur }, '*'); } catch {}
        } else if (ipc) {
          ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
            if (cfg && cfg.url) {
              cachedCfg = { url: String(cfg.url).trim().replace(/\/+$/, ''), token: String(cfg.token || '').trim() };
              try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cachedCfg }, '*'); } catch {}
            }
          }).catch(() => {});
        }
      } else if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG' && ev.data.cfg && ev.data.cfg.url) {
        cachedCfg = { url: String(ev.data.cfg.url).trim().replace(/\/+$/, ''), token: String(ev.data.cfg.token || '').trim() };
        try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
      }
    });
    if (window !== window.top) {
      const reqCfg = () => { try { window.top.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG_REQ' }, '*'); } catch {} };
      reqCfg();
      setTimeout(() => { if (!getMediaConfig()) reqCfg(); }, 800);
      setTimeout(() => { if (!getMediaConfig()) reqCfg(); }, 2500);
    }

    function buildStreamUrl(pathOrName, isFilenameOnly) {
      const cfg = getMediaConfig();
      if (!cfg || !cfg.url) return null;
      const param = isFilenameOnly ? 'name' : 'path';
      const qs = `${param}=${encodeURIComponent(pathOrName)}` + (cfg.token ? `&token=${encodeURIComponent(cfg.token)}` : '');
      return `${cfg.url}/stream?${qs}`;
    }

    function normalizeFilePath(raw) {
      let s = String(raw || '').trim();
      if (!s) return '';
      if (/^file:\/\//i.test(s)) {
        try { s = decodeURIComponent(s.replace(/^file:\/\/\/?/i, '')); } catch { s = s.replace(/^file:\/\/\/?/i, ''); }
        if (/^\/[a-zA-Z]:/.test(s)) s = s.slice(1);
        s = s.replace(/\//g, '\\');
      }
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
        const href = a.getAttribute('href') || '';
        const text = (a.textContent || '').trim();
        if (/^https?:\/\//i.test(href) && VIDEO_EXT_RE.test(href)) {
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
