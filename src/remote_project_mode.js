;/* ==== Antigravity PC 원격: 컨트롤 타워 & 우측 스레드 패널 (PC 미디어 서버 동기화) ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!window.__agKoRemotePreload) return;
    if (/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname)) return;
    if (window.__agKoRemoteProjectModeInstalled) return;
    window.__agKoRemoteProjectModeInstalled = true;

    const EMBED_NAME_M = /^ag-ct-thread-embed(?::([a-f0-9-]{36}))?$/i.exec(String(window.name || ''));
    const EMBED_HASH_M = /ag_ct_embed=([a-f0-9-]{36})/i.exec(String(location.hash || ''));
    const IS_EMBEDDED_THREAD = Boolean(EMBED_NAME_M || EMBED_HASH_M) || /[?&]ag_ct_embed=1(?:&|$)/.test(location.search);
    if (IS_EMBEDDED_THREAD) {
      const targetConvId = (EMBED_NAME_M && EMBED_NAME_M[1]) || (EMBED_HASH_M && EMBED_HASH_M[1]) || '';
      const injectEmbedClean = () => {
        if (document.getElementById('ag-rct-embed-clean')) return;
        const st = document.createElement('style');
        st.id = 'ag-rct-embed-clean';
        st.textContent = `
          #ag-rct-pane, #ag-rct-expand, #ag-rct-group,
          [data-testid="sidebar"], [data-testid="conversation-list-sidebar"], aside, nav[aria-label*="sidebar" i] {
            display: none !important;
          }
          html, body { overflow-x: hidden !important; }
        `;
        (document.head || document.documentElement).appendChild(st);
      };
      if (document.head || document.documentElement) injectEmbedClean();
      else document.addEventListener('DOMContentLoaded', injectEmbedClean, { once: true });

      if (targetConvId) {
        let tries = 0;
        let pushedOnce = false;
        const navTimer = setInterval(() => {
          tries++;
          const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
          const curId = view ? (view.getAttribute('data-cascade-id') || '') : '';
          if (curId && curId.toLowerCase() === targetConvId.toLowerCase()) {
            clearInterval(navTimer);
            return;
          }
          const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${targetConvId}"]`);
          if (row) {
            const clickable = row.querySelector('a, button, [role="button"]') || row;
            try { clickable.click(); } catch {}
            clearInterval(navTimer);
            return;
          }
          if (!pushedOnce && tries >= 4) {
            pushedOnce = true;
            try {
              history.pushState({}, '', `/c/${targetConvId}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            } catch {}
          }
          if (tries >= 40) clearInterval(navTimer);
        }, 200);
      }
      return;
    }

    const UUID_RE = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i;
    const CFG_KEY = 'ag_ko_remote_media_cfg';
    const COLLAPSED_KEY = 'ag_ko_remote_proj_collapsed';

    let cachedCfg = null;
    let projectsMap = {};
    let childIdsSet = new Set();
    let activeProjectId = '';
    let activeTab = 'threads'; // 'threads' | 'context' | 'new-thread'
    let threadsList = [];
    let selectedThreadId = '';
    let transcriptMsgs = [];
    let dropdownOpen = false;
    let paneCollapsed = false;
    let lastGroupSig = '';
    let archivedExpanded = false;
    let openActionProjId = '';
    let probingForeign = false;
    let lastProbedKey = '';
    let lastReverseProbedKey = '';
    let isGroupPointerActive = false;
    let pointerUnlockTimer = null;
    const PANE_W = 400;

    function unlockGroupPointer() {
      isGroupPointerActive = false;
      if (pointerUnlockTimer) { clearTimeout(pointerUnlockTimer); pointerUnlockTimer = null; }
    }

    function lockGroupPointer() {
      isGroupPointerActive = true;
      if (pointerUnlockTimer) clearTimeout(pointerUnlockTimer);
      pointerUnlockTimer = setTimeout(() => { isGroupPointerActive = false; pointerUnlockTimer = null; }, 1000);
    }

    try { paneCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1'; } catch {}

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}

    function getMediaCfg() {
      let base = cachedCfg || window.__agKoRemoteMediaCfg || null;
      if (!base) {
        try {
          const raw = localStorage.getItem(CFG_KEY);
          if (raw) base = JSON.parse(raw);
        } catch {}
      }
      if (!base) return null;
      if (typeof window.__agKoResolveMediaCfg === 'function') {
        return window.__agKoResolveMediaCfg(base);
      }
      const url = String(base.url || '').trim().replace(/\/+$/, '');
      const token = String(base.token || '').trim();
      return url ? { url, token, hosts: base.hosts || {} } : null;
    }

    function requestMediaCfg() {
      if (window === window.top && ipc) {
        ipc.invoke('ag-ko-get-remote-media-cfg').then(cfg => {
          if (cfg && (cfg.url || (cfg.hosts && Object.keys(cfg.hosts).length))) {
            cachedCfg = cfg;
            try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
            void refreshProjects();
          }
        }).catch(() => {});
      } else if (window !== window.top) {
        try { window.top.postMessage({ type: 'AG_KO_REMOTE_MEDIA_CFG_REQ' }, '*'); } catch {}
      }
    }

    window.addEventListener('message', ev => {
      if (ev && ev.data && ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG' && ev.data.cfg) {
        cachedCfg = ev.data.cfg;
        try { localStorage.setItem(CFG_KEY, JSON.stringify(cachedCfg)); } catch {}
        void refreshProjects();
      } else if (ev && ev.data && ev.data.type === 'AG_KO_REMOTE_HOST_CHANGED') {
        window.__agKoManualSessionHost = '';
        window.__agKoManualSessionLabel = '';
        lastProbedKey = '';
        lastReverseProbedKey = '';
        void refreshProjects();
      }
    });

    async function apiCall(path, method, bodyObj) {
      const cfg = getMediaCfg();
      if (!cfg || !cfg.url) return null;
      const sep = path.includes('?') ? '&' : '?';
      const url = `${cfg.url}${path}${sep}token=${encodeURIComponent(cfg.token || '')}`;
      const opts = { method: method || 'GET', headers: {} };
      if (bodyObj !== undefined) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(bodyObj);
      }
      const res = await fetch(url, opts);
      if (!res.ok) return null;
      return res.json();
    }

    function getCurrentConvId() {
      const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
      if (view) {
        const cid = view.getAttribute('data-cascade-id') || '';
        if (UUID_RE.test(cid)) return cid;
      }
      const m = UUID_RE.exec(location.pathname + ' ' + location.search + ' ' + location.hash);
      return m ? m[1] : '';
    }

    function openRemoteConv(convId) {
      if (!convId) return;
      const navigateSpa = () => {
        try {
          history.pushState({}, '', `/c/${convId}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch {}
      };
      const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${convId}"]`);
      if (row) {
        const wasHidden = row.classList.contains('ag-rct-hidden');
        if (wasHidden) row.classList.remove('ag-rct-hidden');
        const clickable = row.querySelector('a, button, [role="button"]') || row;
        try { clickable.click(); } catch {}
        if (wasHidden) row.classList.add('ag-rct-hidden');
        setTimeout(() => {
          if (getCurrentConvId() !== convId) navigateSpa();
        }, 120);
        return;
      }
      navigateSpa();
    }

    function detectAppLang() {
      try {
        const docLang = String(document.documentElement?.lang || '').trim().toLowerCase();
        if (docLang.startsWith('en')) return 'en';
        if (docLang.startsWith('ko')) return 'ko';
      } catch {}
      try {
        if (window.__agKoApplied) return 'ko';
      } catch {}
      try {
        const nav = String(navigator.language || '').toLowerCase();
        return nav.startsWith('ko') ? 'ko' : 'en';
      } catch {}
      return 'ko';
    }

    function sendContextToActiveChat(ctxText) {
      try {
        const editor = document.querySelector('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] textarea, [contenteditable="true"]');
        if (!editor) return false;
        const l = detectAppLang();
        const msg = (l === 'en' ? [
          '[Control Tower & Thread Shared Instructions Update]',
          'From now on, apply these updated instructions with top priority to this Control Tower and all child threads (forward to active threads via send_message and include in new thread Prompts):',
          '',
          ctxText.trim(),
          '',
          'Briefly confirm applied in one line and wait for the next instruction.',
        ] : [
          '[컨트롤 타워 & 스레드 공통 지침 업데이트]',
          '지금부터 이 컨트롤 타워와 모든 자식 스레드(진행 중인 스레드에는 send_message로 전달하고, 새로 생성할 스레드에는 Prompt에 포함)에 아래 수정된 지침을 최우선으로 적용하세요:',
          '',
          ctxText.trim(),
          '',
          '확인 후 짧게 반영 완료만 답하고 다음 지시를 기다리세요.',
        ]).join('\n');
        editor.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', msg);
        editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        setTimeout(() => {
          const sendBtn = document.querySelector('[data-testid="agent-input-box"] button[type="submit"], [data-testid="agent-input-box"] button[aria-label*="Send" i], [data-testid="agent-input-box"] button[aria-label*="전송"]');
          if (sendBtn && !sendBtn.disabled) sendBtn.click();
          else editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }, 120);
        return true;
      } catch { return false; }
    }

    function injectStyles() {
      if (document.getElementById('ag-ko-remote-proj-style')) return;
      const st = document.createElement('style');
      st.id = 'ag-ko-remote-proj-style';
      st.textContent = `
        html.ag-rct-pane-open #root,
        html.ag-rct-pane-open #root > div,
        html.ag-rct-pane-open #root .w-screen {
          width: calc(100vw - ${PANE_W}px) !important;
          max-width: calc(100vw - ${PANE_W}px) !important;
        }
        #ag-rct-group {
          display: flex !important;
          flex-direction: column !important;
          gap: 4px !important;
          width: 100% !important;
          padding: 8px 8px 10px 8px !important;
          margin-bottom: 4px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important;
          box-sizing: border-box !important;
          flex-shrink: 0 !important;
          max-height: 38vh !important;
          overflow-y: auto !important;
          position: relative !important;
          z-index: 2 !important;
        }
        .ag-rct-hdr { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 6px !important; padding: 2px 4px 4px 4px !important; }
        .ag-rct-title { display: inline-flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; font-weight: 700 !important; color: #a5b4fc !important; }
        .ag-rct-dot { width: 6px !important; height: 6px !important; border-radius: 50% !important; background: #818cf8 !important; box-shadow: 0 0 8px #818cf8 !important; flex-shrink: 0 !important; }
        .ag-rct-dot.running { background: #60a5fa !important; box-shadow: 0 0 8px #60a5fa !important; }
        .ag-rct-dot.idle { background: #22c55e !important; box-shadow: none !important; }
        .ag-rct-add { height: 22px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(129, 140, 248, 0.38) !important; background: rgba(99, 102, 241, 0.2) !important; color: #e0e7ff !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; }
        .ag-rct-item {
          display: flex !important; align-items: center !important; gap: 4px !important; width: 100% !important; min-width: 0 !important;
          padding: 0 6px 0 0 !important; border-radius: 8px !important; border: 1px solid rgba(129, 140, 248, 0.22) !important; border-left: 3px solid #6366f1 !important;
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.03)) !important;
          color: #e2e8f0 !important; font-size: 12.5px !important; font-weight: 500 !important; text-align: left !important; cursor: pointer !important; box-sizing: border-box !important; overflow: hidden !important; user-select: none !important; -webkit-app-region: no-drag !important;
        }
        .ag-rct-item.active { background: linear-gradient(90deg, rgba(99, 102, 241, 0.32), rgba(99, 102, 241, 0.12)) !important; border-color: rgba(165, 180, 252, 0.65) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-item-name { flex: 1 1 auto !important; min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        .ag-rct-empty { padding: 6px 8px !important; font-size: 11.5px !important; color: #64748b !important; }
        .ag-rct-item-wrap { display: flex !important; flex-direction: column !important; gap: 3px !important; width: 100% !important; }
        .ag-rct-item.archived { opacity: 0.76 !important; border-left-color: #64748b !important; background: rgba(148, 163, 184, 0.08) !important; }
        .ag-rct-item-main { display: flex !important; align-items: center !important; gap: 8px !important; flex: 1 1 auto !important; min-width: 0 !important; background: transparent !important; border: none !important; padding: 8px 6px 8px 10px !important; color: inherit !important; font: inherit !important; text-align: left !important; cursor: pointer !important; }
        .ag-rct-more { display: inline-flex !important; align-items: center !important; justify-content: center !important; width: 22px !important; height: 22px !important; border-radius: 5px !important; border: none !important; background: transparent !important; color: #94a3b8 !important; font-size: 13px !important; line-height: 1 !important; cursor: pointer !important; flex-shrink: 0 !important; }
        .ag-rct-more:hover { background: rgba(148, 163, 184, 0.2) !important; color: #f8fafc !important; }
        .ag-rct-actions { display: flex !important; align-items: center !important; gap: 6px !important; padding: 2px 4px 4px 10px !important; }
        .ag-rct-act-btn { flex: 1 1 auto !important; height: 24px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(148, 163, 184, 0.26) !important; background: rgba(30, 41, 59, 0.78) !important; color: #cbd5e1 !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; }
        .ag-rct-act-btn:hover { background: rgba(99, 102, 241, 0.24) !important; color: #f8fafc !important; }
        .ag-rct-act-btn.danger { border-color: rgba(248, 113, 113, 0.35) !important; color: #fca5a5 !important; }
        .ag-rct-act-btn.danger:hover { background: rgba(239, 68, 68, 0.22) !important; color: #fecaca !important; }
        .ag-rct-arch-toggle { display: flex !important; align-items: center !important; justify-content: space-between !important; width: 100% !important; padding: 5px 8px !important; margin-top: 2px !important; border-radius: 6px !important; border: 1px dashed rgba(148, 163, 184, 0.22) !important; background: transparent !important; color: #94a3b8 !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; box-sizing: border-box !important; }
        .ag-rct-arch-toggle:hover { background: rgba(148, 163, 184, 0.1) !important; color: #cbd5e1 !important; }
        .ag-rct-hidden { display: none !important; }
        .ag-ct-hidden-sysmsg { display: none !important; }
        .ag-rsteps-mini-badge { font-size: 10px !important; font-weight: 600 !important; padding: 1px 5px !important; border-radius: 999px !important; background: rgba(99, 102, 241, 0.22) !important; color: #c7d2fe !important; font-variant-numeric: tabular-nums !important; flex-shrink: 0 !important; }
        @keyframes ag-rsteps-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .ag-rsteps-card { display: none !important; flex-direction: column !important; gap: 6px !important; padding: 8px 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; background: rgba(15, 23, 42, 0.62) !important; flex-shrink: 0 !important; box-sizing: border-box !important; }
        .ag-rsteps-card.visible { display: flex !important; }
        .ag-rsteps-hdr { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 6px !important; cursor: pointer !important; user-select: none !important; }
        .ag-rsteps-hdr-left { display: inline-flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; font-weight: 700 !important; color: #cbd5e1 !important; }
        .ag-rsteps-badge { font-size: 10.5px !important; font-weight: 600 !important; padding: 1px 6px !important; border-radius: 999px !important; background: rgba(99, 102, 241, 0.24) !important; color: #c7d2fe !important; font-variant-numeric: tabular-nums !important; }
        .ag-rsteps-toggle { font-size: 11px !important; color: #94a3b8 !important; }
        .ag-rsteps-list { display: flex !important; flex-direction: column !important; gap: 4px !important; max-height: 170px !important; overflow-y: auto !important; }
        .ag-rsteps-row { display: flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; line-height: 1.35 !important; color: #e2e8f0 !important; }
        .ag-rsteps-row.done { color: #64748b !important; }
        .ag-rsteps-row.done .ag-rsteps-txt { text-decoration: line-through !important; }
        .ag-rsteps-row.in_progress { color: #f8fafc !important; font-weight: 600 !important; }
        .ag-rsteps-row.failed { color: #fca5a5 !important; }
        .ag-rsteps-row.skipped { color: #64748b !important; }
        .ag-rsteps-ico { width: 14px !important; height: 14px !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; flex-shrink: 0 !important; font-size: 11px !important; }
        .ag-rsteps-ico.done { color: #4ade80 !important; }
        .ag-rsteps-ico.pending { color: #64748b !important; }
        .ag-rsteps-ico.failed { color: #f87171 !important; }
        .ag-rsteps-ico.skipped { color: #64748b !important; }
        .ag-rsteps-spinner { width: 11px !important; height: 11px !important; border-radius: 50% !important; border: 2px solid rgba(96, 165, 250, 0.28) !important; border-top-color: #60a5fa !important; animation: ag-rsteps-spin 0.9s linear infinite !important; box-sizing: border-box !important; flex-shrink: 0 !important; }
        .ag-rsteps-num { font-size: 10.5px !important; color: #64748b !important; font-variant-numeric: tabular-nums !important; flex-shrink: 0 !important; }
        .ag-rsteps-txt { flex: 1 1 auto !important; min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        .ag-rsteps-tag { font-size: 10px !important; padding: 1px 5px !important; border-radius: 4px !important; flex-shrink: 0 !important; }
        .ag-rsteps-tag.in_progress { background: rgba(59, 130, 246, 0.22) !important; color: #93c5fd !important; }
        .ag-rsteps-tag.pending { background: rgba(148, 163, 184, 0.14) !important; color: #94a3b8 !important; }
        .ag-rsteps-tag.failed { background: rgba(239, 68, 68, 0.2) !important; color: #fca5a5 !important; }
        .ag-rsteps-tag.skipped { background: rgba(148, 163, 184, 0.12) !important; color: #64748b !important; }
        .ag-rsteps-more { align-self: flex-start !important; background: transparent !important; border: none !important; color: #818cf8 !important; font-size: 11px !important; font-weight: 600 !important; padding: 2px 0 !important; cursor: pointer !important; }
        .ag-rsteps-focus { font-size: 11.5px !important; color: #cbd5e1 !important; display: flex !important; align-items: center !important; gap: 6px !important; }

        #ag-rct-pane {
          position: fixed !important; top: 0 !important; right: 0 !important; bottom: 0 !important; width: ${PANE_W}px !important; z-index: 9500 !important;
          display: none !important; flex-direction: column !important; background: #0d1017 !important;
          border-left: 1px solid rgba(148, 163, 184, 0.16) !important; box-shadow: -8px 0 28px rgba(0, 0, 0, 0.35) !important; color: #e2e8f0 !important; box-sizing: border-box !important;
        }
        #ag-rct-pane.open { display: flex !important; }
        .ag-rct-tabs { display: flex !important; align-items: center !important; gap: 4px !important; height: 38px !important; padding: 0 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; background: #111520 !important; flex-shrink: 0 !important; }
        .ag-rct-tab { display: inline-flex !important; align-items: center !important; gap: 5px !important; height: 26px !important; padding: 0 10px !important; border-radius: 6px !important; border: 1px solid transparent !important; background: transparent !important; color: #94a3b8 !important; font-size: 12px !important; cursor: pointer !important; }
        .ag-rct-tab.active { background: rgba(99, 102, 241, 0.18) !important; border-color: rgba(129, 140, 248, 0.35) !important; color: #e0e7ff !important; font-weight: 600 !important; }
        .ag-rct-icon { width: 26px !important; height: 26px !important; border-radius: 6px !important; border: none !important; background: transparent !important; color: #94a3b8 !important; font-size: 14px !important; cursor: pointer !important; }
        .ag-rct-icon:hover { background: rgba(255, 255, 255, 0.08) !important; color: #fff !important; }
        .ag-rct-tbar { position: relative !important; display: flex !important; align-items: center !important; gap: 6px !important; height: 38px !important; padding: 0 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.12) !important; background: #0f131d !important; flex-shrink: 0 !important; }
        .ag-rct-select { display: flex !important; align-items: center !important; gap: 7px !important; flex: 1 1 auto !important; min-width: 0 !important; height: 26px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(148, 163, 184, 0.18) !important; background: rgba(255, 255, 255, 0.03) !important; color: #f1f5f9 !important; font-size: 12px !important; cursor: pointer !important; }
        .ag-rct-open-btn { height: 26px !important; padding: 0 9px !important; border-radius: 6px !important; border: 1px solid rgba(129, 140, 248, 0.38) !important; background: rgba(99, 102, 241, 0.2) !important; color: #e0e7ff !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; flex-shrink: 0 !important; }
        .ag-rct-dd { position: absolute !important; top: 38px !important; left: 8px !important; right: 8px !important; max-height: 260px !important; overflow-y: auto !important; background: #141926 !important; border: 1px solid rgba(129, 140, 248, 0.32) !important; border-radius: 10px !important; padding: 6px !important; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6) !important; z-index: 20 !important; }
        .ag-rct-dd-item { display: flex !important; align-items: center !important; gap: 8px !important; width: 100% !important; padding: 7px 9px !important; border-radius: 7px !important; border: none !important; background: transparent !important; color: #e2e8f0 !important; font-size: 12px !important; cursor: pointer !important; text-align: left !important; }
        .ag-rct-dd-item.selected { background: rgba(99, 102, 241, 0.22) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-body { flex: 1 1 auto !important; min-height: 0 !important; overflow-y: auto !important; padding: 12px !important; display: flex !important; flex-direction: column !important; gap: 10px !important; }
        .ag-rct-body.embed-mode { padding: 0 !important; overflow: hidden !important; gap: 0 !important; }
        .ag-rct-frame { width: 100% !important; height: 100% !important; flex: 1 1 auto !important; border: none !important; background: #0d1017 !important; display: block !important; }
        .ag-rct-msg { padding: 9px 11px !important; border-radius: 10px !important; font-size: 12.5px !important; line-height: 1.55 !important; white-space: pre-wrap !important; word-break: break-word !important; }
        .ag-rct-msg.user { background: rgba(99, 102, 241, 0.18) !important; border: 1px solid rgba(129, 140, 248, 0.28) !important; color: #e0e7ff !important; align-self: flex-end !important; max-width: 90% !important; }
        .ag-rct-msg.assistant { background: #141926 !important; border: 1px solid rgba(148, 163, 184, 0.14) !important; color: #e2e8f0 !important; }
        .ag-rct-input, .ag-rct-ta { width: 100% !important; padding: 8px 10px !important; border-radius: 8px !important; border: 1px solid rgba(148, 163, 184, 0.22) !important; background: #141926 !important; color: #f1f5f9 !important; font-size: 12.5px !important; box-sizing: border-box !important; }
        .ag-rct-ta { min-height: 150px !important; resize: vertical !important; line-height: 1.5 !important; }
        .ag-rct-primary { padding: 7px 14px !important; border-radius: 8px !important; border: none !important; background: #4f46e5 !important; color: #fff !important; font-size: 12px !important; font-weight: 600 !important; cursor: pointer !important; }
        .ag-rct-sec { padding: 7px 12px !important; border-radius: 8px !important; border: 1px solid rgba(148, 163, 184, 0.25) !important; background: transparent !important; color: #cbd5e1 !important; font-size: 12px !important; cursor: pointer !important; }
        #ag-rct-expand { position: fixed !important; top: 50% !important; right: 0 !important; transform: translateY(-50%) !important; z-index: 9501 !important; display: none !important; padding: 12px 6px !important; border-radius: 8px 0 0 8px !important; border: 1px solid rgba(129, 140, 248, 0.4) !important; border-right: none !important; background: #141926 !important; color: #c7d2fe !important; font-size: 12px !important; font-weight: 600 !important; writing-mode: vertical-rl !important; cursor: pointer !important; }
        #ag-rct-expand.visible { display: flex !important; }
        .ag-rct-modal-bg { position: fixed !important; inset: 0 !important; z-index: 2147483080 !important; background: rgba(5, 8, 15, 0.72) !important; display: flex !important; align-items: center !important; justify-content: center !important; }
        .ag-rct-modal { width: min(440px, 92vw) !important; padding: 18px !important; border-radius: 14px !important; background: #111622 !important; border: 1px solid rgba(129, 140, 248, 0.35) !important; display: flex !important; flex-direction: column !important; gap: 10px !important; color: #f1f5f9 !important; }
      `;
      (document.head || document.documentElement).appendChild(st);
    }

    let paneEl = null, expandEl = null, tabTh = null, tabThCnt = null, tabCtx = null, tabUsage = null, usageData = null, usageLoading = false, tbarEl = null, selDot = null, selTitle = null, openBtn = null, ddEl = null, bodyEl = null;
    let threadFrameEl = null, threadFrameConvId = '', threadFrameFallback = false;

    function buildThreadEmbedUrl(convId) {
      try {
        const u = new URL(location.href);
        if (/^\/c\/[a-f0-9-]{36}/i.test(u.pathname)) {
          u.pathname = '/';
        }
        u.searchParams.delete('ag_ct_embed');
        u.hash = `ag_ct_embed=${encodeURIComponent(convId)}`;
        return u.toString();
      } catch {
        return `/#ag_ct_embed=${encodeURIComponent(convId)}`;
      }
    }

    function isFrameErrorPage(fr) {
      try {
        const href = String(fr.contentWindow?.location?.href || '');
        if (!href || href === 'about:blank' || href.startsWith('chrome-error://')) return true;
        const doc = fr.contentDocument;
        if (!doc) return true;
        const title = String(doc.title || '');
        const bodyTxt = String(doc.body?.textContent || '').trim();
        if (/\b404\b|Error\s*404/i.test(title)) return true;
        if (/That['’]s an error|was not found on this server/i.test(bodyTxt.slice(0, 600))) return true;
        if (doc.body && doc.body.childElementCount === 0 && !bodyTxt) return true;
        return false;
      } catch {
        return true;
      }
    }

    function ensurePane() {
      if (paneEl && paneEl.isConnected) return;
      injectStyles();
      paneEl = document.createElement('div');
      paneEl.id = 'ag-rct-pane';
      paneEl.setAttribute('data-ag-ko-skip', '1');

      const tabs = document.createElement('div');
      tabs.className = 'ag-rct-tabs';
      tabTh = document.createElement('button');
      tabTh.type = 'button'; tabTh.className = 'ag-rct-tab active';
      const l1 = document.createElement('span'); l1.textContent = '스레드';
      tabThCnt = document.createElement('span'); tabThCnt.textContent = '0'; tabThCnt.style.cssText = 'font-size:10.5px;padding:0 5px;border-radius:999px;background:rgba(148,163,184,0.2);';
      tabTh.append(l1, tabThCnt);
      tabTh.addEventListener('click', () => { activeTab = 'threads'; dropdownOpen = false; renderPane(); });

      tabCtx = document.createElement('button');
      tabCtx.type = 'button'; tabCtx.className = 'ag-rct-tab'; tabCtx.textContent = '컨텍스트';
      tabCtx.addEventListener('click', () => { activeTab = 'context'; dropdownOpen = false; renderPane(); });

      const addT = document.createElement('button');
      addT.type = 'button'; addT.className = 'ag-rct-icon'; addT.textContent = '+'; addT.title = '새 스레드';
      addT.addEventListener('click', () => { activeTab = 'new-thread'; dropdownOpen = false; renderPane(); });

      const sp = document.createElement('div'); sp.style.flex = '1 1 auto';
      const refB = document.createElement('button'); refB.type = 'button'; refB.className = 'ag-rct-icon'; refB.textContent = '↻';
      refB.addEventListener('click', () => { void refreshThreads(); });
      const colB = document.createElement('button'); colB.type = 'button'; colB.className = 'ag-rct-icon'; colB.textContent = '◧';
      colB.addEventListener('click', () => { paneCollapsed = true; try { localStorage.setItem(COLLAPSED_KEY, '1'); } catch {} renderPane(); });
      tabUsage = document.createElement('button');
      tabUsage.type = 'button'; tabUsage.className = 'ag-rct-tab'; tabUsage.textContent = '사용량';
      tabUsage.addEventListener('click', () => { activeTab = 'usage'; dropdownOpen = false; void loadUsageData(); renderPane(); });
      tabs.append(tabTh, tabCtx, tabUsage, addT, sp, refB, colB);

      tbarEl = document.createElement('div');
      tbarEl.className = 'ag-rct-tbar';
      const selBtn = document.createElement('button'); selBtn.type = 'button'; selBtn.className = 'ag-rct-select';
      selDot = document.createElement('span'); selDot.className = 'ag-rct-dot idle';
      selTitle = document.createElement('span'); selTitle.className = 'ag-rct-item-name'; selTitle.textContent = '스레드 없음';
      const ch = document.createElement('span'); ch.textContent = '▾'; ch.style.color = '#94a3b8';
      selBtn.append(selDot, selTitle, ch);
      selBtn.addEventListener('click', ev => { ev.stopPropagation(); if (!threadsList.length) return; dropdownOpen = !dropdownOpen; renderDropdown(); });

      openBtn = document.createElement('button'); openBtn.type = 'button'; openBtn.className = 'ag-rct-open-btn'; openBtn.textContent = '열기';
      openBtn.addEventListener('click', () => { if (selectedThreadId) openRemoteConv(selectedThreadId); });

      ddEl = document.createElement('div'); ddEl.className = 'ag-rct-dd'; ddEl.style.display = 'none';
      tbarEl.append(selBtn, openBtn, ddEl);

      stepsCardEl = document.createElement('div'); stepsCardEl.className = 'ag-rsteps-card';
      bodyEl = document.createElement('div'); bodyEl.className = 'ag-rct-body';
      paneEl.append(tabs, tbarEl, stepsCardEl, bodyEl);
      document.body.appendChild(paneEl);

      expandEl = document.createElement('button');
      expandEl.id = 'ag-rct-expand'; expandEl.type = 'button'; expandEl.textContent = '스레드';
      expandEl.addEventListener('click', () => { paneCollapsed = false; try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {} renderPane(); });
      document.body.appendChild(expandEl);
    }

    function renderDropdown() {
      if (!ddEl) return;
      while (ddEl.firstChild) ddEl.removeChild(ddEl.firstChild);
      if (!dropdownOpen || !threadsList.length) { ddEl.style.display = 'none'; return; }
      ddEl.style.display = 'block';
      for (const th of threadsList) {
        const it = document.createElement('button');
        it.type = 'button';
        it.className = 'ag-rct-dd-item' + (th.id === selectedThreadId ? ' selected' : '');
        const d = document.createElement('span'); d.className = 'ag-rct-dot ' + (th.runState === 'RUN_STATE_RUNNING' ? 'running' : 'idle');
        const n = document.createElement('span'); n.className = 'ag-rct-item-name'; n.textContent = th.title || '스레드';
        if (Array.isArray(th.steps) && th.steps.length > 0) {
          const doneCnt = th.steps.filter(x => x.status === 'done' || x.status === 'completed').length;
          const b = document.createElement('span'); b.className = 'ag-rsteps-mini-badge'; b.textContent = `${doneCnt}/${th.steps.length}`;
          it.append(d, n, b);
        } else {
          it.append(d, n);
        }
        const s = document.createElement('span'); s.style.cssText = 'font-size:10.5px;color:#94a3b8;'; s.textContent = th.runState === 'RUN_STATE_RUNNING' ? '작업 중' : '대기';
        it.appendChild(s);
        it.addEventListener('click', ev => {
          ev.stopPropagation();
          selectedThreadId = th.id;
          transcriptSteps = []; transcriptFocus = ''; threadFrameFallback = false;
          dropdownOpen = false;
          void apiCall('/api/projects/update', 'POST', { id: activeProjectId, lastSelectedThreadId: selectedThreadId });
          void loadSelectedTranscript();
          renderPane();
        });
        ddEl.appendChild(it);
      }
    }

    let stepsCardEl = null;
    let stepsCollapsed = false;
    let stepsShowAll = false;
    let transcriptSteps = [];
    let transcriptFocus = '';

    function renderStepsCard(cur) {
      if (!stepsCardEl) return;
      while (stepsCardEl.firstChild) stepsCardEl.removeChild(stepsCardEl.firstChild);
      const steps = (Array.isArray(transcriptSteps) && transcriptSteps.length) ? transcriptSteps : (Array.isArray(cur?.steps) ? cur.steps : []);
      const focus = String(transcriptFocus || cur?.focus || '').trim();
      if (activeTab !== 'threads' || !cur || (!steps.length && !focus)) {
        stepsCardEl.classList.remove('visible');
        return;
      }
      stepsCardEl.classList.add('visible');

      if (!steps.length && focus) {
        const fRow = document.createElement('div'); fRow.className = 'ag-rsteps-focus';
        const sp = document.createElement('span'); sp.className = 'ag-rsteps-spinner';
        const ft = document.createElement('span'); ft.className = 'ag-rsteps-txt'; ft.textContent = `현재 작업: ${focus}`; ft.title = focus;
        fRow.append(sp, ft);
        stepsCardEl.appendChild(fRow);
        return;
      }

      const doneCnt = steps.filter(s => s.status === 'done' || s.status === 'completed').length;
      const hdr = document.createElement('div'); hdr.className = 'ag-rsteps-hdr';
      const left = document.createElement('span'); left.className = 'ag-rsteps-hdr-left';
      const ttl = document.createElement('span'); ttl.textContent = '작업 목록';
      const badge = document.createElement('span'); badge.className = 'ag-rsteps-badge'; badge.textContent = `${doneCnt}/${steps.length}`;
      left.append(ttl, badge);
      const tog = document.createElement('span'); tog.className = 'ag-rsteps-toggle'; tog.textContent = stepsCollapsed ? '▸ 펼치기' : '▾ 접기';
      hdr.append(left, tog);
      hdr.addEventListener('click', () => { stepsCollapsed = !stepsCollapsed; renderStepsCard(cur); });
      stepsCardEl.appendChild(hdr);
      if (stepsCollapsed) return;

      const list = document.createElement('div'); list.className = 'ag-rsteps-list';
      const limit = stepsShowAll ? steps.length : Math.min(5, steps.length);
      for (let i = 0; i < limit; i++) {
        const s = steps[i];
        const st = (s.status === 'completed') ? 'done' : (s.status || 'pending');
        const row = document.createElement('div'); row.className = 'ag-rsteps-row ' + st;
        const ico = document.createElement('span'); ico.className = 'ag-rsteps-ico ' + st;
        if (st === 'done') ico.textContent = '✓';
        else if (st === 'in_progress') { const sp = document.createElement('span'); sp.className = 'ag-rsteps-spinner'; ico.appendChild(sp); }
        else if (st === 'failed') ico.textContent = '✕';
        else if (st === 'skipped') ico.textContent = '−';
        else ico.textContent = '○';
        const num = document.createElement('span'); num.className = 'ag-rsteps-num'; num.textContent = `${i + 1}.`;
        const txt = document.createElement('span'); txt.className = 'ag-rsteps-txt'; txt.textContent = s.title; txt.title = s.title;
        row.append(ico, num, txt);
        if (st === 'in_progress' || st === 'pending' || st === 'failed' || st === 'skipped') {
          const tag = document.createElement('span'); tag.className = 'ag-rsteps-tag ' + st;
          tag.textContent = st === 'in_progress' ? '진행 중' : (st === 'pending' ? '예정' : (st === 'failed' ? '실패' : '건너뜀'));
          row.appendChild(tag);
        }
        list.appendChild(row);
      }
      stepsCardEl.appendChild(list);

      if (steps.length > 5) {
        const more = document.createElement('button'); more.type = 'button'; more.className = 'ag-rsteps-more';
        more.textContent = stepsShowAll ? '접기' : `${steps.length - 5}개 더 보기`;
        more.addEventListener('click', ev => { ev.stopPropagation(); stepsShowAll = !stepsShowAll; renderStepsCard(cur); });
        stepsCardEl.appendChild(more);
      }
    }

    function renderPane() {
      ensurePane();
      const isProj = Boolean(activeProjectId && projectsMap[activeProjectId]);
      if (!isProj) {
        paneEl.classList.remove('open');
        expandEl.classList.remove('visible');
        document.documentElement.classList.remove('ag-rct-pane-open');
        return;
      }
      if (paneCollapsed) {
        paneEl.classList.remove('open');
        expandEl.classList.add('visible');
        document.documentElement.classList.remove('ag-rct-pane-open');
        return;
      }
      paneEl.classList.add('open');
      expandEl.classList.remove('visible');
      document.documentElement.classList.add('ag-rct-pane-open');

      tabTh.classList.toggle('active', activeTab === 'threads');
      tabCtx.classList.toggle('active', activeTab === 'context');
      if (tabUsage) tabUsage.classList.toggle('active', activeTab === 'usage');
      tabThCnt.textContent = String(threadsList.length);

      if (activeTab === 'threads') {
        tbarEl.style.setProperty('display', 'flex', 'important');
        const cur = threadsList.find(t => t.id === selectedThreadId) || threadsList[0] || null;
        if (cur && cur.id !== selectedThreadId) {
          selectedThreadId = cur.id;
          threadFrameFallback = false;
        }
        if (cur) {
          selDot.style.display = 'inline-block';
          selDot.className = 'ag-rct-dot ' + (cur.runState === 'RUN_STATE_RUNNING' ? 'running' : 'idle');
          selTitle.textContent = cur.title || '스레드';
          openBtn.style.display = 'inline-flex';
          if (!threadFrameFallback) {
            bodyEl.classList.add('embed-mode');
            if (!threadFrameEl || threadFrameConvId !== cur.id || threadFrameEl.parentNode !== bodyEl) {
              while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
              const fr = document.createElement('iframe');
              fr.className = 'ag-rct-frame';
              fr.name = `ag-ct-thread-embed:${cur.id}`;
              fr.setAttribute('data-ag-ko-skip', '1');
              const targetConvId = cur.id;
              const triggerFallback = () => {
                if (selectedThreadId === targetConvId && fr === threadFrameEl) {
                  threadFrameFallback = true;
                  threadFrameEl = null;
                  threadFrameConvId = '';
                  renderPane();
                }
              };
              fr.addEventListener('error', triggerFallback);
              fr.addEventListener('load', () => {
                if (isFrameErrorPage(fr)) { triggerFallback(); return; }
                setTimeout(() => {
                  if (selectedThreadId !== targetConvId || fr !== threadFrameEl) return;
                  if (isFrameErrorPage(fr)) triggerFallback();
                }, 700);
              });
              fr.src = buildThreadEmbedUrl(cur.id);
              threadFrameEl = fr;
              threadFrameConvId = cur.id;
              bodyEl.appendChild(fr);
            }
          } else {
            bodyEl.classList.remove('embed-mode');
            while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
            if (transcriptMsgs.length) {
              for (const m of transcriptMsgs) {
                const box = document.createElement('div');
                box.className = 'ag-rct-msg ' + (m.role === 'user' ? 'user' : 'assistant');
                box.textContent = m.text;
                bodyEl.appendChild(box);
              }
              bodyEl.scrollTop = bodyEl.scrollHeight;
            } else {
              const emp = document.createElement('div');
              emp.style.cssText = 'margin:auto;text-align:center;color:#94a3b8;font-size:12px;';
              emp.textContent = cur.runState === 'RUN_STATE_RUNNING' ? '스레드가 작업 중입니다...' : '표시할 대화 기록이 아직 없습니다.';
              bodyEl.appendChild(emp);
            }
          }
        } else {
          bodyEl.classList.remove('embed-mode');
          threadFrameEl = null; threadFrameConvId = '';
          while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
          selDot.style.display = 'none';
          selTitle.textContent = '생성된 스레드 없음';
          openBtn.style.display = 'none';
          const emp = document.createElement('div');
          emp.style.cssText = 'margin:auto;text-align:center;color:#94a3b8;font-size:12px;line-height:1.6;white-space:pre-line;';
          emp.textContent = '가운데 컨트롤 타워에 작업을 지시하거나\n상단 + 버튼으로 스레드를 시작하세요.';
          bodyEl.appendChild(emp);
        }
        renderStepsCard(cur);
        renderDropdown();
      } else if (activeTab === 'context') {
        bodyEl.classList.remove('embed-mode');
        while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
        renderStepsCard(null);
        tbarEl.style.setProperty('display', 'none', 'important');
        const proj = projectsMap[activeProjectId];
        const l1 = document.createElement('div'); l1.style.cssText = 'font-size:11.5px;color:#94a3b8;font-weight:600;'; l1.textContent = '컨트롤 타워 이름';
        const tIn = document.createElement('input'); tIn.className = 'ag-rct-input'; tIn.value = proj.title || '';
        const l2 = document.createElement('div'); l2.style.cssText = 'font-size:11.5px;color:#94a3b8;font-weight:600;'; l2.textContent = '공유 컨텍스트 / 작업 지침 (컨트롤 타워 · 모든 스레드 공통)';
        const cTa = document.createElement('textarea'); cTa.className = 'ag-rct-ta'; cTa.value = proj.context || '';
        const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;';
        const msg = document.createElement('span'); msg.style.cssText = 'font-size:11.5px;color:#4ade80;';
        const sb = document.createElement('button'); sb.type = 'button'; sb.className = 'ag-rct-primary'; sb.textContent = '저장 및 즉시 반영';
        sb.addEventListener('click', async () => {
          const nextCtx = cTa.value.trim();
          const res = await apiCall('/api/projects/update', 'POST', { id: activeProjectId, title: tIn.value.trim(), context: nextCtx });
          if (res?.ok && res.project) {
            projectsMap[activeProjectId] = res.project;
            msg.textContent = '저장 및 즉시 반영됨';
            styleSidebar();
            if (nextCtx) setTimeout(() => sendContextToActiveChat(nextCtx), 60);
            setTimeout(() => { msg.textContent = ''; }, 2500);
          }
        });
        row.append(msg, sb);
        bodyEl.append(l1, tIn, l2, cTa, row);
      } else if (activeTab === 'usage') {
        bodyEl.classList.remove('embed-mode');
        while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
        renderStepsCard(null);
        tbarEl.style.setProperty('display', 'none', 'important');
        renderUsageTab(bodyEl);
      } else if (activeTab === 'new-thread') {
        bodyEl.classList.remove('embed-mode');
        while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
        renderStepsCard(null);
        tbarEl.style.setProperty('display', 'none', 'important');
        const l1 = document.createElement('div'); l1.style.cssText = 'font-size:11.5px;color:#94a3b8;font-weight:600;'; l1.textContent = '새 스레드 이름';
        const tIn = document.createElement('input'); tIn.className = 'ag-rct-input'; tIn.placeholder = '예: UI 수정, 버그 해결';
        const l2 = document.createElement('div'); l2.style.cssText = 'font-size:11.5px;color:#94a3b8;font-weight:600;'; l2.textContent = '첫 작업 지시 (선택)';
        const pTa = document.createElement('textarea'); pTa.className = 'ag-rct-ta'; pTa.placeholder = '이 스레드에 시킬 작업을 입력하세요...';
        const err = document.createElement('div'); err.style.cssText = 'font-size:11.5px;color:#f87171;';
        const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
        const cb = document.createElement('button'); cb.type = 'button'; cb.className = 'ag-rct-sec'; cb.textContent = '취소';
        cb.addEventListener('click', () => { activeTab = 'threads'; renderPane(); });
        const sb = document.createElement('button'); sb.type = 'button'; sb.className = 'ag-rct-primary'; sb.textContent = '스레드 시작';
        sb.addEventListener('click', async () => {
          sb.disabled = true; sb.textContent = '생성 중...'; err.textContent = '';
          const res = await apiCall('/api/projects/create-thread', 'POST', { projectConvId: activeProjectId, title: tIn.value.trim() || '새 스레드', prompt: pTa.value.trim() });
          if (res?.ok && res.thread) {
            selectedThreadId = res.thread.id;
            childIdsSet.add(res.thread.id);
            activeTab = 'threads';
            await refreshThreads();
            styleSidebar();
            renderPane();
          } else {
            err.textContent = res?.error || '스레드 생성 실패';
            sb.disabled = false; sb.textContent = '스레드 시작';
          }
        });
        row.append(cb, sb);
        bodyEl.append(l1, tIn, l2, pTa, err, row);
      }
    }

    function fmtUsageTok(n) {
      const v = Number(n || 0);
      const isEn = detectAppLang() === 'en';
      const unit = isEn ? ' tokens' : ' 토큰';
      if (!Number.isFinite(v) || v <= 0) return '0' + unit;
      const trimDec = (num, digits) => num.toFixed(digits).replace(/\.?0+$/, '');
      if (isEn) {
        if (v >= 1e9) return trimDec(v / 1e9, 2) + 'B' + unit;
        if (v >= 1e6) return trimDec(v / 1e6, v >= 1e7 ? 1 : 2) + 'M' + unit;
        if (v >= 1e3) return trimDec(v / 1e3, v >= 1e5 ? 0 : 1) + 'K' + unit;
        return Math.round(v).toLocaleString('en-US') + unit;
      }
      if (v >= 1e12) return trimDec(v / 1e12, 2) + '조' + unit;
      if (v >= 1e8) return trimDec(v / 1e8, 2) + '억' + unit;
      if (v >= 1e6) return Math.round(v / 1e4).toLocaleString('ko-KR') + '만' + unit;
      if (v >= 1e4) return trimDec(v / 1e4, 1) + '만' + unit;
      return Math.round(v).toLocaleString('ko-KR') + unit;
    }

    async function loadUsageData() {
      const pid = activeProjectId;
      if (!pid) { usageData = null; return; }
      usageLoading = true;
      if (activeTab === 'usage') renderPane();
      try {
        const res = await apiCall(`/api/projects/usage?conversationId=${encodeURIComponent(pid)}&days=7`, 'GET');
        if (pid === activeProjectId) usageData = (res && res.isControlTower) ? res : null;
      } catch {
        if (pid === activeProjectId) usageData = null;
      } finally {
        usageLoading = false;
        if (activeTab === 'usage') renderPane();
      }
    }

    function renderUsageTab(container) {
      const top = document.createElement('div');
      top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
      const h = document.createElement('div');
      h.style.cssText = 'font-size:12.5px;font-weight:700;color:#e0e7ff;';
      h.textContent = `컨트롤 타워 사용량 (스레드 포함 · ${usageData?.windowDays || 7}일)`;
      const rb = document.createElement('button');
      rb.type = 'button'; rb.className = 'ag-rct-sec'; rb.textContent = '새로고침';
      rb.addEventListener('click', () => { void loadUsageData(); });
      top.append(h, rb);
      container.appendChild(top);
      if (usageLoading && !usageData) {
        const ld = document.createElement('div'); ld.style.cssText = 'margin:auto;color:#94a3b8;font-size:12px;'; ld.textContent = '토큰 사용량 불러오는 중...';
        container.appendChild(ld); return;
      }
      if (!usageData) {
        const emp = document.createElement('div'); emp.style.cssText = 'margin:auto;color:#94a3b8;font-size:12px;'; emp.textContent = '사용량 데이터가 없습니다.';
        container.appendChild(emp); return;
      }
      const totNum = Number(usageData.totalTokens || 0);
      const sumBox = document.createElement('div');
      sumBox.style.cssText = 'padding:9px 11px;border-radius:9px;background:rgba(99,102,241,0.14);border:1px solid rgba(129,140,248,0.3);display:flex;justify-content:space-between;align-items:baseline;';
      const sumL = document.createElement('span'); sumL.style.cssText = 'font-size:11.5px;color:#cbd5e1;font-weight:600;';
      sumL.textContent = `전체 합계 (본체 + 스레드 ${(usageData.threads || []).length}개)`;
      const sumR = document.createElement('span'); sumR.style.cssText = 'font-size:15px;font-weight:700;color:#93c5fd;font-variant-numeric:tabular-nums;';
      sumR.textContent = `${fmtUsageTok(totNum)} (${totNum > 0 ? '100%' : '0%'})`;
      sumBox.append(sumL, sumR);
      container.appendChild(sumBox);
      const baseTotal = Math.max(1, totNum);
      const rows = [
        { label: `본체 · ${usageData.controlTower?.title || usageData.title || '컨트롤 타워'}`, data: usageData.controlTower || {}, accent: '#60a5fa' },
        ...((usageData.threads || []).map(t => ({ label: t.title || '스레드', data: t, accent: '#a78bfa' }))),
      ];
      for (const item of rows) {
        const d = item.data || {};
        const tok = Number(d.totalTokens || 0);
        const pct = totNum > 0 ? Math.min(100, (tok / baseTotal) * 100) : 0;
        const pctLabel = totNum > 0 ? `${pct.toFixed(1)}%` : '0%';
        const card = document.createElement('div');
        card.style.cssText = 'padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.55);border:1px solid rgba(148,163,184,0.14);display:flex;flex-direction:column;gap:4px;';
        const rTop = document.createElement('div'); rTop.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;';
        const rName = document.createElement('span'); rName.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e2e8f0;font-weight:600;'; rName.textContent = item.label;
        const rVal = document.createElement('span'); rVal.style.cssText = 'font-variant-numeric:tabular-nums;color:#c7d2fe;font-weight:600;flex-shrink:0;'; rVal.textContent = `${fmtUsageTok(tok)} (${pctLabel})`;
        rTop.append(rName, rVal);
        const track = document.createElement('div'); track.style.cssText = 'height:5px;border-radius:3px;background:rgba(148,163,184,0.18);overflow:hidden;';
        const fill = document.createElement('div'); fill.style.cssText = `height:100%;width:${tok > 0 ? Math.max(2, pct).toFixed(1) : '0'}%;background:${item.accent};`;
        track.appendChild(fill);
        const sub = document.createElement('div'); sub.style.cssText = 'font-size:10.5px;color:#94a3b8;font-variant-numeric:tabular-nums;';
        sub.textContent = `입력 ${Number(d.inputTokens || 0).toLocaleString('ko-KR')} · 캐시 ${Number(d.cacheReadTokens || 0).toLocaleString('ko-KR')} · 출력 ${Number(d.outputTokens || 0).toLocaleString('ko-KR')}`;
        card.append(rTop, track, sub);
        container.appendChild(card);
      }
    }

    function openCreateModal() {
      const bg = document.createElement('div'); bg.className = 'ag-rct-modal-bg'; bg.setAttribute('data-ag-ko-skip', '1');
      const m = document.createElement('div'); m.className = 'ag-rct-modal';
      const h = document.createElement('div'); h.style.cssText = 'font-size:15px;font-weight:700;color:#e0e7ff;'; h.textContent = '새 컨트롤 타워 만들기';
      const tIn = document.createElement('input'); tIn.className = 'ag-rct-input'; tIn.placeholder = '컨트롤 타워 이름';
      const cTa = document.createElement('textarea'); cTa.className = 'ag-rct-ta'; cTa.placeholder = '공유 컨텍스트 / 작업 규칙 (선택)';
      const err = document.createElement('div'); err.style.cssText = 'font-size:11.5px;color:#f87171;';
      const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cb = document.createElement('button'); cb.type = 'button'; cb.className = 'ag-rct-sec'; cb.textContent = '취소';
      cb.addEventListener('click', () => bg.remove());
      const sb = document.createElement('button'); sb.type = 'button'; sb.className = 'ag-rct-primary'; sb.textContent = '생성';
      sb.addEventListener('click', async () => {
        const title = tIn.value.trim();
        if (!title) { err.textContent = '이름을 입력하세요.'; return; }
        sb.disabled = true; sb.textContent = '생성 중...'; err.textContent = '';
        const res = await apiCall('/api/projects/create', 'POST', { title, context: cTa.value.trim(), lang: detectAppLang() });
        if (res?.ok && res.project) {
          projectsMap[res.project.id] = res.project;
          paneCollapsed = false;
          bg.remove();
          styleSidebar();
          openRemoteConv(res.project.id);
          setTimeout(() => checkActive(true), 300);
        } else {
          err.textContent = res?.error || '생성 실패 (PC 연결 확인)';
          sb.disabled = false; sb.textContent = '생성';
        }
      });
      row.append(cb, sb);
      m.append(h, tIn, cTa, err, row);
      bg.appendChild(m);
      bg.addEventListener('click', ev => { if (ev.target === bg) bg.remove(); });
      document.body.appendChild(bg);
      setTimeout(() => tIn.focus(), 40);
    }

    const SYS_PROMPT_HIDE_RE = /컨트롤 타워\(오케스트레이터\) 세션입니다\.|^\[컨트롤 타워 & 스레드 공통 지침 업데이트\]|Control Tower \(orchestrator\) session\.|^\[Control Tower & Thread Shared Instructions Update\]/;
    function hideControlTowerSystemBubbles() {
      const bubbles = document.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="user-message-content"]');
      for (let i = 0; i < bubbles.length; i++) {
        const el = bubbles[i];
        if (el.classList.contains('ag-ct-hidden-sysmsg')) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || !SYS_PROMPT_HIDE_RE.test(txt)) continue;
        const target = el.closest('[data-testid="user-message-bubble"]') || el;
        target.classList.add('ag-ct-hidden-sysmsg');
      }
    }

    function mountGroupForSidebar(group, sidebar) {
      if (!group || !sidebar) return;
      const parent = sidebar.parentNode;
      let canMountBefore = Boolean(parent && parent !== document.body && parent !== document.documentElement);
      if (canMountBefore) {
        try {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
          if (cs && cs.display && cs.display.includes('flex') && cs.flexDirection === 'row') {
            canMountBefore = false;
          }
        } catch {}
      }
      if (canMountBefore) {
        if (group.parentNode !== parent || group.nextSibling !== sidebar) {
          parent.insertBefore(group, sidebar);
        }
      } else if (group.parentNode !== sidebar || sidebar.firstChild !== group) {
        sidebar.insertBefore(group, sidebar.firstChild);
      }
    }

    function isVirtualizedSidebarRow(row) {
      let el = row;
      for (let d = 0; d < 3 && el && el !== document.body; d++, el = el.parentElement) {
        const st = el.style;
        if (st && ((st.position === 'absolute') || (st.transform && st.transform.includes('translateY')))) {
          return true;
        }
      }
      return false;
    }

    function findSidebarContainer() {
      const list = document.querySelectorAll('[data-testid="conversation-list-sidebar"]');
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (el.offsetParent !== null || el.getBoundingClientRect().height > 0) return el;
      }
      if (list.length) return list[0];
      const anyRow = document.querySelector('[data-testid="conversation-row-sidebar"]');
      if (anyRow) {
        return anyRow.closest('[role="navigation"], aside, nav') || anyRow.parentElement;
      }
      return null;
    }

    function clearUnmatchedSidebar() {
      projectsMap = {};
      childIdsSet = new Set();
      activeProjectId = '';
      lastGroupSig = '';
      const g = document.getElementById('ag-rct-group');
      if (g) g.remove();
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"].ag-rct-hidden');
      for (let i = 0; i < rows.length; i++) rows[i].classList.remove('ag-rct-hidden');
      renderPane();
    }

    function getSidebarConvIds() {
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      const ids = [];
      for (let i = 0; i < rows.length; i++) {
        const cid = rows[i].getAttribute('data-cascade-id') || '';
        if (cid) ids.push(cid);
      }
      return ids;
    }

    function hasForeignProjectsMismatch() {
      const projIds = Object.keys(projectsMap || {});
      if (!projIds.length) return false;
      const curCid = getCurrentConvId();
      if (curCid && (projectsMap[curCid] || childIdsSet.has(curCid))) return false;
      const sidebarIds = getSidebarConvIds();
      if (sidebarIds.length < 3) return false;
      for (let i = 0; i < sidebarIds.length; i++) {
        const cid = sidebarIds[i];
        if (projectsMap[cid] || childIdsSet.has(cid)) return false;
      }
      return true;
    }

    async function probeMatchingHostForSidebar(currentCfg, opts) {
      if (probingForeign) return false;
      const requireExactOnly = Boolean(opts && opts.requireExactOnly);
      const hostMap = (currentCfg && currentCfg.hosts && typeof currentCfg.hosts === 'object') ? currentCfg.hosts : {};
      const availHosts = Object.entries(hostMap).filter(([, h]) => h && h.url);
      const curUrl = String(currentCfg?.url || '').trim().replace(/\/+$/, '');
      const curKey = String(currentCfg?.hostKey || '').trim();
      const candidates = availHosts.filter(([hk, h]) => {
        const u = String(h.url || '').trim().replace(/\/+$/, '');
        if (!u) return false;
        if (curKey && hk === curKey) return false;
        if (curUrl && u === curUrl) return false;
        return true;
      });
      if (!candidates.length) return false;

      const sidebarIds = getSidebarConvIds();
      const curCid = getCurrentConvId();
      if (requireExactOnly && !sidebarIds.length && !curCid) return false;
      const sidebarSig = (sidebarIds.length ? sidebarIds.slice(0, 8).join(',') : curCid);
      const probeKey = `${requireExactOnly ? 'EMPTY' : 'MISMATCH'}|${curKey || curUrl}|${sidebarSig}`;
      if (requireExactOnly) {
        if (probeKey === lastReverseProbedKey) return false;
        lastReverseProbedKey = probeKey;
      } else {
        if (probeKey === lastProbedKey) return false;
        lastProbedKey = probeKey;
      }
      probingForeign = true;

      try {
        const fallbackToken = String(currentCfg?.token || '').trim();
        let bestExact = null;
        let bestEmpty = null;

        for (const [hk, h] of candidates) {
          const baseUrl = String(h.url || '').trim().replace(/\/+$/, '');
          const token = String(h.token || '').trim() || fallbackToken;
          try {
            const res = await fetch(`${baseUrl}/api/projects?token=${encodeURIComponent(token)}`, { method: 'GET' });
            if (!res.ok) continue;
            const data = await res.json();
            if (!data || typeof data !== 'object') continue;
            const pMap = data.projects || {};
            const cSet = new Set(data.childIds || []);
            const pIds = Object.keys(pMap);
            const hasExact = (curCid && (pMap[curCid] || cSet.has(curCid)))
              || sidebarIds.some(id => pMap[id] || cSet.has(id));
            if (hasExact) {
              bestExact = { hk, url: baseUrl, projects: pMap, childIds: cSet };
              break;
            }
            if (!requireExactOnly && pIds.length === 0 && !bestEmpty) {
              bestEmpty = { hk, url: baseUrl, projects: pMap, childIds: cSet };
            }
          } catch {}
        }

        const chosen = requireExactOnly ? bestExact : (bestExact || bestEmpty);
        if (!chosen) return false;

        window.__agKoManualSessionHost = chosen.hk;
        projectsMap = chosen.projects;
        childIdsSet = chosen.childIds;
        activeProjectId = '';
        lastResolvedUrl = chosen.url;
        lastGroupSig = '';
        styleSidebar();
        checkActive(false);
        return true;
      } finally {
        probingForeign = false;
      }
    }

    function styleSidebar(forceRebuild) {
      const cfg = getMediaCfg();
      if (!cfg) {
        if (document.getElementById('ag-rct-group')) clearUnmatchedSidebar();
        return;
      }
      injectStyles();
      hideControlTowerSystemBubbles();
      if (hasForeignProjectsMismatch()) {
        const g = document.getElementById('ag-rct-group');
        if (g) g.remove();
        const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"].ag-rct-hidden');
        for (let i = 0; i < rows.length; i++) rows[i].classList.remove('ag-rct-hidden');
        void probeMatchingHostForSidebar(cfg, { requireExactOnly: false });
        return;
      }
      if (Object.keys(projectsMap || {}).length === 0 && cfg.hosts && Object.keys(cfg.hosts).length > 1) {
        void probeMatchingHostForSidebar(cfg, { requireExactOnly: true });
      }
      const sidebar = findSidebarContainer();
      if (sidebar) {
        let group = document.getElementById('ag-rct-group');
        let recreated = false;
        if (!group) {
          recreated = true;
          group = document.createElement('div');
          group.id = 'ag-rct-group';
          group.setAttribute('data-ag-ko-skip', '1');
          group.addEventListener('pointerdown', lockGroupPointer, true);
          group.addEventListener('pointerup', unlockGroupPointer, true);
          group.addEventListener('pointercancel', unlockGroupPointer, true);
          const hdr = document.createElement('div'); hdr.className = 'ag-rct-hdr';
          const tw = document.createElement('span'); tw.className = 'ag-rct-title';
          const dt = document.createElement('span'); dt.className = 'ag-rct-dot';
          const tt = document.createElement('span'); tt.textContent = '컨트롤 타워';
          tw.append(dt, tt);
          const ab = document.createElement('button'); ab.type = 'button'; ab.className = 'ag-rct-add'; ab.textContent = '＋ 새로 만들기';
          ab.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); openCreateModal(); });
          hdr.append(tw, ab);
          const ls = document.createElement('div'); ls.className = 'ag-rct-list'; ls.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
          group.append(hdr, ls);
        }
        mountGroupForSidebar(group, sidebar);

        function getCtLabels() {
          const isEn = detectAppLang() === 'en';
          return isEn
            ? {
                ct: 'Control Tower',
                archive: 'Archive',
                unarchive: 'Unarchive',
                del: 'Delete',
                archived: 'Archived',
                more: 'Manage',
                emptyAll: 'No Control Towers yet',
                emptyActive: 'No active Control Towers',
                confirmDel: name => `Delete Control Tower "${name}"?\n(Only removed from Control Tower list; chat history stays intact)`,
              }
            : {
                ct: '컨트롤 타워',
                archive: '보관',
                unarchive: '보관 해제',
                del: '삭제',
                archived: '보관됨',
                more: '관리',
                emptyAll: '생성된 컨트롤 타워가 없습니다',
                emptyActive: '활성 컨트롤 타워가 없습니다',
                confirmDel: name => `"${name}" 컨트롤 타워를 삭제할까요?\n(컨트롤 타워 목록에서만 제거되며 대화 기록은 유지됩니다)`,
              };
        }

        const buildItemEl = (proj, lbl) => {
          const wrap = document.createElement('div');
          wrap.className = 'ag-rct-item-wrap';
          const row = document.createElement('div');
          row.className = 'ag-rct-item' + (proj.id === activeProjectId ? ' active' : '') + (proj.archived ? ' archived' : '');
          row.setAttribute('data-proj-id', proj.id);
          const mainBtn = document.createElement('button');
          mainBtn.type = 'button';
          mainBtn.className = 'ag-rct-item-main';
          const d = document.createElement('span'); d.className = 'ag-rct-dot';
          const n = document.createElement('span'); n.className = 'ag-rct-item-name'; n.textContent = proj.title || lbl.ct;
          mainBtn.append(d, n);
          row.addEventListener('click', ev => {
            if (ev.target && ev.target.closest && ev.target.closest('.ag-rct-more')) return;
            ev.preventDefault(); ev.stopPropagation();
            unlockGroupPointer();
            openRemoteConv(proj.id); setTimeout(() => checkActive(false), 120);
          });

          const moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'ag-rct-more';
          moreBtn.textContent = '⋯';
          moreBtn.title = lbl.more;
          moreBtn.addEventListener('click', ev => {
            ev.preventDefault(); ev.stopPropagation();
            unlockGroupPointer();
            openActionProjId = openActionProjId === proj.id ? '' : proj.id;
            lastGroupSig = '';
            styleSidebar(true);
          });
          row.append(mainBtn, moreBtn);
          wrap.appendChild(row);

          if (openActionProjId === proj.id) {
            const bar = document.createElement('div');
            bar.className = 'ag-rct-actions';
            const archBtn = document.createElement('button');
            archBtn.type = 'button';
            archBtn.className = 'ag-rct-act-btn';
            archBtn.textContent = proj.archived ? lbl.unarchive : lbl.archive;
            archBtn.addEventListener('click', async ev => {
              ev.preventDefault(); ev.stopPropagation();
              const nextArch = !proj.archived;
              const res = await apiCall('/api/projects/archive', 'POST', { id: proj.id, archived: nextArch });
              if (res?.ok && res.project) {
                projectsMap[proj.id] = res.project;
                openActionProjId = '';
                if (nextArch) archivedExpanded = true;
                lastGroupSig = '';
                styleSidebar();
              }
            });
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'ag-rct-act-btn danger';
            delBtn.textContent = lbl.del;
            delBtn.addEventListener('click', async ev => {
              ev.preventDefault(); ev.stopPropagation();
              if (!window.confirm(lbl.confirmDel(proj.title || lbl.ct))) return;
              const res = await apiCall('/api/projects/delete', 'POST', { id: proj.id });
              if (res?.ok) {
                delete projectsMap[proj.id];
                openActionProjId = '';
                if (activeProjectId === proj.id) {
                  activeProjectId = '';
                  threadsList = [];
                  selectedThreadId = '';
                  renderPane();
                }
                lastGroupSig = '';
                styleSidebar();
                void refreshProjects();
              }
            });
            bar.append(archBtn, delBtn);
            wrap.appendChild(bar);
          }
          return wrap;
        };

        const lbl = getCtLabels();
        const items = Object.values(projectsMap || {}).sort((a, b) => String(b?.createdAt || '').localeCompare(String(a?.createdAt || '')));
        const activeItems = items.filter(p => !p?.archived);
        const archivedItems = items.filter(p => Boolean(p?.archived));
        const sig = `${archivedExpanded ? '1' : '0'}|${openActionProjId}|` + items.map(p => `${p.id}:${p.title}:${p.archived ? 1 : 0}`).join('|');
        const ls = group.querySelector('.ag-rct-list');
        const needRebuild = recreated || sig !== lastGroupSig || (ls && ls.childElementCount === 0);
        if (needRebuild && (!isGroupPointerActive || recreated || forceRebuild)) {
          lastGroupSig = sig;
          if (ls) {
            while (ls.firstChild) ls.removeChild(ls.firstChild);
            if (!items.length) {
              const empty = document.createElement('div');
              empty.className = 'ag-rct-empty';
              empty.textContent = lbl.emptyAll;
              ls.appendChild(empty);
            } else {
              if (!activeItems.length) {
                const empty = document.createElement('div');
                empty.className = 'ag-rct-empty';
                empty.textContent = lbl.emptyActive;
                ls.appendChild(empty);
              } else {
                for (const proj of activeItems) ls.appendChild(buildItemEl(proj, lbl));
              }
              if (archivedItems.length > 0) {
                const archToggle = document.createElement('button');
                archToggle.type = 'button';
                archToggle.className = 'ag-rct-arch-toggle';
                archToggle.textContent = `${archivedExpanded ? '▾' : '▸'} ${lbl.archived} (${archivedItems.length})`;
                archToggle.addEventListener('click', ev => {
                  ev.preventDefault(); ev.stopPropagation();
                  unlockGroupPointer();
                  archivedExpanded = !archivedExpanded;
                  lastGroupSig = '';
                  styleSidebar(true);
                });
                ls.appendChild(archToggle);
                if (archivedExpanded) {
                  for (const proj of archivedItems) ls.appendChild(buildItemEl(proj, lbl));
                }
              }
            }
          }
        } else if (ls) {
          const cardEls = ls.querySelectorAll('.ag-rct-item[data-proj-id]');
          for (let i = 0; i < cardEls.length; i++) {
            cardEls[i].classList.toggle('active', cardEls[i].getAttribute('data-proj-id') === activeProjectId);
          }
        }
      }
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      for (let i = 0; i < rows.length; i++) {
        const cid = rows[i].getAttribute('data-cascade-id') || '';
        if ((projectsMap[cid] || childIdsSet.has(cid)) && !isVirtualizedSidebarRow(rows[i])) {
          rows[i].classList.add('ag-rct-hidden');
        } else {
          rows[i].classList.remove('ag-rct-hidden');
        }
      }
    }

    async function loadSelectedTranscript() {
      const tid = selectedThreadId;
      if (!tid) { transcriptMsgs = []; transcriptSteps = []; transcriptFocus = ''; return; }
      const curTh = threadsList.find(t => t.id === tid);
      const rs = curTh?.runState ? `&runState=${encodeURIComponent(curTh.runState)}` : '';
      const res = await apiCall(`/api/projects/transcript?conversationId=${encodeURIComponent(tid)}${rs}&lang=${encodeURIComponent(detectAppLang())}`, 'GET');
      if (tid !== selectedThreadId) return;
      transcriptMsgs = Array.isArray(res?.messages) ? res.messages : [];
      transcriptSteps = Array.isArray(res?.steps) ? res.steps : [];
      transcriptFocus = String(res?.focus || '').trim();
      if (activeTab === 'threads') renderPane();
    }

    async function refreshThreads() {
      const pid = activeProjectId;
      if (!pid || !projectsMap[pid]) return;
      const res = await apiCall(`/api/projects/threads?projectConvId=${encodeURIComponent(pid)}&lang=${encodeURIComponent(detectAppLang())}`, 'GET');
      if (pid !== activeProjectId) return;
      const next = Array.isArray(res?.threads) ? res.threads : [];
      for (const t of next) { if (t?.id) childIdsSet.add(t.id); }
      threadsList = next;
      if (!selectedThreadId || !threadsList.some(t => t.id === selectedThreadId)) {
        selectedThreadId = projectsMap[pid]?.lastSelectedThreadId && threadsList.some(t => t.id === projectsMap[pid].lastSelectedThreadId)
          ? projectsMap[pid].lastSelectedThreadId
          : (threadsList[0]?.id || '');
      }
      if (tabThCnt) tabThCnt.textContent = String(threadsList.length);
      if (activeTab === 'threads') {
        await loadSelectedTranscript();
      }
    }

    let lastResolvedUrl = '';
    async function refreshProjects() {
      const cfg = getMediaCfg();
      const nextUrl = cfg?.url || '';
      if (!nextUrl) {
        if (lastResolvedUrl || Object.keys(projectsMap).length || document.getElementById('ag-rct-group')) {
          clearUnmatchedSidebar();
        }
        lastResolvedUrl = '';
        return;
      }
      if (nextUrl !== lastResolvedUrl) {
        clearUnmatchedSidebar();
      }
      lastResolvedUrl = nextUrl;
      const res = await apiCall('/api/projects', 'GET');
      if (!res) {
        clearUnmatchedSidebar();
        return;
      }
      projectsMap = res.projects || {};
      childIdsSet = new Set(res.childIds || []);
      if (hasForeignProjectsMismatch()) {
        const switched = await probeMatchingHostForSidebar(cfg, { requireExactOnly: false });
        if (switched) return;
      } else if (Object.keys(projectsMap).length === 0) {
        const switched = await probeMatchingHostForSidebar(cfg, { requireExactOnly: true });
        if (switched) return;
      }
      styleSidebar();
      checkActive(false);
    }

    function checkActive(force) {
      const cid = getCurrentConvId();
      const next = (cid && projectsMap[cid]) ? cid : '';
      if (next !== activeProjectId || force) {
        activeProjectId = next;
        dropdownOpen = false;
        activeTab = 'threads';
        threadsList = [];
        transcriptMsgs = [];
        selectedThreadId = projectsMap[activeProjectId]?.lastSelectedThreadId || '';
        styleSidebar();
        renderPane();
        if (activeProjectId) void refreshThreads();
      }
    }

    let styleRaf = false;
    function scheduleStyleSidebar() {
      if (styleRaf) return;
      styleRaf = true;
      requestAnimationFrame(() => {
        styleRaf = false;
        styleSidebar();
      });
    }

    document.addEventListener('click', () => { if (dropdownOpen) { dropdownOpen = false; renderDropdown(); } });
    const start = () => {
      if (!getMediaCfg()) {
        requestMediaCfg();
        setTimeout(() => { if (!getMediaCfg()) requestMediaCfg(); }, 800);
        setTimeout(() => { if (!getMediaCfg()) requestMediaCfg(); }, 2500);
      }
      void refreshProjects();
      new MutationObserver(() => { scheduleStyleSidebar(); }).observe(document.documentElement, { childList: true, subtree: true });
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (!getMediaCfg()) { requestMediaCfg(); return; }
        const sidebar = findSidebarContainer();
        const group = document.getElementById('ag-rct-group');
        const properlyMounted = group && sidebar && (
          (group.parentNode === sidebar.parentNode && group.nextSibling === sidebar) ||
          (group.parentNode === sidebar && sidebar.firstChild === group)
        );
        if (sidebar && !properlyMounted) {
          styleSidebar();
        }
      }, 1500);
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const cid = getCurrentConvId();
        if ((cid && projectsMap[cid] ? cid : '') !== activeProjectId) checkActive(false);
        else if (activeProjectId) void refreshThreads();
      }, 3500);
      setInterval(() => {
        if (document.visibilityState === 'visible') void refreshProjects();
      }, 15000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] remote_project_mode failed', e); } catch {}
  }
})();
