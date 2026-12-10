;/* ==== Antigravity 한글화 패치: 로컬·원격 탭 컴팩트 영상/이미지 미리보기, 시네마 확대 뷰어 & 취소선 제거 ==== */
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
    const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|m4a|flac|aac|opus)(?:[?#].*)?$/i;
    const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp)(?:[?#].*)?$/i;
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

    function saveLocalCfg(url, token) {
      const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
      const cleanToken = String(token || '').trim();
      cachedCfg = cleanUrl ? { url: cleanUrl, token: cleanToken } : null;
      try {
        if (cleanUrl) localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg));
        else localStorage.removeItem(CFG_KEY);
      } catch {}
      if (ipc) {
        try { ipc.invoke('ag-ko-set-remote-media-cfg', cachedCfg || { url: '', token: '' }).catch(() => {}); } catch {}
      }
      broadcastCfg(cachedCfg);
      updateFabBadge();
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

    // 최상위 프레임: Electron IPC에서 저장된 설정 또는 로컬 media-server/config.json 자동 로드
    if (window === window.top && ipc) {
      ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
        if (cfg && cfg.url) {
          cachedCfg = cfg;
          try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch {}
          broadcastCfg(cfg);
          updateFabBadge();
          if (document.body) checkNode(document.body);
        }
      }).catch(() => {});
    }

    // 최상위 프레임 ↔ 원격 iframe 간 미디어 서버 설정 동기화
    window.addEventListener('message', ev => {
      if (!ev || !ev.data) return;
      if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG_REQ' && window === window.top && ev.source) {
        const cur = getMediaConfig();
        if (cur) {
          try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg: cur }, '*'); } catch {}
        } else if (ipc) {
          ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
            if (cfg && cfg.url) {
              cachedCfg = cfg;
              try { ev.source.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG', cfg }, '*'); } catch {}
            }
          }).catch(() => {});
        }
      } else if (ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG') {
        cachedCfg = ev.data.cfg || null;
        if (document.body) checkNode(document.body);
      }
    });
    if (window !== window.top) {
      const reqCfg = () => { try { window.top.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG_REQ' }, '*'); } catch {} };
      reqCfg();
      setTimeout(() => { if (!getMediaConfig()) reqCfg(); }, 800);
      setTimeout(() => { if (!getMediaConfig()) reqCfg(); }, 2500);
    }

    function getSavedMuted() {
      try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
    }
    function setSavedMuted(muted) {
      try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch {}
    }
    function getSavedVolume() {
      try {
        const v = parseFloat(localStorage.getItem(VOL_KEY) || '1');
        return isFinite(v) && v > 0 && v <= 1 ? v : 1;
      } catch { return 1; }
    }
    function setSavedVolume(vol) {
      try { if (isFinite(vol) && vol > 0 && vol <= 1) localStorage.setItem(VOL_KEY, String(vol)); } catch {}
    }
    function applySavedAudio(video) {
      if (!video) return;
      const wantMuted = getSavedMuted();
      const wantVol = getSavedVolume();
      video.dataset.agApplyingAudio = '1';
      try {
        if (!wantMuted) video.removeAttribute('muted');
        video.muted = wantMuted;
        video.volume = wantVol;
      } catch {}
      setTimeout(() => { delete video.dataset.agApplyingAudio; }, 120);
    }

    function buildStreamUrl(pathOrName, isFilenameOnly) {
      const mc = getMediaConfig();
      if (!mc || !mc.url) return null;
      const param = isFilenameOnly ? 'name' : 'path';
      return `${mc.url}/stream?${param}=${encodeURIComponent(pathOrName)}&token=${encodeURIComponent(mc.token || '')}`;
    }

    // 스타일 주입 (TrustedHTML 안전: textContent 사용)
    function injectStyles() {
      if (document.getElementById('ag-ko-remote-media-style')) return;
      const style = document.createElement('style');
      style.id = 'ag-ko-remote-media-style';
      style.textContent = `
        /* 마크다운 물결표(~) 및 UI 취소선 비활성화 */
        del, s, strike, .line-through,
        del *, s *, strike *, .line-through *,
        [style*="line-through"] {
          text-decoration: none !important;
          text-decoration-line: none !important;
        }

        /* 인라인 영상·이미지 감싸는 외부 박스/선택영역을 미리보기 크기에 딱 맞춤 */
        .ag-video-host,
        .ag-media-tight {
          width: fit-content !important;
          max-width: 100% !important;
          min-width: 0 !important;
          align-self: flex-start !important;
        }
        .ag-video-host {
          background: transparent !important;
          border: none !important;
          padding: 0 !important;
          box-shadow: none !important;
        }
        .ag-media-tight-outer {
          display: flex !important;
          flex-direction: column !important;
          align-items: flex-start !important;
          width: fit-content !important;
          max-width: 100% !important;
        }
        .ag-video-card {
          position: relative !important;
          display: inline-block !important;
          width: fit-content !important;
          max-width: min(280px, 100%) !important;
          margin: 6px 0 !important;
          border-radius: 10px !important;
          overflow: hidden !important;
          background: #0b0e14 !important;
          border: 1px solid rgba(255, 255, 255, 0.14) !important;
          line-height: 0 !important;
          pointer-events: auto !important;
          transition: max-width 200ms ease !important;
        }
        .ag-video-card[data-expanded="1"] {
          max-width: min(560px, 100%) !important;
        }
        .ag-video-card > video {
          display: block !important;
          width: auto !important;
          height: auto !important;
          min-width: 110px !important;
          min-height: 110px !important;
          max-width: min(280px, 100%) !important;
          max-height: 190px !important;
          object-fit: contain !important;
          background: #0b0e14 !important;
          transition: max-width 200ms ease, max-height 200ms ease !important;
        }
        .ag-video-card[data-expanded="1"] > video {
          min-width: 200px !important;
          min-height: 180px !important;
          max-width: min(560px, 100%) !important;
          max-height: 380px !important;
        }
        /* PC 원격에서 아직 래핑 전이거나 커스텀 컨테이너 안의 <video>도 로컬 미리보기 크기와 통일 */
        video:where(:not(.ag-video-card video):not(.ag-video-lightbox video):not(.ag-oversize-viewer video):not([data-ag-thumb-tmp="1"])) {
          max-width: min(280px, 100%) !important;
          max-height: 190px !important;
          width: auto !important;
          height: auto !important;
          object-fit: contain !important;
        }
        .ag-video-poster {
          position: absolute !important;
          inset: 0 !important;
          width: 100% !important;
          height: 100% !important;
          object-fit: contain !important;
          background: #0b0e14 !important;
          z-index: 2 !important;
          pointer-events: none !important;
          transition: opacity 160ms ease !important;
        }
        .ag-video-card[data-expanded="1"][data-playing="1"] > .ag-video-poster {
          opacity: 0 !important;
        }
        .ag-video-play-overlay {
          position: absolute !important;
          inset: 0 !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 8px !important;
          border: none !important;
          background: linear-gradient(180deg, rgba(0, 0, 0, 0.08), rgba(0, 0, 0, 0.45)) !important;
          cursor: pointer !important;
          z-index: 3 !important;
        }
        .ag-video-card[data-expanded="1"] > .ag-video-play-overlay {
          display: none !important;
        }
        .ag-video-play-circle {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 54px !important;
          height: 54px !important;
          border-radius: 999px !important;
          background: rgba(15, 23, 42, 0.82) !important;
          color: #ffffff !important;
          border: 1.5px solid rgba(255, 255, 255, 0.35) !important;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5) !important;
        }
        .ag-video-filename {
          max-width: 90%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 11.5px;
          color: rgba(255, 255, 255, 0.88);
          background: rgba(0, 0, 0, 0.58);
          padding: 2px 9px;
          border-radius: 6px;
        }
        .ag-video-topbar {
          position: absolute !important;
          top: 8px !important;
          right: 8px !important;
          display: none !important;
          gap: 6px !important;
          z-index: 4 !important;
        }
        .ag-video-card[data-expanded="1"] > .ag-video-topbar,
        .ag-video-card[data-expanded="1"] > .ag-video-center-btn,
        .ag-video-card[data-expanded="1"] > .ag-video-bottom-bar {
          display: flex !important;
          opacity: 0 !important;
          pointer-events: none !important;
          transition: opacity 180ms ease !important;
        }
        .ag-video-card[data-expanded="1"][data-hud="1"] > .ag-video-topbar,
        .ag-video-card[data-expanded="1"][data-hud="1"] > .ag-video-center-btn,
        .ag-video-card[data-expanded="1"][data-hud="1"] > .ag-video-bottom-bar {
          opacity: 1 !important;
          pointer-events: auto !important;
        }
        .ag-video-center-btn {
          position: absolute !important;
          top: 50% !important;
          left: 50% !important;
          transform: translate(-50%, -50%) !important;
          z-index: 10 !important;
          display: none !important;
          align-items: center !important;
          justify-content: center !important;
          width: 48px !important;
          height: 48px !important;
          border-radius: 999px !important;
          border: 1.5px solid rgba(255, 255, 255, 0.35) !important;
          background: rgba(0, 0, 0, 0.56) !important;
          color: #ffffff !important;
          cursor: pointer !important;
          backdrop-filter: blur(6px);
        }
        .ag-video-center-btn:hover { background: rgba(0, 0, 0, 0.78) !important; }
        .ag-video-bottom-bar {
          position: absolute !important;
          left: 0 !important;
          right: 0 !important;
          bottom: 0 !important;
          z-index: 10 !important;
          display: none !important;
          flex-direction: column !important;
          gap: 3px !important;
          padding: 14px 10px 8px !important;
          background: linear-gradient(0deg, rgba(0, 0, 0, 0.8), transparent) !important;
          line-height: 1.2 !important;
        }
        .ag-video-bottom-row {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 6px !important;
        }
        .ag-video-time {
          color: rgba(255, 255, 255, 0.92) !important;
          font-size: 11.5px !important;
          font-variant-numeric: tabular-nums !important;
        }
        .ag-video-icon-btn {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 30px !important;
          height: 28px !important;
          border: none !important;
          border-radius: 999px !important;
          background: transparent !important;
          color: #ffffff !important;
          cursor: pointer !important;
        }
        .ag-video-icon-btn:hover { background: rgba(255, 255, 255, 0.16) !important; }
        .ag-video-seek {
          width: 100% !important;
          height: 16px !important;
          margin: 0 !important;
          accent-color: #4f8cff !important;
          cursor: pointer !important;
        }
        .ag-video-mini-btn {
          padding: 4px 10px !important;
          border-radius: 999px !important;
          border: 1px solid rgba(255, 255, 255, 0.25) !important;
          background: rgba(15, 23, 42, 0.82) !important;
          color: #ffffff !important;
          font-size: 11.5px !important;
          line-height: 1.3 !important;
          cursor: pointer !important;
          backdrop-filter: blur(6px);
        }

        /* 인라인 이미지 카드 & 대화창 내 일반 이미지 컴팩트 미리보기 (클릭 시 원본 해상도 확대) */
        .ag-img-card {
          display: block !important;
          width: fit-content !important;
          max-width: min(280px, 100%) !important;
          margin: 8px 0 !important;
          border-radius: 10px !important;
          overflow: hidden !important;
          background: #0b0e14 !important;
          border: 1px solid rgba(255, 255, 255, 0.14) !important;
          cursor: zoom-in !important;
        }
        .ag-img-card > img {
          display: block !important;
          max-width: 100% !important;
          max-height: 200px !important;
          object-fit: contain !important;
        }
        [data-markdown-root] img:not(.ag-video-poster),
        [data-testid="agent-response"] img:not(.ag-video-poster),
        [data-testid="user-message-bubble"] img:not(.ag-video-poster) {
          max-width: min(280px, 100%) !important;
          max-height: 200px !important;
          width: auto !important;
          height: auto !important;
          object-fit: contain !important;
          border-radius: 8px !important;
          cursor: zoom-in !important;
        }

        /* 시네마 전체화면 확대·이동 뷰어 (이미지·동영상 공용) */
        .ag-cinema-lightbox {
          position: fixed !important;
          inset: 0 !important;
          z-index: 2147483000 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          overflow: hidden !important;
          background: rgba(0, 0, 0, 0.96) !important;
          user-select: none !important;
        }
        .ag-cinema-stage {
          width: 100% !important;
          height: 100% !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          overflow: hidden !important;
          cursor: grab !important;
        }
        .ag-cinema-stage.ag-grabbing { cursor: grabbing !important; }
        .ag-cinema-stage > img,
        .ag-cinema-stage > video {
          max-width: 96vw !important;
          max-height: 88vh !important;
          object-fit: contain !important;
          transform-origin: center center !important;
          will-change: transform !important;
        }
        .ag-cinema-top {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          right: 0 !important;
          z-index: 2147483002 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          padding: 14px 20px !important;
          background: linear-gradient(180deg, rgba(0,0,0,0.72), transparent) !important;
          transition: opacity 200ms ease !important;
        }
        .ag-cinema-bottom {
          position: fixed !important;
          bottom: 0 !important;
          left: 0 !important;
          right: 0 !important;
          z-index: 2147483002 !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 6px !important;
          padding: 16px 24px 18px !important;
          background: linear-gradient(0deg, rgba(0,0,0,0.82), transparent) !important;
          transition: opacity 200ms ease !important;
        }
        .ag-cinema-center {
          position: fixed !important;
          top: 50% !important;
          left: 50% !important;
          transform: translate(-50%, -50%) !important;
          z-index: 2147483002 !important;
          display: flex !important;
          align-items: center !important;
          gap: 24px !important;
          transition: opacity 200ms ease !important;
        }
        .ag-cinema-hud-hidden {
          opacity: 0 !important;
          pointer-events: none !important;
        }
        .ag-cinema-circle {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          border-radius: 999px !important;
          border: 1px solid rgba(255,255,255,0.25) !important;
          background: rgba(0,0,0,0.52) !important;
          color: #ffffff !important;
          cursor: pointer !important;
          backdrop-filter: blur(8px) !important;
        }
        .ag-cinema-circle:hover { background: rgba(255,255,255,0.16) !important; }
        .ag-cinema-pill {
          display: inline-flex !important;
          align-items: center !important;
          gap: 4px !important;
          padding: 3px 6px !important;
          border-radius: 999px !important;
          border: 1px solid rgba(255,255,255,0.22) !important;
          background: rgba(11,14,20,0.72) !important;
          backdrop-filter: blur(8px) !important;
        }
        .ag-cinema-pill-btn {
          min-width: 30px !important;
          height: 28px !important;
          padding: 0 8px !important;
          border-radius: 999px !important;
          border: none !important;
          background: transparent !important;
          color: #ffffff !important;
          font-size: 12.5px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
        }
        .ag-cinema-pill-btn:hover { background: rgba(255,255,255,0.14) !important; }
        .ag-cinema-seek {
          width: 100% !important;
          accent-color: #4f8cff !important;
          cursor: pointer !important;
        }
        .ag-cinema-bottom-row {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          color: #ffffff !important;
          font-size: 12.5px !important;
          font-variant-numeric: tabular-nums !important;
        }

        /* 원격 미디어 서버 설정 버튼 & 모달 (최상위 프레임 전용, Hide snow 버튼 위로 배치) */
        .ag-media-cfg-fab {
          position: fixed !important;
          right: 16px !important;
          bottom: 54px !important;
          z-index: 2147482000 !important;
          padding: 5px 11px !important;
          border-radius: 999px !important;
          border: 1px solid rgba(255,255,255,0.22) !important;
          background: rgba(15,23,42,0.82) !important;
          color: rgba(255,255,255,0.88) !important;
          font-size: 11.5px !important;
          cursor: pointer !important;
          opacity: 0.72 !important;
          transition: opacity 160ms ease !important;
        }
        .ag-media-cfg-fab:hover { opacity: 1 !important; color: #ffffff !important; }
        .ag-media-cfg-modal {
          position: fixed !important;
          inset: 0 !important;
          z-index: 2147483100 !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          background: rgba(0,0,0,0.68) !important;
        }
        .ag-media-cfg-card {
          width: min(420px, 92vw) !important;
          padding: 18px 20px !important;
          border-radius: 14px !important;
          background: #131823 !important;
          border: 1px solid rgba(255,255,255,0.16) !important;
          color: #ffffff !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 10px !important;
          font-family: system-ui, -apple-system, sans-serif !important;
        }
        .ag-media-cfg-input {
          width: 100% !important;
          box-sizing: border-box !important;
          padding: 8px 10px !important;
          border-radius: 8px !important;
          border: 1px solid rgba(255,255,255,0.2) !important;
          background: #0b0e14 !important;
          color: #ffffff !important;
          font-size: 13px !important;
        }
        .ag-pen-editor {
          position: fixed !important;
          inset: 0 !important;
          z-index: 2147483050 !important;
          display: flex !important;
          flex-direction: column !important;
          background: rgba(5, 8, 15, 0.96) !important;
          user-select: none !important;
        }
        .ag-pen-top {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          padding: 12px 16px !important;
          gap: 8px !important;
          background: linear-gradient(180deg, rgba(0,0,0,0.75), transparent) !important;
        }
        .ag-pen-top-right {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
        }
        .ag-pen-btn {
          height: 34px !important;
          padding: 0 14px !important;
          border-radius: 999px !important;
          border: 1px solid rgba(255,255,255,0.22) !important;
          background: rgba(255,255,255,0.12) !important;
          color: #ffffff !important;
          font-size: 13px !important;
          font-weight: 500 !important;
          cursor: pointer !important;
        }
        .ag-pen-btn:hover { background: rgba(255,255,255,0.22) !important; }
        .ag-pen-btn.primary {
          border-color: rgba(96,165,250,0.6) !important;
          background: #2563eb !important;
        }
        .ag-pen-btn.primary:hover { background: #1d4ed8 !important; }
        .ag-pen-stage {
          flex: 1 1 auto !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          overflow: hidden !important;
          padding: 8px 16px !important;
        }
        .ag-pen-canvas {
          max-width: 96vw !important;
          max-height: calc(100vh - 140px) !important;
          width: auto !important;
          height: auto !important;
          border-radius: 8px !important;
          box-shadow: 0 12px 40px rgba(0,0,0,0.6) !important;
          cursor: crosshair !important;
          touch-action: none !important;
        }
        .ag-pen-bar {
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          justify-content: center !important;
          gap: 10px !important;
          padding: 10px 16px 20px !important;
          background: linear-gradient(0deg, rgba(0,0,0,0.84), transparent) !important;
        }
        .ag-pen-row {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          flex-wrap: wrap !important;
          gap: 10px !important;
        }
        .ag-pen-group {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          padding: 6px 12px !important;
          border-radius: 999px !important;
          background: rgba(255,255,255,0.1) !important;
          border: 1px solid rgba(255,255,255,0.18) !important;
        }
        .ag-pen-color {
          width: 24px !important;
          height: 24px !important;
          border-radius: 50% !important;
          border: 2px solid rgba(255,255,255,0.35) !important;
          cursor: pointer !important;
          padding: 0 !important;
        }
        .ag-pen-color.active {
          border-color: #ffffff !important;
          transform: scale(1.18) !important;
          box-shadow: 0 0 0 2px rgba(59,130,246,0.9) !important;
        }
        .ag-pen-size {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 30px !important;
          height: 28px !important;
          border-radius: 999px !important;
          border: 1px solid transparent !important;
          background: transparent !important;
          cursor: pointer !important;
          padding: 0 !important;
        }
        .ag-pen-size.active {
          background: rgba(59,130,246,0.35) !important;
          border-color: rgba(96,165,250,0.8) !important;
        }
        .ag-pen-size-dot {
          border-radius: 50% !important;
          background: #ffffff !important;
          display: block !important;
        }
        .ag-audio-card {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          width: min(420px, 100%) !important;
          max-width: 100% !important;
          height: 32px !important;
          min-height: 32px !important;
          margin: 4px 0 !important;
          padding: 3px 10px 3px 5px !important;
          border-radius: 999px !important;
          background: #111622 !important;
          border: 1px solid rgba(148, 163, 184, 0.22) !important;
          box-sizing: border-box !important;
        }
        .ag-audio-card > audio { display: none !important; }
        .ag-audio-play-btn {
          flex-shrink: 0 !important;
          width: 24px !important;
          height: 24px !important;
          border-radius: 999px !important;
          border: none !important;
          padding: 0 !important;
          background: #2563eb !important;
          color: #ffffff !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          cursor: pointer !important;
        }
        .ag-audio-play-btn:hover { background: #1d4ed8 !important; }
        .ag-audio-title {
          flex: 0 1 auto !important;
          max-width: 110px !important;
          color: #e2e8f0 !important;
          font-size: 11px !important;
          font-weight: 500 !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
        }
        .ag-audio-status {
          display: none !important;
          flex-shrink: 0 !important;
          font-size: 10.5px !important;
          color: #94a3b8 !important;
          white-space: nowrap !important;
        }
        .ag-audio-card[data-state="loading"] .ag-audio-status { display: inline !important; color: #60a5fa !important; }
        .ag-audio-card[data-state="error"] .ag-audio-status { display: inline !important; color: #f87171 !important; }
        .ag-audio-seek {
          flex: 1 1 auto !important;
          min-width: 60px !important;
          height: 12px !important;
          margin: 0 !important;
          accent-color: #4f8cff !important;
          cursor: pointer !important;
        }
        .ag-audio-time {
          flex-shrink: 0 !important;
          color: rgba(255, 255, 255, 0.85) !important;
          font-size: 11px !important;
          font-variant-numeric: tabular-nums !important;
          white-space: nowrap !important;
        }
        .ag-audio-mute-btn {
          flex-shrink: 0 !important;
          width: 22px !important;
          height: 22px !important;
          padding: 0 !important;
          border: none !important;
          border-radius: 999px !important;
          background: transparent !important;
          color: rgba(255, 255, 255, 0.85) !important;
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          cursor: pointer !important;
        }
        .ag-audio-mute-btn:hover { background: rgba(255, 255, 255, 0.1) !important; }
      `;
      (document.head || document.documentElement).appendChild(style);
    }

    function makeSvg(pathD, size) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('width', String(size || 20));
      svg.setAttribute('height', String(size || 20));
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'currentColor');
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', pathD);
      svg.appendChild(p);
      return svg;
    }

    const ICON_PLAY = 'M8 5v14l11-7z';
    const ICON_PAUSE = 'M6 19h4V5H6v14zm8-14v14h4V5h-4z';
    const ICON_REPLAY = 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z';
    const ICON_CLOSE = 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z';
    const ICON_VOL_ON = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z';
    const ICON_VOL_OFF = 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z';
    const ICON_FULLSCREEN = 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z';

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) return '0:00';
      const s = Math.floor(sec);
      const m = Math.floor(s / 60);
      const r = s % 60;
      return m + ':' + (r < 10 ? '0' : '') + r;
    }

    // 미디어 서버 외 로컬 <video>용 순차(단일 디코더) 캔버스 섬네일 추출 큐
    const thumbQueue = [];
    let thumbBusy = false;
    function enqueueClientThumb(srcUrl, onThumb) {
      if (!srcUrl || !onThumb) return;
      thumbQueue.push({ srcUrl, onThumb });
      if (!thumbBusy) drainThumbQueue();
    }
    function drainThumbQueue() {
      if (thumbBusy || !thumbQueue.length) return;
      thumbBusy = true;
      const item = thumbQueue.shift();
      const tmp = document.createElement('video');
      tmp.muted = true;
      tmp.playsInline = true;
      tmp.preload = 'metadata';
      let done = false;
      const finish = dataUrl => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { tmp.pause(); tmp.removeAttribute('src'); tmp.load(); } catch {}
        if (dataUrl) { try { item.onThumb(dataUrl); } catch {} }
        thumbBusy = false;
        setTimeout(drainThumbQueue, 60);
      };
      const timer = setTimeout(() => finish(''), 4500);
      tmp.addEventListener('error', () => finish(''), { once: true });
      tmp.addEventListener('loadeddata', () => {
        try {
          if (tmp.duration > 0.4) tmp.currentTime = 0.3;
          else capture();
        } catch { capture(); }
      }, { once: true });
      const capture = () => {
        try {
          const w = tmp.videoWidth || 0, h = tmp.videoHeight || 0;
          if (!w || !h) return finish('');
          const scale = Math.min(1, 480 / Math.max(w, h));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * scale));
          c.height = Math.max(1, Math.round(h * scale));
          c.getContext('2d').drawImage(tmp, 0, 0, c.width, c.height);
          finish(c.toDataURL('image/jpeg', 0.72));
        } catch { finish(''); }
      };
      tmp.addEventListener('seeked', capture, { once: true });
      tmp.src = item.srcUrl;
    }

    let activeCard = null;
    function getVideoSourceUrl(video) {
      if (!video) return '';
      if (video.dataset.agSrc) return video.dataset.agSrc;
      const attr = video.getAttribute('src');
      if (attr) return attr;
      const srcEl = video.querySelector && video.querySelector('source[src]');
      if (srcEl) return srcEl.getAttribute('src') || '';
      return video.currentSrc || '';
    }

    function releaseVideoDecoder(card, video, saveTime) {
      if (!video) return;
      const srcUrl = getVideoSourceUrl(video);
      if (srcUrl && !video.dataset.agSrc) video.dataset.agSrc = srcUrl;
      if (saveTime) {
        try {
          if (!video.ended && video.currentTime > 0.5 && (!video.duration || video.currentTime < video.duration - 0.5)) {
            video.dataset.agResumeTime = String(video.currentTime);
          } else {
            delete video.dataset.agResumeTime;
          }
        } catch {}
      }
      try { video.pause(); } catch {}
      video.controls = false;
      if (card) {
        card.setAttribute('data-expanded', '0');
        card.setAttribute('data-playing', '0');
        card.setAttribute('data-hud', '0');
      }
      if (video.dataset.agSrc) {
        video.removeAttribute('src');
        if (video.querySelectorAll) video.querySelectorAll('source').forEach(s => s.remove());
        try { video.load(); } catch {}
      }
    }

    function pauseAllVideos(exceptVideo) {
      document.querySelectorAll('video').forEach(v => {
        if (v !== exceptVideo && !v.paused) {
          try { v.pause(); } catch {}
        }
      });
    }

    function reloadAndPlay(video) {
      if (!video) return;
      const srcUrl = getVideoSourceUrl(video);
      if (!srcUrl) return;
      video.dataset.agSrc = srcUrl;
      let resumeAt = 0;
      if (video.dataset.agResumeTime) {
        resumeAt = parseFloat(video.dataset.agResumeTime) || 0;
        delete video.dataset.agResumeTime;
      } else if (!video.ended && video.currentTime > 0.5 && (!video.duration || video.currentTime < video.duration - 0.5)) {
        resumeAt = video.currentTime;
      }
      video.preload = 'auto';
      video.src = srcUrl;
      try { video.load(); } catch {}
      const startPlay = () => {
        applySavedAudio(video);
        if (resumeAt > 0.2) { try { video.currentTime = resumeAt; } catch {} }
        const p = video.play();
        if (p && typeof p.catch === 'function') {
          p.catch(err => {
            // AbortError(로드 경합)는 음소거하지 않고 재시도, NotAllowedError만 임시 음소거(사용자 설정 덮어쓰기 금지)
            if (err && err.name === 'NotAllowedError') {
              video.dataset.agApplyingAudio = '1';
              video.muted = true;
              setTimeout(() => { delete video.dataset.agApplyingAudio; }, 120);
              video.play().catch(() => {});
            } else {
              setTimeout(() => {
                applySavedAudio(video);
                video.play().catch(() => {});
              }, 120);
            }
          });
        }
      };
      if (resumeAt > 0.2) video.addEventListener('loadedmetadata', startPlay, { once: true });
      else startPlay();
    }

    function setExpanded(card, video, expanded, showCollapseBriefly) {
      if (expanded) {
        if (activeCard && activeCard !== card) {
          releaseVideoDecoder(activeCard, activeCard.querySelector('video'), false);
        }
        pauseAllVideos(video);
        activeCard = card;
        card.setAttribute('data-expanded', '1');
        video.controls = false;
        applySavedAudio(video);
        if (showCollapseBriefly) showCollapseBriefly(true);

        const needLoad = !video.getAttribute('src') || Boolean(video.error) || video.readyState === 0;
        if (needLoad) {
          reloadAndPlay(video);
        } else {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => reloadAndPlay(video));
        }
      } else {
        if (activeCard === card) activeCard = null;
        releaseVideoDecoder(card, video, false);
      }
    }

    // 휠 줌 · 마우스 드래그 이동 · 더블클릭 확대 공용 엔진
    function attachDesktopZoomPan(stage, mediaEl, zoomLabel, zoomInBtn, zoomOutBtn, onSingleClick) {
      let scale = 1, tx = 0, ty = 0;
      const MIN_S = 1, MAX_S = 8;

      const clampPan = () => {
        if (scale <= 1.01) { scale = 1; tx = 0; ty = 0; return; }
        const bw = stage.clientWidth || window.innerWidth;
        const bh = stage.clientHeight || window.innerHeight;
        const iw = mediaEl.offsetWidth || bw;
        const ih = mediaEl.offsetHeight || bh;
        const maxX = Math.max(0, (iw * scale - bw) / 2 + 32);
        const maxY = Math.max(0, (ih * scale - bh) / 2 + 32);
        tx = Math.max(-maxX, Math.min(maxX, tx));
        ty = Math.max(-maxY, Math.min(maxY, ty));
      };

      const apply = smooth => {
        clampPan();
        mediaEl.style.transition = smooth ? 'transform 160ms ease-out' : 'none';
        mediaEl.style.transform = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
        zoomLabel.textContent = Math.round(scale * 100) + '%';
        zoomLabel.style.color = scale > 1.03 ? '#7cb3ff' : '#ffffff';
      };

      const zoomTo = (next, ax, ay, smooth) => {
        const clamped = Math.max(MIN_S, Math.min(MAX_S, next));
        if (clamped <= 1.01) { scale = 1; tx = 0; ty = 0; apply(smooth); return; }
        const rect = stage.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = (ax != null ? ax : cx) - cx;
        const dy = (ay != null ? ay : cy) - cy;
        const ratio = clamped / scale;
        tx = dx - (dx - tx) * ratio;
        ty = dy - (dy - ty) * ratio;
        scale = clamped;
        apply(smooth);
      };

      zoomInBtn.addEventListener('click', ev => { ev.stopPropagation(); zoomTo(scale * 1.4, null, null, true); });
      zoomOutBtn.addEventListener('click', ev => { ev.stopPropagation(); zoomTo(scale / 1.4, null, null, true); });
      zoomLabel.addEventListener('click', ev => { ev.stopPropagation(); zoomTo(1, null, null, true); });

      let dragging = false, moved = false, lastX = 0, lastY = 0;
      stage.addEventListener('mousedown', ev => {
        if (ev.button !== 0) return;
        dragging = true; moved = false; lastX = ev.clientX; lastY = ev.clientY;
        if (scale > 1.01) stage.classList.add('ag-grabbing');
      });
      const onMove = ev => {
        if (!dragging) return;
        const dx = ev.clientX - lastX, dy = ev.clientY - lastY;
        if (Math.hypot(dx, dy) > 4) moved = true;
        if (scale > 1.01) {
          tx += dx; ty += dy; lastX = ev.clientX; lastY = ev.clientY;
          apply(false);
        }
      };
      const onUp = () => {
        dragging = false;
        stage.classList.remove('ag-grabbing');
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);

      stage.addEventListener('wheel', ev => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.22 : 0.82;
        zoomTo(scale * factor, ev.clientX, ev.clientY, false);
      }, { passive: false });

      stage.addEventListener('dblclick', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        zoomTo(scale > 1.2 ? 1 : 2.6, ev.clientX, ev.clientY, true);
      });

      stage.addEventListener('click', ev => {
        if (moved) { moved = false; return; }
        if (onSingleClick) onSingleClick(ev, scale);
      });

      return {
        destroy: () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          mediaEl.style.transition = '';
          mediaEl.style.transform = '';
        }
      };
    }

    function openVideoCinema(card, video, showCollapseBriefly) {
      if (!card || !video) return;
      const prev = document.querySelector('.ag-cinema-lightbox');
      if (prev) { if (typeof prev.__agClose === 'function') prev.__agClose(); else prev.remove(); }

      const wasPlaying = !video.paused && !video.ended;
      const savedTime = isFinite(video.currentTime) ? video.currentTime : 0;

      const box = document.createElement('div');
      box.className = 'ag-cinema-lightbox';
      box.setAttribute('data-ag-ko-skip', '1');

      const stage = document.createElement('div');
      stage.className = 'ag-cinema-stage';

      const placeholder = document.createComment('ag-video-ph');
      card.insertBefore(placeholder, video);
      const prevControls = video.controls;
      video.controls = false;
      stage.appendChild(video);

      // Top bar
      const topBar = document.createElement('div');
      topBar.className = 'ag-cinema-top';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ag-cinema-circle';
      closeBtn.style.width = '38px';
      closeBtn.style.height = '38px';
      closeBtn.appendChild(makeSvg(ICON_CLOSE, 20));

      const zoomPill = document.createElement('div');
      zoomPill.className = 'ag-cinema-pill';
      const zoomOutBtn = document.createElement('button');
      zoomOutBtn.type = 'button'; zoomOutBtn.className = 'ag-cinema-pill-btn'; zoomOutBtn.textContent = '−';
      const zoomLabel = document.createElement('button');
      zoomLabel.type = 'button'; zoomLabel.className = 'ag-cinema-pill-btn'; zoomLabel.textContent = '100%';
      const zoomInBtn = document.createElement('button');
      zoomInBtn.type = 'button'; zoomInBtn.className = 'ag-cinema-pill-btn'; zoomInBtn.textContent = '+';
      zoomPill.append(zoomOutBtn, zoomLabel, zoomInBtn);
      topBar.append(closeBtn, zoomPill);

      // Center controls (-5s · Play/Pause · +5s)
      const centerBar = document.createElement('div');
      centerBar.className = 'ag-cinema-center';
      const back5Btn = document.createElement('button');
      back5Btn.type = 'button'; back5Btn.className = 'ag-cinema-circle';
      back5Btn.style.width = '46px'; back5Btn.style.height = '46px'; back5Btn.style.fontSize = '12px'; back5Btn.style.fontWeight = '700';
      back5Btn.textContent = '-5s';

      const playBtn = document.createElement('button');
      playBtn.type = 'button'; playBtn.className = 'ag-cinema-circle';
      playBtn.style.width = '62px'; playBtn.style.height = '62px';

      const fwd5Btn = document.createElement('button');
      fwd5Btn.type = 'button'; fwd5Btn.className = 'ag-cinema-circle';
      fwd5Btn.style.width = '46px'; fwd5Btn.style.height = '46px'; fwd5Btn.style.fontSize = '12px'; fwd5Btn.style.fontWeight = '700';
      fwd5Btn.textContent = '+5s';
      centerBar.append(back5Btn, playBtn, fwd5Btn);

      // Bottom bar (Seekbar + Time + Mute)
      const bottomBar = document.createElement('div');
      bottomBar.className = 'ag-cinema-bottom';
      const seekInput = document.createElement('input');
      seekInput.type = 'range'; seekInput.className = 'ag-cinema-seek';
      seekInput.min = '0'; seekInput.max = '1000'; seekInput.value = '0';
      const bottomRow = document.createElement('div');
      bottomRow.className = 'ag-cinema-bottom-row';
      const timeLabel = document.createElement('span');
      const muteBtn = document.createElement('button');
      muteBtn.type = 'button'; muteBtn.className = 'ag-cinema-pill-btn';
      bottomRow.append(timeLabel, muteBtn);
      bottomBar.append(seekInput, bottomRow);

      [topBar, centerBar, bottomBar].forEach(el => el.addEventListener('click', ev => ev.stopPropagation()));
      box.append(stage, topBar, centerBar, bottomBar);

      let hudTimer = null, draggingSeek = false;
      const setHudVisible = vis => {
        [topBar, centerBar, bottomBar].forEach(el => el.classList.toggle('ag-cinema-hud-hidden', !vis));
        if (hudTimer) { clearTimeout(hudTimer); hudTimer = null; }
        if (vis && !video.paused && !draggingSeek) {
          hudTimer = setTimeout(() => {
            if (!video.paused && !draggingSeek) setHudVisible(false);
          }, 2600);
        }
      };

      const renderBtnIcon = (btn, iconD, size) => {
        while (btn.firstChild) btn.removeChild(btn.firstChild);
        btn.appendChild(makeSvg(iconD, size));
      };

      const syncUi = () => {
        const isEnded = video.ended || (video.duration > 0 && video.currentTime >= video.duration - 0.15);
        renderBtnIcon(playBtn, isEnded ? ICON_REPLAY : (video.paused ? ICON_PLAY : ICON_PAUSE), 30);
        renderBtnIcon(muteBtn, (video.muted || video.volume === 0) ? ICON_VOL_OFF : ICON_VOL_ON, 20);
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        timeLabel.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(dur)}`;
        if (!draggingSeek && dur > 0) {
          seekInput.value = String(Math.round((video.currentTime / dur) * 1000));
        }
      };

      const togglePlay = () => {
        if (video.paused || video.ended) {
          if (video.ended || (video.duration > 0 && video.currentTime >= video.duration - 0.25)) {
            try { video.currentTime = 0; } catch {}
          }
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => reloadAndPlay(video));
        } else {
          try { video.pause(); } catch {}
        }
        syncUi();
        setHudVisible(true);
      };

      const seekRel = delta => {
        const dur = isFinite(video.duration) ? video.duration : 0;
        const next = Math.max(0, Math.min(dur || 99999, (video.currentTime || 0) + delta));
        try { video.currentTime = next; } catch {}
        syncUi();
        setHudVisible(true);
      };

      playBtn.addEventListener('click', togglePlay);
      back5Btn.addEventListener('click', () => seekRel(-5));
      fwd5Btn.addEventListener('click', () => seekRel(5));
      muteBtn.addEventListener('click', () => {
        const nextMuted = !(video.muted || video.volume === 0);
        video.muted = nextMuted;
        if (!nextMuted && video.volume === 0) video.volume = 1;
        setSavedMuted(nextMuted);
        syncUi();
      });

      seekInput.addEventListener('input', () => {
        draggingSeek = true;
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (dur > 0) timeLabel.textContent = `${fmtTime((Number(seekInput.value) / 1000) * dur)} / ${fmtTime(dur)}`;
      });
      seekInput.addEventListener('change', () => {
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (dur > 0) { try { video.currentTime = (Number(seekInput.value) / 1000) * dur; } catch {} }
        draggingSeek = false;
        syncUi();
        setHudVisible(true);
      });

      const zoomCtrl = attachDesktopZoomPan(stage, video, zoomLabel, zoomInBtn, zoomOutBtn, () => {
        const hidden = topBar.classList.contains('ag-cinema-hud-hidden');
        setHudVisible(hidden);
      });

      const onKey = ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); closeCinema(); }
        else if (ev.key === ' ') { ev.preventDefault(); togglePlay(); }
        else if (ev.key === 'ArrowLeft') { ev.preventDefault(); seekRel(-5); }
        else if (ev.key === 'ArrowRight') { ev.preventDefault(); seekRel(5); }
        else if (ev.key === 'm' || ev.key === 'M') { ev.preventDefault(); muteBtn.click(); }
      };
      window.addEventListener('keydown', onKey, true);

      const onEnded = () => { syncUi(); setHudVisible(true); };
      video.addEventListener('timeupdate', syncUi);
      video.addEventListener('play', syncUi);
      video.addEventListener('pause', syncUi);
      video.addEventListener('ended', onEnded);
      video.addEventListener('volumechange', syncUi);

      const closeCinema = () => {
        const wasPlayingClose = !video.paused && !video.ended;
        const savedCloseTime = isFinite(video.currentTime) ? video.currentTime : 0;
        if (hudTimer) clearTimeout(hudTimer);
        window.removeEventListener('keydown', onKey, true);
        video.removeEventListener('timeupdate', syncUi);
        video.removeEventListener('play', syncUi);
        video.removeEventListener('pause', syncUi);
        video.removeEventListener('ended', onEnded);
        video.removeEventListener('volumechange', syncUi);
        zoomCtrl.destroy();
        video.controls = prevControls;
        if (placeholder.parentNode) {
          placeholder.parentNode.insertBefore(video, placeholder);
          placeholder.remove();
        } else if (card.isConnected) {
          card.insertBefore(video, card.firstChild);
        }
        box.remove();
        if (savedCloseTime > 0 && Math.abs((video.currentTime || 0) - savedCloseTime) > 0.3) {
          try { video.currentTime = savedCloseTime; } catch {}
        }
        if (wasPlayingClose) {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
        if (showCollapseBriefly) showCollapseBriefly(!wasPlayingClose);
      };

      closeBtn.addEventListener('click', closeCinema);
      box.addEventListener('mousemove', () => {
        if (topBar.classList.contains('ag-cinema-hud-hidden')) setHudVisible(true);
      });

      document.body.appendChild(box);
      if (savedTime > 0 && Math.abs((video.currentTime || 0) - savedTime) > 0.3) {
        try { video.currentTime = savedTime; } catch {}
      }
      if (wasPlaying) {
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      syncUi();
      setHudVisible(true);
      box.__agClose = closeCinema;
    }

    function openImageCinema(src, label) {
      const prev = document.querySelector('.ag-cinema-lightbox');
      if (prev) { if (typeof prev.__agClose === 'function') prev.__agClose(); else prev.remove(); }

      const box = document.createElement('div');
      box.className = 'ag-cinema-lightbox';
      box.setAttribute('data-ag-ko-skip', '1');

      const stage = document.createElement('div');
      stage.className = 'ag-cinema-stage';
      const img = document.createElement('img');
      img.src = src;
      img.alt = label || '';
      img.draggable = false;
      stage.appendChild(img);

      const topBar = document.createElement('div');
      topBar.className = 'ag-cinema-top';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button'; closeBtn.className = 'ag-cinema-circle';
      closeBtn.style.width = '38px'; closeBtn.style.height = '38px';
      closeBtn.appendChild(makeSvg(ICON_CLOSE, 20));

      const zoomPill = document.createElement('div');
      zoomPill.className = 'ag-cinema-pill';
      const zoomOutBtn = document.createElement('button');
      zoomOutBtn.type = 'button'; zoomOutBtn.className = 'ag-cinema-pill-btn'; zoomOutBtn.textContent = '−';
      const zoomLabel = document.createElement('button');
      zoomLabel.type = 'button'; zoomLabel.className = 'ag-cinema-pill-btn'; zoomLabel.textContent = '100%';
      const zoomInBtn = document.createElement('button');
      zoomInBtn.type = 'button'; zoomInBtn.className = 'ag-cinema-pill-btn'; zoomInBtn.textContent = '+';
      const editBtn = document.createElement('button');
      editBtn.type = 'button'; editBtn.className = 'ag-cinema-pill-btn'; editBtn.textContent = '편집';
      zoomPill.append(zoomOutBtn, zoomLabel, zoomInBtn, editBtn);
      topBar.append(closeBtn, zoomPill);
      topBar.addEventListener('click', ev => ev.stopPropagation());

      box.append(stage, topBar);

      const closeImg = () => {
        window.removeEventListener('keydown', onKey, true);
        zoomCtrl.destroy();
        box.remove();
      };
      const onKey = ev => { if (ev.key === 'Escape') { ev.preventDefault(); closeImg(); } };
      window.addEventListener('keydown', onKey, true);
      closeBtn.addEventListener('click', closeImg);
      editBtn.addEventListener('click', () => {
        closeImg();
        openImagePenEditor(src, { removeBtn: null });
      });

      const zoomCtrl = attachDesktopZoomPan(stage, img, zoomLabel, zoomInBtn, zoomOutBtn, (ev, scale) => {
        if (scale <= 1.01 && ev.target === stage) closeImg();
      });

      box.__agClose = closeImg;
      document.body.appendChild(box);
    }

    function isRealContentImg(img) {
      if (!img || img.tagName !== 'IMG') return false;
      if (img.classList.contains('ag-video-poster')) return false;
      if (img.closest('a, button, [role="button"], code, pre, h1, h2, h3, h4, h5, h6')) return false;
      const src = String(img.currentSrc || img.getAttribute('src') || '');
      if (/^data:image\/svg|\.svg(?:[?#]|$)/i.test(src)) return false;
      const w = img.naturalWidth || img.clientWidth || 0;
      const h = img.naturalHeight || img.clientHeight || 0;
      if (w > 0 && w < 64) return false;
      if (h > 0 && h < 64) return false;
      return w >= 64 && h >= 64;
    }

    function shrinkMediaContainers(mediaRoot) {
      if (!mediaRoot) return;
      if (mediaRoot.tagName === 'IMG' && !isRealContentImg(mediaRoot)) return;
      let cur = mediaRoot.parentElement;
      for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
        if (cur.matches && (cur.matches(CHAT_SCOPE) || cur.matches('a, button, [role="button"], span, code, pre, p, li, ul, ol, article, section, main'))) break;
        if (cur.tagName !== 'DIV' && cur.tagName !== 'FIGURE') break;
        const mediaCount = cur.querySelectorAll('.ag-video-card, .ag-img-card, video:not(.ag-video-card video)').length +
          [...cur.querySelectorAll('img:not(.ag-video-poster):not(.ag-img-card img)')].filter(isRealContentImg).length;
        if (mediaCount !== 1) break;
        // 긴 본문 문단이 같이 들어있는 상위 컨테이너는 건드리지 않음 (짧은 캡션만 허용)
        const txt = (cur.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length > 100) break;
        cur.classList.add('ag-media-tight');
        if (depth >= 1) cur.classList.add('ag-media-tight-outer');
        cur = cur.parentElement;
      }
    }

    function handleChatImg(img) {
      if (!img || img.classList.contains('ag-video-poster') || !img.closest(CHAT_SCOPE)) return;
      if (img.closest('a, button, [role="button"], code, pre')) return;
      if (img.complete) {
        if (isRealContentImg(img)) shrinkMediaContainers(img);
      } else if (img.getAttribute('data-ag-img-wait') !== '1') {
        img.setAttribute('data-ag-img-wait', '1');
        img.addEventListener('load', () => {
          if (isRealContentImg(img)) shrinkMediaContainers(img);
        }, { once: true });
      }
    }

    function hideOrigPlayOverlays(card) {
      shrinkMediaContainers(card);
      let cur = card.parentElement;
      for (let depth = 0; depth < 3 && cur && cur !== document.body; depth++) {
        if (depth <= 1 && !cur.matches(CHAT_SCOPE) && cur.tagName !== 'P' && cur.tagName !== 'LI') {
          const textOnly = (cur.textContent || '').trim();
          if (!textOnly || cur.querySelectorAll('video').length === 1) {
            cur.classList.add('ag-video-host');
          }
        }
        for (const sib of cur.children) {
          if (sib === card || sib.contains(card) || sib.classList?.contains('ag-video-card')) continue;
          const cs = getComputedStyle(sib);
          const cls = String(sib.className || '');
          const isOverlay = cs.position === 'absolute' || cls.includes('inset-0') || cls.includes('pointer-events-none');
          if (!isOverlay) continue;
          const r = sib.getBoundingClientRect();
          const hasSvg = Boolean(sib.querySelector && sib.querySelector('svg'));
          if (hasSvg && (cls.includes('inset-0') || cls.includes('items-center') || cls.includes('justify-center') || r.width >= 32)) {
            sib.style.setProperty('display', 'none', 'important');
          }
        }
        cur = cur.parentElement;
      }
    }

    function enhanceVideo(video, displayLabel) {
      if (!video || video.getAttribute('data-ag-inline-video') === '1' || video.getAttribute('data-ag-thumb-tmp') === '1') return;
      if (video.closest('.ag-video-card, .ag-video-lightbox, .ag-oversize-viewer, [data-ag-spinner-replaced="1"]')) return;
      const parent = video.parentNode;
      if (!parent) return;
      video.setAttribute('data-ag-inline-video', '1');
      video.playsInline = true;
      if (!video.dataset.agSrc && (!video.preload || video.preload === 'none')) video.preload = 'metadata';
      video.controls = false;

      video.addEventListener('loadedmetadata', () => {
        if (!video.poster && video.currentTime === 0 && video.duration > 0.2) {
          try { video.currentTime = 0.1; } catch {}
        }
      }, { once: true });

      const card = document.createElement('div');
      card.className = 'ag-video-card';
      card.setAttribute('data-expanded', '0');
      card.setAttribute('data-playing', '0');
      card.setAttribute('data-hud', '0');
      card.setAttribute('data-ag-ko-skip', '1');
      parent.insertBefore(card, video);
      card.appendChild(video);

      // 작을 때(접힘)와 클 때(재생 전) 모두 실제 영상 섬네일 표시
      const posterImg = document.createElement('img');
      posterImg.className = 'ag-video-poster';
      posterImg.alt = '';
      posterImg.loading = 'lazy';
      posterImg.decoding = 'async';
      posterImg.style.display = 'none';
      const rawSrcForThumb = getVideoSourceUrl(video);
      const serverThumb = /\/stream\?/i.test(rawSrcForThumb) ? rawSrcForThumb.replace(/\/stream\?/i, '/thumb?') : '';
      const applyPoster = url => {
        if (!url) return;
        posterImg.src = url;
        posterImg.style.display = 'block';
        try { video.poster = url; } catch {}
      };
      posterImg.addEventListener('error', () => { posterImg.style.display = 'none'; });
      if (video.poster) applyPoster(video.poster);
      else if (serverThumb) applyPoster(serverThumb);
      else if (rawSrcForThumb) enqueueClientThumb(rawSrcForThumb, applyPoster);
      card.appendChild(posterImg);

      const overlay = document.createElement('button');
      overlay.type = 'button';
      overlay.className = 'ag-video-play-overlay';
      const playCircle = document.createElement('span');
      playCircle.className = 'ag-video-play-circle';
      playCircle.appendChild(makeSvg(ICON_PLAY, 28));
      overlay.appendChild(playCircle);
      if (displayLabel) {
        const badge = document.createElement('span');
        badge.className = 'ag-video-filename';
        badge.textContent = displayLabel;
        overlay.appendChild(badge);
      }

      // 커스텀 인라인 HUD (우측 상단 '접기' + 중앙 재생/일시정지/다시재생 + 하단 시크바·시간·음소거·전체화면)
      const topBar = document.createElement('div');
      topBar.className = 'ag-video-topbar';
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button'; collapseBtn.className = 'ag-video-mini-btn'; collapseBtn.textContent = '접기';
      topBar.appendChild(collapseBtn);

      const centerBtn = document.createElement('button');
      centerBtn.type = 'button'; centerBtn.className = 'ag-video-center-btn';
      centerBtn.setAttribute('aria-label', '재생/일시정지');

      const bottomBar = document.createElement('div');
      bottomBar.className = 'ag-video-bottom-bar';
      const seekInput = document.createElement('input');
      seekInput.type = 'range'; seekInput.className = 'ag-video-seek';
      seekInput.min = '0'; seekInput.max = '1000'; seekInput.value = '0';

      const bottomRow = document.createElement('div');
      bottomRow.className = 'ag-video-bottom-row';
      const timeSpan = document.createElement('span');
      timeSpan.className = 'ag-video-time';
      timeSpan.textContent = '0:00 / 0:00';

      const rightBtns = document.createElement('div');
      rightBtns.style.display = 'flex'; rightBtns.style.alignItems = 'center'; rightBtns.style.gap = '2px';
      const muteBtn = document.createElement('button');
      muteBtn.type = 'button'; muteBtn.className = 'ag-video-icon-btn'; muteBtn.setAttribute('aria-label', '음소거');
      const fsBtn = document.createElement('button');
      fsBtn.type = 'button'; fsBtn.className = 'ag-video-icon-btn'; fsBtn.setAttribute('aria-label', '전체화면');
      fsBtn.appendChild(makeSvg(ICON_FULLSCREEN, 19));
      rightBtns.append(muteBtn, fsBtn);

      bottomRow.append(timeSpan, rightBtns);
      bottomBar.append(seekInput, bottomRow);

      let hudTimer = null, draggingSeek = false;
      const setBtnIcon = (btn, d, sz) => {
        while (btn.firstChild) btn.removeChild(btn.firstChild);
        btn.appendChild(makeSvg(d, sz));
      };
      const syncInlineHud = () => {
        const isEnded = video.ended || (video.duration > 0 && video.currentTime >= video.duration - 0.15);
        setBtnIcon(centerBtn, isEnded ? ICON_REPLAY : (video.paused ? ICON_PLAY : ICON_PAUSE), 25);
        setBtnIcon(muteBtn, (video.muted || video.volume === 0) ? ICON_VOL_OFF : ICON_VOL_ON, 18);
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (!draggingSeek) {
          timeSpan.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(dur)}`;
          if (dur > 0) seekInput.value = String(Math.round((video.currentTime / dur) * 1000));
        }
      };

      const showCollapseBriefly = show => {
        if (hudTimer) { clearTimeout(hudTimer); hudTimer = null; }
        if (card.getAttribute('data-expanded') !== '1') { card.setAttribute('data-hud', '0'); return; }
        syncInlineHud();
        if (video.paused || video.ended || show) {
          card.setAttribute('data-hud', '1');
          if (!video.paused && !video.ended && !draggingSeek) {
            hudTimer = setTimeout(() => { if (!video.paused && !video.ended && !draggingSeek) card.setAttribute('data-hud', '0'); }, 1800);
          }
        } else {
          card.setAttribute('data-hud', '0');
        }
      };

      centerBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        if (video.paused || video.ended) {
          if (video.ended || (video.duration > 0 && video.currentTime >= video.duration - 0.25)) {
            delete video.dataset.agResumeTime;
            try { video.currentTime = 0; } catch {}
          }
          applySavedAudio(video);
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => reloadAndPlay(video));
          showCollapseBriefly(true);
        } else {
          try { video.pause(); } catch {}
          showCollapseBriefly(true);
        }
      });

      muteBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const nextMuted = !(video.muted || video.volume === 0);
        video.muted = nextMuted;
        if (!nextMuted && video.volume === 0) video.volume = 1;
        setSavedMuted(nextMuted);
        syncInlineHud();
        showCollapseBriefly(true);
      });

      fsBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        openVideoCinema(card, video, showCollapseBriefly);
      });

      bottomBar.addEventListener('click', ev => ev.stopPropagation());
      seekInput.addEventListener('input', () => {
        draggingSeek = true;
        if (hudTimer) { clearTimeout(hudTimer); hudTimer = null; }
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (dur > 0) timeSpan.textContent = `${fmtTime((Number(seekInput.value) / 1000) * dur)} / ${fmtTime(dur)}`;
      });
      seekInput.addEventListener('change', () => {
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (dur > 0) { try { video.currentTime = (Number(seekInput.value) / 1000) * dur; } catch {} }
        draggingSeek = false;
        syncInlineHud();
        showCollapseBriefly(true);
      });

      video.addEventListener('volumechange', () => {
        if (card.getAttribute('data-expanded') === '1' && video.dataset.agApplyingAudio !== '1') {
          const isMutedNow = Boolean(video.muted || video.volume === 0);
          setSavedMuted(isMutedNow);
          if (!isMutedNow && video.volume > 0) setSavedVolume(video.volume);
        }
        syncInlineHud();
      });
      video.addEventListener('playing', () => { card.setAttribute('data-playing', '1'); syncInlineHud(); });
      video.addEventListener('play', () => {
        if (video.ended || (video.duration > 0 && video.currentTime >= video.duration - 0.15)) {
          try { video.currentTime = 0; } catch {}
        }
        syncInlineHud();
        showCollapseBriefly(false);
      });
      video.addEventListener('timeupdate', syncInlineHud);
      video.addEventListener('loadedmetadata', syncInlineHud);
      video.addEventListener('pause', () => { syncInlineHud(); showCollapseBriefly(true); });
      video.addEventListener('ended', () => { syncInlineHud(); showCollapseBriefly(true); });

      collapseBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        setExpanded(card, video, false, showCollapseBriefly);
      });

      card.addEventListener('mousemove', () => {
        if (card.getAttribute('data-expanded') === '1') showCollapseBriefly(true);
      });
      card.addEventListener('mouseleave', () => {
        if (card.getAttribute('data-expanded') === '1' && !video.paused && !video.ended && !draggingSeek) {
          showCollapseBriefly(false);
        }
      });

      card.append(overlay, topBar, centerBtn, bottomBar);
      syncInlineHud();
      hideOrigPlayOverlays(card);
      setTimeout(() => hideOrigPlayOverlays(card), 200);

      overlay.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        setExpanded(card, video, true, showCollapseBriefly);
      });
      card.addEventListener('click', ev => {
        if (card.getAttribute('data-expanded') !== '1') {
          ev.preventDefault(); ev.stopPropagation();
          setExpanded(card, video, true, showCollapseBriefly);
        } else {
          ev.stopPropagation();
          const isHudOn = card.getAttribute('data-hud') === '1';
          if (isHudOn && !video.paused && !video.ended) showCollapseBriefly(false);
          else showCollapseBriefly(true);
        }
      });
    }

    function resolveStreamFromRaw(raw) {
      if (!raw) return null;
      const winPathInHttp = /^https?:\/\/[^/]+(\/[A-Za-z]:\/.+)$/i.exec(raw);
      if (winPathInHttp) return buildStreamUrl(winPathInHttp[1], false);
      if (/^https?:/i.test(raw)) return raw;
      if (/^file:/i.test(raw) || /^[\\/]?[A-Za-z]:[\\/]/.test(raw) || raw.includes('/')) return buildStreamUrl(raw, false);
      return buildStreamUrl(raw, true);
    }

    function extractMediaFromFiber(el) {
      if (!el) return null;
      const stamped = el.getAttribute && el.getAttribute('data-ag-media-raw');
      if (stamped) return { raw: stamped, alt: '' };
      const keys = Object.keys(el);
      let fiber = null;
      for (let i = 0; i < keys.length; i++) {
        if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
          fiber = el[keys[i]];
          break;
        }
      }
      if (!fiber) {
        let lv = el.__ngContext__;
        const isCand = s => typeof s === 'string' && (VIDEO_EXT_RE.test(s) || AUDIO_EXT_RE.test(s));
        for (let hop = 0; hop < 6 && Array.isArray(lv); hop++, lv = lv[3]) {
          for (let i = 0; i < Math.min(lv.length, 160); i++) {
            if (isCand(lv[i])) return { raw: lv[i].trim(), alt: '' };
          }
        }
        return null;
      }
      const isCandidateMedia = s => {
        if (typeof s !== 'string') return false;
        const t = s.trim();
        if (t.length < 5 || t.length > 600) return false;
        if (/^(?:data:image\/svg|https?:\/\/lh\d\.googleusercontent\.com|https?:\/\/www\.gstatic\.com|\/static\/|\/assets\/)/i.test(t)) return false;
        if (VIDEO_EXT_RE.test(t) || AUDIO_EXT_RE.test(t)) return true;
        if (IMAGE_EXT_RE.test(t)) {
          return /^(?:file:|[\\/]?[A-Za-z]:[\\/]|\/Users\/|\/home\/|https?:\/\/[^/]+\/[A-Za-z]:\/)/i.test(t) || /(?:brain|Project|artifact|screenshot|preview)/i.test(t);
        }
        return false;
      };
      const scanObj = (obj, depth) => {
        if (!obj || typeof obj !== 'object' || depth > 2) return '';
        let checked = 0;
        for (const k in obj) {
          if (checked++ > 28) break;
          if (k === 'children' || k === '_owner' || k === 'stateNode' || k === 'return' || k === 'sibling' || k === 'child') continue;
          let v;
          try { v = obj[k]; } catch { continue; }
          if (typeof v === 'string') {
            if (isCandidateMedia(v)) return v.trim();
          } else if (v && typeof v === 'object' && depth < 2) {
            const nested = scanObj(v, depth + 1);
            if (nested) return nested;
          }
        }
        return '';
      };
      let cur = fiber;
      for (let hop = 0; hop < 18 && cur; hop++, cur = cur.return) {
        const props = cur.memoizedProps || cur.pendingProps;
        if (props && typeof props === 'object') {
          const hit = scanObj(props, 0);
          if (hit) {
            const alt = String(
              props.alt || props.title || props.label ||
              (props.node && props.node.properties && props.node.properties.alt) || ''
            ).trim();
            return { raw: hit, alt };
          }
        }
        let st = cur.memoizedState;
        for (let h = 0; h < 12 && st; h++, st = st.next) {
          const sv = st.memoizedState;
          if (typeof sv === 'string' && isCandidateMedia(sv)) return { raw: sv.trim(), alt: '' };
          if (sv && typeof sv === 'object') {
            const hit = scanObj(sv, 1);
            if (hit) return { raw: hit, alt: '' };
          }
        }
      }
      return null;
    }

    function pauseAllMedia(exceptEl) {
      document.querySelectorAll('video, audio').forEach(m => {
        if (m !== exceptEl && !m.paused) {
          try { m.pause(); } catch {}
        }
      });
    }

    function enhanceAudio(audio, displayLabel) {
      if (!audio || audio.getAttribute('data-ag-inline-audio') === '1') return;
      if (audio.closest('.ag-audio-card')) return;
      if (audio.closest('[data-ag-spinner-replaced="1"]')) {
        try { audio.pause(); audio.removeAttribute('src'); audio.load(); audio.style.setProperty('display', 'none', 'important'); } catch {}
        return;
      }
      if (getMediaConfig() && !(audio.dataset.agSrc && /\/stream\?/i.test(audio.dataset.agSrc))) {
        const fiberInfo = extractMediaFromFiber(audio) || extractMediaFromFiber(audio.parentElement);
        if (fiberInfo && fiberInfo.raw && AUDIO_EXT_RE.test(fiberInfo.raw)) {
          const forcedUrl = resolveStreamFromRaw(fiberInfo.raw);
          if (forcedUrl) {
            audio.dataset.agSrc = forcedUrl;
            try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch {}
            if (!displayLabel) displayLabel = fiberInfo.alt || fiberInfo.raw.split(/[\\/]/).pop();
          }
        }
      }

      const sourceEl = audio.querySelector && audio.querySelector('source[src]');
      const srcUrl = audio.dataset.agSrc || audio.getAttribute('src') || (sourceEl && sourceEl.getAttribute('src')) || audio.currentSrc || '';
      const parent = audio.parentNode;
      if (!srcUrl || !parent) return;
      audio.setAttribute('data-ag-inline-audio', '1');
      audio.controls = false;
      audio.dataset.agSrc = srcUrl;

      const card = document.createElement('div');
      card.className = 'ag-audio-card';
      card.setAttribute('data-state', 'idle');
      card.setAttribute('data-ag-ko-skip', '1');
      if (displayLabel) card.title = displayLabel;
      parent.insertBefore(card, audio);
      card.appendChild(audio);

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'ag-audio-play-btn';
      playBtn.setAttribute('aria-label', '재생/일시정지');

      const seek = document.createElement('input');
      seek.type = 'range';
      seek.className = 'ag-audio-seek';
      seek.min = '0'; seek.max = '1000'; seek.value = '0';

      const timeSpan = document.createElement('span');
      timeSpan.className = 'ag-audio-time';
      timeSpan.textContent = '0:00 / 0:00';

      const statusSpan = document.createElement('span');
      statusSpan.className = 'ag-audio-status';
      statusSpan.textContent = '';

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'ag-audio-mute-btn';
      muteBtn.setAttribute('aria-label', '음소거');

      card.append(playBtn);
      if (displayLabel && displayLabel !== '오디오 미리듣기') {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'ag-audio-title';
        titleSpan.textContent = displayLabel;
        card.append(titleSpan);
      }
      card.append(seek, timeSpan, statusSpan, muteBtn);

      let dragging = false;
      const setIcon = (btn, d, sz) => {
        while (btn.firstChild) btn.removeChild(btn.firstChild);
        btn.appendChild(makeSvg(d, sz));
      };
      const setState = (st, msg) => {
        card.setAttribute('data-state', st);
        if (st === 'loading') statusSpan.textContent = msg || '로딩...';
        else if (st === 'error') statusSpan.textContent = msg || '오류';
        else statusSpan.textContent = '';
      };
      const syncUi = () => {
        const isEnded = audio.ended || (audio.duration > 0 && audio.currentTime >= audio.duration - 0.15);
        setIcon(playBtn, isEnded ? ICON_REPLAY : (audio.paused ? ICON_PLAY : ICON_PAUSE), 13);
        setIcon(muteBtn, (audio.muted || audio.volume === 0) ? ICON_VOL_OFF : ICON_VOL_ON, 15);
        const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        if (!dragging) {
          timeSpan.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(dur)}`;
          if (dur > 0) seek.value = String(Math.round((audio.currentTime / dur) * 1000));
        }
      };

      const startAudio = () => {
        pauseAllMedia(audio);
        applySavedAudio(audio);
        if (!audio.getAttribute('src') || audio.error) {
          setState('loading', '로딩 중...');
          audio.preload = 'auto';
          audio.src = audio.dataset.agSrc;
          try { audio.load(); } catch {}
        }
        if (audio.ended || (audio.duration > 0 && audio.currentTime >= audio.duration - 0.25)) {
          try { audio.currentTime = 0; } catch {}
        }
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => setState('error', '재생 실패 (다시 클릭)'));
        }
      };

      playBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        if (audio.paused || audio.ended) startAudio();
        else { try { audio.pause(); } catch {} }
      });
      muteBtn.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const nextMuted = !(audio.muted || audio.volume === 0);
        audio.muted = nextMuted;
        if (!nextMuted && audio.volume === 0) audio.volume = 1;
        setSavedMuted(nextMuted);
        syncUi();
      });
      seek.addEventListener('input', () => {
        dragging = true;
        const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        if (dur > 0) timeSpan.textContent = `${fmtTime((Number(seek.value) / 1000) * dur)} / ${fmtTime(dur)}`;
      });
      seek.addEventListener('change', () => {
        const dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        if (dur > 0) { try { audio.currentTime = (Number(seek.value) / 1000) * dur; } catch {} }
        dragging = false;
        syncUi();
      });

      audio.addEventListener('loadstart', () => { if (audio.getAttribute('src') && audio.readyState < 1) setState('loading', '로딩...'); });
      audio.addEventListener('waiting', () => { if (!audio.paused && !audio.ended) setState('loading', '버퍼링...'); });
      audio.addEventListener('playing', () => { setState('playing'); syncUi(); });
      audio.addEventListener('pause', () => { if (!audio.ended && card.getAttribute('data-state') !== 'error') setState('paused'); syncUi(); });
      audio.addEventListener('ended', () => { setState('ended'); syncUi(); });
      audio.addEventListener('loadedmetadata', () => {
        if (card.getAttribute('data-state') === 'loading' && audio.paused) setState('idle');
        syncUi();
      });
      audio.addEventListener('canplay', () => {
        if (card.getAttribute('data-state') === 'loading' && audio.paused) setState('idle');
        syncUi();
      });
      audio.addEventListener('timeupdate', syncUi);
      audio.addEventListener('volumechange', syncUi);
      audio.addEventListener('error', () => {
        if (!audio.getAttribute('src')) return;
        setState('error', '오류');
        syncUi();
      });

      syncUi();
    }

    function enhanceMediaChip(el) {
      if (!el || el.getAttribute('data-ag-video-link') === '1') return;
      if (!el.closest(CHAT_SCOPE)) return;
      if (el.closest('.ag-video-card, .ag-img-card, .ag-audio-card')) return;
      if (el.parentElement && el.parentElement.closest('[data-ag-video-link="1"]')) return;

      const href = (el.getAttribute('href') || el.getAttribute('data-href') || el.getAttribute('data-path') || el.getAttribute('title') || '').trim();
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const isVideoHref = Boolean(href && VIDEO_EXT_RE.test(href));
      const isAudioHref = Boolean(href && AUDIO_EXT_RE.test(href));
      const isImageHref = Boolean(href && IMAGE_EXT_RE.test(href));
      const isVideoText = !isVideoHref && !isAudioHref && !isImageHref && text.length >= 5 && text.length <= 140 && /^[\w가-힣 .()\-/\\]+\.(?:mp4|webm|mov|m4v|ogv)$/i.test(text);
      const isAudioText = !isVideoHref && !isAudioHref && !isImageHref && text.length >= 5 && text.length <= 140 && /^[\w가-힣 .()\-/\\]+\.(?:mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(text);
      const isImageText = !isVideoHref && !isAudioHref && !isImageHref && text.length >= 5 && text.length <= 140 && /^[\w가-힣 .()\-/\\]+\.(?:png|jpe?g|webp|gif|bmp)$/i.test(text);
      if (!isVideoHref && !isAudioHref && !isImageHref && !isVideoText && !isAudioText && !isImageText) return;

      const isImage = isImageHref || isImageText;
      const isAudio = isAudioHref || isAudioText;
      let streamSrc = null, label = text;
      if (isVideoHref || isAudioHref || isImageHref) {
        streamSrc = resolveStreamFromRaw(href);
        if (!label) label = href.split(/[\\/]/).pop();
      } else {
        const hasPath = text.includes('/') || text.includes('\\');
        streamSrc = buildStreamUrl(text, !hasPath);
        label = text.split(/[\\/]/).pop();
      }
      if (!streamSrc) return;
      if (el.nextElementSibling?.classList?.contains('ag-video-card') || el.nextElementSibling?.classList?.contains('ag-img-card') || el.nextElementSibling?.classList?.contains('ag-audio-card')) return;
      el.setAttribute('data-ag-video-link', '1');

      if (isAudio) {
        const a = document.createElement('audio');
        a.dataset.agSrc = streamSrc;
        a.preload = 'none';
        el.insertAdjacentElement('afterend', a);
        enhanceAudio(a, label);
        el.addEventListener('click', ev => {
          ev.preventDefault(); ev.stopPropagation();
          const btn = a.closest('.ag-audio-card')?.querySelector('.ag-audio-play-btn');
          if (btn) btn.click();
        }, true);
        return;
      }

      if (isImage) {
        // 원격 프록시 2MB 제한(HTTP 500)을 우회해 링크 클릭 시에도 미디어 서버 원본으로 시네마 뷰어 열기
        el.addEventListener('click', ev => {
          ev.preventDefault(); ev.stopPropagation();
          openImageCinema(streamSrc, label);
        }, true);
        if (el.querySelector('img')) return;
        const card = document.createElement('div');
        card.className = 'ag-img-card';
        card.setAttribute('data-ag-ko-skip', '1');
        const img = document.createElement('img');
        img.src = streamSrc;
        img.alt = label || '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => card.remove());
        card.appendChild(img);
        card.addEventListener('click', ev => {
          ev.preventDefault(); ev.stopPropagation();
          openImageCinema(streamSrc, label);
        });
        el.insertAdjacentElement('afterend', card);
        return;
      }

      if (el.querySelector('video')) return;
      const v = document.createElement('video');
      v.dataset.agSrc = streamSrc;
      v.preload = 'none';
      v.playsInline = true;
      el.insertAdjacentElement('afterend', v);
      enhanceVideo(v, label);
      // 원격 탭에서 영상 링크 자체를 클릭해도 무한 로딩 우측 탭 대신 인라인 카드가 바로 재생되도록 연결
      el.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        const cardEl = v.closest('.ag-video-card');
        if (cardEl) {
          const playBtn = cardEl.querySelector('.ag-video-play-overlay');
          if (cardEl.getAttribute('data-expanded') !== '1' && playBtn) playBtn.click();
          else openVideoCinema(cardEl, v, null);
        }
      }, true);
    }

    function updateFabBadge() {
      const fab = document.querySelector('.ag-media-cfg-fab');
      if (!fab) return;
      const cfg = getMediaConfig();
      fab.textContent = cfg && cfg.url ? '● 미디어 서버' : '○ 미디어 서버 설정';
      fab.style.color = cfg && cfg.url ? '#86efac' : '#fde68a';
    }

    // 최상위 원격 프레임 전용: 미디어 서버 URL/토큰 설정 버튼 & 모달 (로컬 탭에서는 숨김)
    function ensureMediaConfigButton() {
      if (!isRemoteWeb || window !== window.top || !document.body) return;
      if (document.querySelector('.ag-media-cfg-fab')) { updateFabBadge(); return; }
      const fab = document.createElement('button');
      fab.type = 'button';
      fab.className = 'ag-media-cfg-fab';
      fab.setAttribute('data-ag-ko-skip', '1');
      fab.textContent = '○ 미디어 서버 설정';
      fab.addEventListener('click', () => {
        const prev = document.querySelector('.ag-media-cfg-modal');
        if (prev) prev.remove();
        const cur = getMediaConfig() || { url: '', token: '' };
        const modal = document.createElement('div');
        modal.className = 'ag-media-cfg-modal';
        modal.setAttribute('data-ag-ko-skip', '1');
        const card = document.createElement('div');
        card.className = 'ag-media-cfg-card';
        card.addEventListener('click', ev => ev.stopPropagation());

        const title = document.createElement('div');
        title.style.fontWeight = '700'; title.style.fontSize = '15px';
        title.textContent = '원격 미디어 스트리밍 서버 설정';

        const urlInput = document.createElement('input');
        urlInput.className = 'ag-media-cfg-input';
        urlInput.placeholder = 'https://xxxx.trycloudflare.com';
        urlInput.value = cur.url || '';

        const tokenInput = document.createElement('input');
        tokenInput.className = 'ag-media-cfg-input';
        tokenInput.placeholder = '미디어 서버 토큰';
        tokenInput.value = cur.token || '';

        const btnRow = document.createElement('div');
        btnRow.style.display = 'flex'; btnRow.style.justifyContent = 'flex-end'; btnRow.style.gap = '8px';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button'; cancelBtn.className = 'ag-video-mini-btn'; cancelBtn.textContent = '취소';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button'; saveBtn.className = 'ag-video-mini-btn';
        saveBtn.style.background = '#2563eb'; saveBtn.textContent = '저장';

        cancelBtn.addEventListener('click', () => modal.remove());
        saveBtn.addEventListener('click', () => {
          saveLocalCfg(urlInput.value, tokenInput.value);
          modal.remove();
          if (document.body) checkNode(document.body);
        });
        btnRow.append(cancelBtn, saveBtn);
        card.append(title, urlInput, tokenInput, btnRow);
        modal.appendChild(card);
        modal.addEventListener('click', () => modal.remove());
        document.body.appendChild(modal);
      });
      document.body.appendChild(fab);
      updateFabBadge();
    }

    const STRIKE_SEL = 'del, s, strike, .line-through, [style*="line-through"]';
    function clearStrikethrough(root) {
      if (!root || root.nodeType !== 1) return;
      const strip = el => {
        try {
          el.style.setProperty('text-decoration', 'none', 'important');
          el.style.setProperty('text-decoration-line', 'none', 'important');
        } catch {}
      };
      if (root.matches && root.matches(STRIKE_SEL)) strip(root);
      if (root.querySelectorAll) {
        const list = root.querySelectorAll(STRIKE_SEL);
        for (let i = 0; i < list.length; i++) strip(list[i]);
      }
      if (root.shadowRoot) {
        if (!root.shadowRoot.getElementById('ag-ko-nostrike-style')) {
          const st = document.createElement('style');
          st.id = 'ag-ko-nostrike-style';
          st.textContent = 'del,s,strike,.line-through,del *,s *,strike *,.line-through *{text-decoration:none!important;text-decoration-line:none!important;}';
          root.shadowRoot.appendChild(st);
        }
        const slist = root.shadowRoot.querySelectorAll(STRIKE_SEL);
        for (let i = 0; i < slist.length; i++) strip(slist[i]);
      }
    }

    const SPINNER_SCOPE = '[data-markdown-root], [data-testid="agent-response"], [data-testid="user-message-bubble"], [role="dialog"], main';
    const SPINNER_SEL = '[class*="animate-spin"], [role="progressbar"], [aria-busy="true"], svg, div[class*="rounded-full"][class*="border"]';
    function tryRescueSpinner(el) {
      if (!el || !getMediaConfig()) return;
      if (el.getAttribute('data-ag-spinner-handled') === '1') return;
      if (el.closest('.ag-video-card, .ag-img-card, .ag-audio-card, .ag-cinema-lightbox, .ag-pen-editor, [data-ag-spinner-replaced="1"], button, a')) return;
      if (!el.closest(SPINNER_SCOPE)) return;

      const cls = String(el.getAttribute('class') || '');
      const tag = (el.tagName || '').toUpperCase();
      if (!cls.includes('spin') && el.getAttribute('role') !== 'progressbar' && el.getAttribute('aria-busy') !== 'true') {
        let isAnim = false;
        try {
          const cs = getComputedStyle(el);
          isAnim = Boolean(cs.animationName && cs.animationName !== 'none');
        } catch {}
        if (!isAnim) return;
        if (tag === 'DIV') {
          const r = el.getBoundingClientRect();
          if (r.width > 72 || r.height > 72 || r.width < 8) return;
        }
      }

      const info = extractMediaFromFiber(el) || extractMediaFromFiber(el.parentElement);
      if (!info || !info.raw) return;
      el.setAttribute('data-ag-spinner-handled', '1');

      const isImage = IMAGE_EXT_RE.test(info.raw);
      const isAudio = AUDIO_EXT_RE.test(info.raw);
      const delayMs = isImage ? 350 : 0;
      setTimeout(() => {
        if (!el.isConnected) return;
        const host = el.closest('p, figure, div') || el;
        if (host.querySelector('.ag-video-card, .ag-img-card, .ag-audio-card')) return;
        if (host.nextElementSibling?.classList?.contains('ag-video-card') || host.nextElementSibling?.classList?.contains('ag-img-card') || host.nextElementSibling?.classList?.contains('ag-audio-card')) return;
        const streamSrc = resolveStreamFromRaw(info.raw);
        if (!streamSrc) return;
        const label = info.alt || info.raw.split(/[\\/]/).pop();

        const hideTarget = (host !== el && (host.textContent || '').trim().length === 0) ? host : el;
        hideTarget.setAttribute('data-ag-spinner-replaced', '1');
        hideTarget.style.setProperty('display', 'none', 'important');

        if (isAudio) {
          const a = document.createElement('audio');
          a.dataset.agSrc = streamSrc;
          a.preload = 'none';
          hideTarget.insertAdjacentElement('afterend', a);
          enhanceAudio(a, label);
        } else if (isImage) {
          const card = document.createElement('div');
          card.className = 'ag-img-card';
          card.setAttribute('data-ag-ko-skip', '1');
          const img = document.createElement('img');
          img.src = streamSrc;
          img.alt = label || '';
          img.loading = 'lazy';
          img.decoding = 'async';
          card.appendChild(img);
          card.addEventListener('click', ev => {
            ev.preventDefault(); ev.stopPropagation();
            openImageCinema(streamSrc, label);
          });
          hideTarget.insertAdjacentElement('afterend', card);
        } else {
          const v = document.createElement('video');
          v.dataset.agSrc = streamSrc;
          v.preload = 'none';
          v.playsInline = true;
          hideTarget.insertAdjacentElement('afterend', v);
          enhanceVideo(v, label);
        }
      }, delayMs);
    }

    let lastClickedMedia = null; // { raw, label, ts }
    document.addEventListener('click', ev => {
      const t = ev.target && ev.target.closest ? ev.target.closest('a, button, [role="tab"], [role="button"]') : null;
      if (!t) return;
      const href = (t.getAttribute('href') || t.getAttribute('data-href') || t.getAttribute('data-path') || t.getAttribute('title') || '').trim();
      const txt = (t.textContent || '').replace(/\s+/g, ' ').trim();
      if (href && (VIDEO_EXT_RE.test(href) || AUDIO_EXT_RE.test(href) || IMAGE_EXT_RE.test(href))) {
        lastClickedMedia = { raw: href, label: txt || href.split(/[\\/]/).pop(), ts: Date.now() };
      } else if (txt && (VIDEO_EXT_RE.test(txt) || AUDIO_EXT_RE.test(txt) || IMAGE_EXT_RE.test(txt))) {
        lastClickedMedia = { raw: txt, label: txt.split(/[\\/]/).pop(), ts: Date.now() };
      }
    }, true);

    const OVERSIZE_ERR_RE = /20\s*MB\s*표시\s*제한|exceeds?\s+the\s+20\s*MB|20\s*MB\s+display\s+limit/i;
    function rescueOversizeViewer(root) {
      if (!isRemoteWeb || !getMediaConfig() || !root || !root.querySelectorAll) return;
      const nodes = root.querySelectorAll('div, p, span');
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (el.getAttribute('data-ag-20mb-rescued') === '1' || el.closest('[data-ag-20mb-rescued="1"], .ag-oversize-viewer')) continue;
        if (el.children.length > 3) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || txt.length > 220 || !OVERSIZE_ERR_RE.test(txt)) continue;

        // 파일 경로·이름 탐색: 1) Fiber 2) 활성 탭 제목 3) 최근 클릭한 미디어
        let raw = '';
        let label = '';
        const fiberInfo = extractMediaFromFiber(el) || extractMediaFromFiber(el.parentElement);
        if (fiberInfo && fiberInfo.raw) {
          raw = fiberInfo.raw;
          label = fiberInfo.alt || raw.split(/[\\/]/).pop();
        }
        if (!raw) {
          const activeTabs = document.querySelectorAll('[role="tab"][aria-selected="true"], [data-state="active"]');
          for (const tb of activeTabs) {
            const tt = (tb.textContent || '').replace(/\s+/g, ' ').trim();
            if (tt && (VIDEO_EXT_RE.test(tt) || AUDIO_EXT_RE.test(tt) || IMAGE_EXT_RE.test(tt))) {
              raw = tt; label = tt; break;
            }
          }
        }
        if (!raw && lastClickedMedia && Date.now() - lastClickedMedia.ts < 60000) {
          raw = lastClickedMedia.raw;
          label = lastClickedMedia.label;
        }
        if (!raw) {
          const activeTab = document.querySelector('[role="tab"][aria-selected="true"]');
          const tt = (activeTab?.textContent || '').replace(/\s+/g, ' ').trim();
          if (tt && tt.length >= 3 && tt.length <= 120) {
            raw = tt; label = tt;
          }
        }
        if (!raw) continue;

        const streamSrc = resolveStreamFromRaw(raw);
        if (!streamSrc) continue;

        const host = el.parentElement || el;
        el.setAttribute('data-ag-20mb-rescued', '1');
        host.setAttribute('data-ag-20mb-rescued', '1');

        const box = document.createElement('div');
        box.className = 'ag-oversize-viewer';
        box.setAttribute('data-ag-ko-skip', '1');
        box.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:12px;width:min(760px,94%);margin:12px auto;padding:16px;border-radius:14px;background:#111622;border:1px solid rgba(96,165,250,0.3);';

        const hdr = document.createElement('div');
        hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;width:100%;gap:10px;';
        const titleEl = document.createElement('span');
        titleEl.textContent = label || raw;
        titleEl.style.cssText = 'color:#f1f5f9;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        const dlBtn = document.createElement('a');
        dlBtn.href = streamSrc;
        dlBtn.download = label || 'media';
        dlBtn.textContent = '다운로드';
        dlBtn.style.cssText = 'flex-shrink:0;padding:5px 12px;border-radius:8px;background:#2563eb;color:#fff;font-size:12px;font-weight:600;text-decoration:none;';
        hdr.append(titleEl, dlBtn);
        box.appendChild(hdr);

        if (AUDIO_EXT_RE.test(raw)) {
          const a = document.createElement('audio');
          a.dataset.agSrc = streamSrc;
          a.preload = 'metadata';
          box.appendChild(a);
          enhanceAudio(a, label);
        } else if (IMAGE_EXT_RE.test(raw)) {
          const img = document.createElement('img');
          img.src = streamSrc;
          img.alt = label || '';
          img.style.cssText = 'max-width:100%;max-height:70vh;border-radius:10px;cursor:zoom-in;object-fit:contain;';
          img.addEventListener('click', () => openImageCinema(streamSrc, label));
          box.appendChild(img);
        } else {
          const v = document.createElement('video');
          v.src = streamSrc;
          v.controls = true;
          v.playsInline = true;
          v.preload = 'metadata';
          v.style.cssText = 'width:100%;max-height:68vh;border-radius:10px;background:#000;';
          applySavedAudio(v);
          box.appendChild(v);
        }

        host.style.setProperty('display', 'none', 'important');
        host.insertAdjacentElement('afterend', box);
      }
    }

    const CHIP_SEL = '[data-markdown-root] a, [data-markdown-root] button, [data-markdown-root] [role="button"], [data-testid="agent-response"] a, [data-testid="agent-response"] button, [data-testid="agent-response"] [role="button"]';
    function checkNode(node) {
      if (!node || node.nodeType !== 1) return;
      injectStyles();
      clearStrikethrough(node);
      if (node.tagName === 'VIDEO') { enhanceVideo(node); return; }
      if (node.tagName === 'AUDIO') { enhanceAudio(node); return; }
      if (node.tagName === 'IMG') {
        handleChatImg(node);
        if (node.closest && node.closest('[data-testid="input-attachment"], [data-testid="input-attachment-open"]')) {
          upgradeAttachmentThumbs();
        }
      }
      if (node.matches && node.matches(CHIP_SEL)) enhanceMediaChip(node);
      if (node.matches && node.matches(SPINNER_SEL)) tryRescueSpinner(node);
      if (node.querySelectorAll) {
        const videos = node.querySelectorAll('video');
        for (let i = 0; i < videos.length; i++) enhanceVideo(videos[i]);
        const audios = node.querySelectorAll('audio');
        for (let i = 0; i < audios.length; i++) enhanceAudio(audios[i]);
        const imgs = node.querySelectorAll('img:not(.ag-video-poster)');
        for (let i = 0; i < imgs.length; i++) {
          handleChatImg(imgs[i]);
        }
        if (getMediaConfig()) {
          const chips = node.querySelectorAll(CHIP_SEL);
          for (let i = 0; i < chips.length; i++) enhanceMediaChip(chips[i]);
          const spinners = node.querySelectorAll(SPINNER_SEL);
          for (let i = 0; i < spinners.length; i++) tryRescueSpinner(spinners[i]);
          rescueOversizeViewer(node);
        }
      }
    }

    function findComposerEditor() {
      const box = document.querySelector('[data-testid="agent-input-box"]');
      if (box) {
        const ed = box.querySelector('[contenteditable="true"], textarea');
        if (ed) return { box, editor: ed };
      }
      const ed = document.querySelector('[contenteditable="true"], textarea');
      if (!ed) return null;
      return { box: ed.closest('form, [data-testid="agent-input-box"]') || ed.parentElement, editor: ed };
    }

    function attachFileToComposer(file) {
      const comp = findComposerEditor();
      if (!comp || !comp.editor) return false;
      const dt = new DataTransfer();
      dt.items.add(file);
      comp.editor.focus();
      const pasteEvt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      const notCanceled = comp.editor.dispatchEvent(pasteEvt);
      if (notCanceled) {
        const fileInput = (comp.box && comp.box.querySelector('input[type="file"]')) || document.querySelector('input[type="file"]');
        if (fileInput) {
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (comp.box) {
          comp.box.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
      }
      return true;
    }

    // 클립보드 붙여넣기 원본 고해상도 이미지 보존 큐 (미리보기 크기는 기존 칩 크기 유지, 원본 픽셀만 고해상도로 교체)
    const recentPastedImageUrls = [];
    document.addEventListener('paste', ev => {
      try {
        const dt = ev.clipboardData;
        if (!dt) return;
        const files = [];
        if (dt.items && dt.items.length) {
          for (let i = 0; i < dt.items.length; i++) {
            const it = dt.items[i];
            if (it && it.kind === 'file' && /^image\//i.test(it.type || '')) {
              const f = it.getAsFile();
              if (f && f.size > 0) files.push(f);
            }
          }
        }
        if (!files.length && dt.files && dt.files.length) {
          for (let i = 0; i < dt.files.length; i++) {
            const f = dt.files[i];
            if (f && /^image\//i.test(f.type || '') && f.size > 0) files.push(f);
          }
        }
        if (!files.length) return;
        const now = Date.now();
        for (const f of files) {
          const blobUrl = URL.createObjectURL(f);
          recentPastedImageUrls.push({ url: blobUrl, ts: now, used: false });
          while (recentPastedImageUrls.length > 24) {
            const old = recentPastedImageUrls.shift();
            if (old && old.url && !old.bound) {
              try { URL.revokeObjectURL(old.url); } catch {}
            }
          }
        }
        setTimeout(upgradeAttachmentThumbs, 80);
        setTimeout(upgradeAttachmentThumbs, 280);
        setTimeout(upgradeAttachmentThumbs, 700);
      } catch {}
    }, true);

    function extractAttachmentPayloadUrl(img) {
      if (!img) return '';
      try {
        let cur = img;
        for (let up = 0; up < 6 && cur && cur !== document.body; up++, cur = cur.parentElement) {
          const keys = Object.keys(cur);
          let fiber = null;
          for (let i = 0; i < keys.length; i++) {
            if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
              fiber = cur[keys[i]];
              break;
            }
          }
          if (!fiber) continue;
          let f = fiber;
          for (let hop = 0; hop < 10 && f; hop++, f = f.return) {
            const props = f.memoizedProps || f.pendingProps;
            if (!props || typeof props !== 'object') continue;
            for (const k in props) {
              const val = props[k];
              if (!val || typeof val !== 'object') continue;
              const pld = val.payload;
              if (pld && pld.case === 'inlineData' && pld.value && pld.value.byteLength > 2048) {
                const mime = typeof val.mimeType === 'string' && val.mimeType.startsWith('image/') ? val.mimeType : 'image/png';
                return URL.createObjectURL(new Blob([pld.value], { type: mime }));
              }
            }
          }
        }
      } catch {}
      return '';
    }

    function upgradeAttachmentThumbs() {
      const thumbs = document.querySelectorAll('[data-testid="input-attachment"] img, [data-testid="input-attachment-open"] img');
      if (!thumbs.length) return;
      const now = Date.now();
      for (let i = 0; i < thumbs.length; i++) {
        const img = thumbs[i];
        if (!img || img.dataset.agFullSrc) continue;
        // 최근 15초 내 붙여넣기된 원본 고해상도 Blob URL 우선 매칭
        const hit = recentPastedImageUrls.find(x => !x.used && (now - x.ts) < 15000);
        if (hit) {
          hit.used = true;
          hit.bound = true;
          img.dataset.agFullSrc = hit.url;
          img.src = hit.url;
          continue;
        }
        // 폴백: Antigravity 내부 1024px payload(320px 썸네일 대신) 사용
        const payloadUrl = extractAttachmentPayloadUrl(img);
        if (payloadUrl) {
          img.dataset.agFullSrc = payloadUrl;
          img.src = payloadUrl;
        }
      }
    }

    function findAttachedThumbContext(img) {
      if (!img || img.tagName !== 'IMG') return null;
      if (img.closest(CHAT_SCOPE) || img.closest('.ag-cinema-lightbox, .ag-pen-editor, .ag-img-card, .ag-video-card')) return null;
      if (!img.dataset.agFullSrc) upgradeAttachmentThumbs();
      const src = img.dataset.agFullSrc || img.currentSrc || img.src || '';
      if (!src || /^data:image\/svg|\.svg(?:[?#]|$)/i.test(src)) return null;
      const w = img.naturalWidth || img.clientWidth || 0;
      const h = img.naturalHeight || img.clientHeight || 0;
      if (w < 24 || h < 24) return null;

      let composer = img.closest('[data-testid="agent-input-box"]');
      if (!composer) {
        let cur = img.parentElement;
        for (let d = 0; d < 7 && cur && cur !== document.body; d++, cur = cur.parentElement) {
          if (cur.querySelector && cur.querySelector('[contenteditable="true"], textarea')) {
            composer = cur;
            break;
          }
        }
      }
      if (!composer) return null;

      let removeBtn = null;
      let chip = img.parentElement;
      for (let d = 0; d < 4 && chip && chip !== composer; d++, chip = chip.parentElement) {
        if (chip.querySelector('[contenteditable="true"], textarea')) break;
        const btns = chip.querySelectorAll('button');
        for (const b of btns) {
          if (b.contains(img)) continue;
          const r = b.getBoundingClientRect();
          if (r.width > 0 && r.width <= 44 && r.height > 0 && r.height <= 44) {
            removeBtn = b;
            break;
          }
        }
        if (removeBtn) break;
      }
      return { src, removeBtn };
    }

    function openImagePenEditor(src, opts) {
      const options = opts || {};
      const prev = document.querySelector('.ag-pen-editor');
      if (prev) { if (typeof prev.__agClose === 'function') prev.__agClose(); else prev.remove(); }

      const overlay = document.createElement('div');
      overlay.className = 'ag-pen-editor';
      overlay.setAttribute('data-ag-ko-skip', '1');

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button'; cancelBtn.className = 'ag-pen-btn'; cancelBtn.textContent = '취소';
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button'; undoBtn.className = 'ag-pen-btn'; undoBtn.textContent = '실행 취소';
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button'; clearBtn.className = 'ag-pen-btn'; clearBtn.textContent = '초기화';
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button'; applyBtn.className = 'ag-pen-btn primary'; applyBtn.textContent = '적용';

      const stage = document.createElement('div');
      stage.className = 'ag-pen-stage';
      const canvas = document.createElement('canvas');
      canvas.className = 'ag-pen-canvas';
      stage.appendChild(canvas);

      const bottomBar = document.createElement('div');
      bottomBar.className = 'ag-pen-bar';

      const COLORS = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ffffff'];
      const SIZES = [
        { key: 's', factor: 0.6, dot: 6 },
        { key: 'm', factor: 1.2, dot: 10 },
        { key: 'l', factor: 2.2, dot: 15 },
      ];
      let curColor = COLORS[0];
      let curSizeFactor = SIZES[1].factor;

      const colorGroup = document.createElement('div');
      colorGroup.className = 'ag-pen-group';
      const colorBtns = COLORS.map((c, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ag-pen-color' + (idx === 0 ? ' active' : '');
        b.style.background = c;
        b.addEventListener('click', () => {
          curColor = c;
          colorBtns.forEach(x => x.classList.remove('active'));
          b.classList.add('active');
        });
        colorGroup.appendChild(b);
        return b;
      });

      const sizeGroup = document.createElement('div');
      sizeGroup.className = 'ag-pen-group';
      const sizeBtns = SIZES.map((s, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ag-pen-size' + (idx === 1 ? ' active' : '');
        const d = document.createElement('span');
        d.className = 'ag-pen-size-dot';
        d.style.width = s.dot + 'px';
        d.style.height = s.dot + 'px';
        b.appendChild(d);
        b.addEventListener('click', () => {
          curSizeFactor = s.factor;
          sizeBtns.forEach(x => x.classList.remove('active'));
          b.classList.add('active');
        });
        sizeGroup.appendChild(b);
        return b;
      });

      const zoomResetBtn = document.createElement('button');
      zoomResetBtn.type = 'button';
      zoomResetBtn.className = 'ag-pen-btn';
      zoomResetBtn.textContent = '100%';
      zoomResetBtn.title = '배율 초기화';

      const toolsRow = document.createElement('div');
      toolsRow.className = 'ag-pen-row';
      toolsRow.append(colorGroup, sizeGroup, zoomResetBtn);

      const actionsRow = document.createElement('div');
      actionsRow.className = 'ag-pen-row';
      actionsRow.append(cancelBtn, undoBtn, clearBtn, applyBtn);

      bottomBar.append(toolsRow, actionsRow);
      overlay.append(stage, bottomBar);

      const ctx = canvas.getContext('2d');
      const baseImg = new Image();
      if (/^https?:/i.test(src)) baseImg.crossOrigin = 'anonymous';
      const strokes = [];
      let activeStroke = null;
      let loaded = false;

      // 줌(마우스 휠 / 두 손가락 핀치) 및 팬(우클릭·중클릭 드래그 / 두 손가락 이동)
      let zoom = 1;
      let panX = 0;
      let panY = 0;
      const MIN_ZOOM = 1;
      const MAX_ZOOM = 8;

      const clampPan = () => {
        if (zoom <= 1.01) { zoom = 1; panX = 0; panY = 0; return; }
        const sr = stage.getBoundingClientRect();
        const cw = canvas.offsetWidth || sr.width;
        const ch = canvas.offsetHeight || sr.height;
        const maxX = Math.max(0, (cw * zoom - sr.width) / 2 + 48);
        const maxY = Math.max(0, (ch * zoom - sr.height) / 2 + 48);
        if (panX > maxX) panX = maxX;
        if (panX < -maxX) panX = -maxX;
        if (panY > maxY) panY = maxY;
        if (panY < -maxY) panY = -maxY;
      };
      const applyZoomTransform = () => {
        clampPan();
        canvas.style.transform = 'translate3d(' + panX.toFixed(1) + 'px,' + panY.toFixed(1) + 'px,0) scale(' + zoom.toFixed(3) + ')';
        zoomResetBtn.textContent = Math.round(zoom * 100) + '%';
      };
      const zoomAround = (nextZoom, clientX, clientY) => {
        const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
        if (clamped <= 1.01) {
          zoom = 1; panX = 0; panY = 0;
          applyZoomTransform();
          return;
        }
        const sr = stage.getBoundingClientRect();
        const cx = sr.left + sr.width / 2;
        const cy = sr.top + sr.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const ratio = clamped / zoom;
        panX = dx - (dx - panX) * ratio;
        panY = dy - (dy - panY) * ratio;
        zoom = clamped;
        applyZoomTransform();
      };
      zoomResetBtn.addEventListener('click', () => { zoom = 1; panX = 0; panY = 0; applyZoomTransform(); });

      const redraw = () => {
        if (!loaded) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const st of strokes) {
          if (!st.points.length) continue;
          ctx.strokeStyle = st.color;
          ctx.fillStyle = st.color;
          ctx.lineWidth = st.width;
          if (st.points.length === 1) {
            ctx.beginPath();
            ctx.arc(st.points[0].x, st.points[0].y, st.width / 2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(st.points[0].x, st.points[0].y);
            for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
            ctx.stroke();
          }
        }
      };

      baseImg.onload = () => {
        canvas.width = baseImg.naturalWidth || 800;
        canvas.height = baseImg.naturalHeight || 600;
        loaded = true;
        redraw();
        applyZoomTransform();
      };
      baseImg.src = src;

      const toCanvasPoint = ev => {
        const r = canvas.getBoundingClientRect();
        if (!r.width || !r.height) return { x: 0, y: 0 };
        return {
          x: ((ev.clientX - r.left) / r.width) * canvas.width,
          y: ((ev.clientY - r.top) / r.height) * canvas.height,
        };
      };

      stage.addEventListener('wheel', ev => {
        if (!loaded) return;
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
        zoomAround(zoom * factor, ev.clientX, ev.clientY);
      }, { passive: false });

      stage.addEventListener('contextmenu', ev => ev.preventDefault());

      const pointers = new Map();
      let pinchState = null;
      let panningPointerId = null;
      let panLastX = 0;
      let panLastY = 0;
      let activeStrokeStartTs = 0;

      const getPinchMetrics = () => {
        const pts = [...pointers.values()];
        const dx = pts[1].x - pts[0].x;
        const dy = pts[1].y - pts[0].y;
        return {
          dist: Math.hypot(dx, dy) || 1,
          midX: (pts[0].x + pts[1].x) / 2,
          midY: (pts[0].y + pts[1].y) / 2,
        };
      };

      stage.addEventListener('pointerdown', ev => {
        if (!loaded) return;
        ev.preventDefault();
        try { stage.setPointerCapture(ev.pointerId); } catch {}
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

        if (pointers.size >= 2) {
          // 핀치 진입 시 직전 우발적 1손가락 점/획 자동 취소
          if (activeStroke && (Date.now() - activeStrokeStartTs < 240 || activeStroke.points.length <= 5)) {
            if (strokes[strokes.length - 1] === activeStroke) strokes.pop();
            redraw();
          }
          activeStroke = null;
          panningPointerId = null;
          pinchState = getPinchMetrics();
          return;
        }

        // 마우스 우클릭/중클릭 드래그는 화면 이동(팬)
        if (ev.pointerType === 'mouse' && (ev.button === 1 || ev.button === 2)) {
          panningPointerId = ev.pointerId;
          panLastX = ev.clientX;
          panLastY = ev.clientY;
          return;
        }

        if (ev.target !== canvas) return;
        const baseUnit = Math.max(3, Math.max(canvas.width, canvas.height) / 220);
        activeStrokeStartTs = Date.now();
        activeStroke = {
          color: curColor,
          width: baseUnit * curSizeFactor,
          points: [toCanvasPoint(ev)],
        };
        strokes.push(activeStroke);
        redraw();
      });

      stage.addEventListener('pointermove', ev => {
        if (!pointers.has(ev.pointerId)) return;
        pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

        if (pointers.size >= 2 && pinchState) {
          ev.preventDefault();
          const cur = getPinchMetrics();
          const scaleRatio = cur.dist / pinchState.dist;
          panX += cur.midX - pinchState.midX;
          panY += cur.midY - pinchState.midY;
          zoomAround(zoom * scaleRatio, cur.midX, cur.midY);
          pinchState = cur;
          return;
        }

        if (panningPointerId === ev.pointerId) {
          ev.preventDefault();
          panX += ev.clientX - panLastX;
          panY += ev.clientY - panLastY;
          panLastX = ev.clientX;
          panLastY = ev.clientY;
          applyZoomTransform();
          return;
        }

        if (!activeStroke) return;
        ev.preventDefault();
        activeStroke.points.push(toCanvasPoint(ev));
        redraw();
      });

      const endPointer = ev => {
        pointers.delete(ev.pointerId);
        if (pointers.size < 2) pinchState = null;
        if (panningPointerId === ev.pointerId) panningPointerId = null;
        if (pointers.size === 0) activeStroke = null;
      };
      stage.addEventListener('pointerup', endPointer);
      stage.addEventListener('pointercancel', endPointer);

      const closeEditor = () => {
        window.removeEventListener('keydown', onKey, true);
        overlay.remove();
      };
      const onKey = ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); closeEditor(); }
        else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
          ev.preventDefault();
          if (strokes.length) { strokes.pop(); redraw(); }
        }
      };
      window.addEventListener('keydown', onKey, true);

      cancelBtn.addEventListener('click', closeEditor);
      undoBtn.addEventListener('click', () => { if (strokes.length) { strokes.pop(); redraw(); } });
      clearBtn.addEventListener('click', () => { strokes.length = 0; redraw(); });
      applyBtn.addEventListener('click', () => {
        if (!loaded) return;
        applyBtn.disabled = true;
        applyBtn.textContent = '적용 중...';
        try {
          canvas.toBlob(blob => {
            if (!blob) { applyBtn.disabled = false; applyBtn.textContent = '적용'; return; }
            const file = new File([blob], 'edited_' + Date.now() + '.png', { type: 'image/png' });
            if (options.removeBtn && options.removeBtn.isConnected) {
              try { options.removeBtn.click(); } catch {}
            }
            setTimeout(() => {
              attachFileToComposer(file);
              closeEditor();
            }, options.removeBtn ? 80 : 0);
          }, 'image/png');
        } catch {
          applyBtn.disabled = false;
          applyBtn.textContent = '적용';
        }
      });

      overlay.__agClose = closeEditor;
      document.body.appendChild(overlay);
    }

    // 대화창 일반 <img> 클릭 시 확대 뷰어 / 입력창 첨부 이미지 클릭 시 즉시 펜 편집기 열기
    document.addEventListener('click', ev => {
      const target = ev.target;
      if (!target || target.tagName !== 'IMG') return;
      if (target.closest('.ag-cinema-lightbox, .ag-pen-editor, .ag-img-card')) return;

      const attachedCtx = findAttachedThumbContext(target);
      if (attachedCtx) {
        ev.preventDefault(); ev.stopPropagation();
        openImagePenEditor(attachedCtx.src, { removeBtn: attachedCtx.removeBtn });
        return;
      }

      if (!target.closest(CHAT_SCOPE)) return;
      const src = target.currentSrc || target.src;
      if (!src) return;
      if ((target.naturalWidth && target.naturalWidth < 48) || (target.clientWidth && target.clientWidth < 48)) return;
      ev.preventDefault(); ev.stopPropagation();
      openImageCinema(src, target.alt || '');
    }, true);

    new MutationObserver(muts => {
      for (let i = 0; i < muts.length; i++) {
        const removed = muts[i].removedNodes;
        for (let j = 0; j < removed.length; j++) {
          const r = removed[j];
          if (r && r.nodeType === 1) {
            if (r.tagName === 'VIDEO' && !r.isConnected) releaseVideoDecoder(null, r);
            else if (r.querySelectorAll) {
              const vs = r.querySelectorAll('video');
              for (let k = 0; k < vs.length; k++) {
                if (!vs[k].isConnected) releaseVideoDecoder(null, vs[k]);
              }
            }
          }
        }
        const added = muts[i].addedNodes;
        for (let j = 0; j < added.length; j++) checkNode(added[j]);
      }
    }).observe(document.documentElement || document, { childList: true, subtree: true });

    // 원격 제어 인스턴스(컴퓨터) 마지막 선택 자동 기억 및 재진입 시 1회만 자동 선택 (아무것도 선택 안 된 경우만)
    function initRememberRemoteInstance() {
      if (!isRemoteWeb || window !== window.top) return;
      const KEY = 'ag_ko_last_remote_instance';
      const ONCE_KEY = 'ag_ko_remote_auto_picked_v1';
      const CLOUD_RE = /^(?:Remote Conversations|원격 대화)$/i;
      const MENU_HDR_RE = /원격\s*제어\s*인스턴스|Remote\s*Control\s*Instances/i;
      const cleanLabel = s => String(s || '').replace(/^[\s•●·○]+/, '').replace(/[\s✓✔⌄∨v]+$/, '').replace(/\s+/g, ' ').trim();

      const findInstancePopover = startEl => {
        let cur = startEl;
        for (let d = 0; d < 7 && cur && cur !== document.body; d++, cur = cur.parentElement) {
          const t = cur.textContent || '';
          if (t.length < 600 && MENU_HDR_RE.test(t)) return cur;
        }
        return null;
      };

      let userInteracted = false;
      document.addEventListener('pointerdown', () => { userInteracted = true; }, { capture: true, passive: true });
      document.addEventListener('click', ev => {
        const el = ev.target && ev.target.closest ? ev.target.closest('[role="menuitem"], [role="menuitemradio"], [role="option"], button, li, [role="button"]') : null;
        if (!el) return;
        const pop = findInstancePopover(el);
        if (!pop) return;
        userInteracted = true;
        const txt = cleanLabel(el.textContent);
        if (!txt || MENU_HDR_RE.test(txt)) return;
        try {
          sessionStorage.setItem(ONCE_KEY, '1');
          if (CLOUD_RE.test(txt)) localStorage.removeItem(KEY);
          else localStorage.setItem(KEY, txt);
        } catch {}
      }, true);

      // 이미 세션에서 1회 처리했거나, 이미 특정 대화(/c/...)·인스턴스가 열려 있으면 절대 건드리지 않음
      try { if (sessionStorage.getItem(ONCE_KEY) === '1') return; } catch {}
      if (/\/c\/|[?&](?:instance|host|device)=/i.test(location.href)) return;

      let saved = '';
      try { saved = (localStorage.getItem(KEY) || '').trim(); } catch {}
      if (!saved) return;

      let done = false;
      let opening = false;
      const startedAt = Date.now();
      const findTrigger = () => {
        if (/\/c\/|[?&](?:instance|host|device)=/i.test(location.href)) { done = true; return null; }
        const btns = document.querySelectorAll('button, [role="button"]');
        for (let i = 0; i < btns.length; i++) {
          const b = btns[i];
          const txt = cleanLabel(b.textContent);
          if (!txt) continue;
          if (txt === saved) {
            done = true;
            try { sessionStorage.setItem(ONCE_KEY, '1'); } catch {}
            return null;
          }
          if (CLOUD_RE.test(txt) && !findInstancePopover(b)) {
            const r = b.getBoundingClientRect();
            if (r.width > 60 && r.height > 20 && r.left < 420) return b;
          }
        }
        return null;
      };

      const timer = setInterval(() => {
        if (done || userInteracted || Date.now() - startedAt > 12000) { clearInterval(timer); return; }
        if (opening) return;
        const trigger = findTrigger();
        if (!trigger) return;
        opening = true;
        try { sessionStorage.setItem(ONCE_KEY, '1'); } catch {}
        try { trigger.click(); } catch { done = true; clearInterval(timer); return; }

        let tries = 0;
        const pickTimer = setInterval(() => {
          tries++;
          const allDivs = document.querySelectorAll('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [role="dialog"], div');
          for (let i = 0; i < allDivs.length; i++) {
            const m = allDivs[i];
            const mt = m.textContent || '';
            if (mt.length > 600 || !MENU_HDR_RE.test(mt)) continue;
            const items = m.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], button, li, [role="button"]');
            for (const it of items) {
              if (cleanLabel(it.textContent) === saved) {
                clearInterval(pickTimer);
                clearInterval(timer);
                done = true;
                try { it.click(); } catch {}
                return;
              }
            }
          }
          if (tries >= 16) {
            clearInterval(pickTimer);
            clearInterval(timer);
            done = true;
            try { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })); } catch {}
          }
        }, 160);
      }, 600);
    }

    const init = () => {
      injectStyles();
      ensureMediaConfigButton();
      initRememberRemoteInstance();
      if (document.body) checkNode(document.body);
      setTimeout(() => { if (document.body) checkNode(document.body); }, 1200);
      setTimeout(() => { if (document.body) checkNode(document.body); }, 3000);
      setInterval(() => {
        if (document.visibilityState === 'visible' && document.body) checkNode(document.body);
      }, 1800);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  } catch (e) {
    try { console.warn('[ag-ko] remote media failed', e); } catch {}
  }
})();
