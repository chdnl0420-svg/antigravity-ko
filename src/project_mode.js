;/* ==== Antigravity PC 커스텀: 프로젝트(컨트롤 타워) 모드 & 우측 스레드 패널 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__agKoRemotePreload) return;
    const isLocalApp = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(location.origin);
    if (!isLocalApp) return;

    // 우측 스레드 WebContentsView 내부에서는 중첩 UI를 띄우지 않음
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) return;
    if (window.__agKoProjectModeInstalled) return;
    window.__agKoProjectModeInstalled = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}
    if (!ipc) return;

    const UUID_PATH_RE = /^\/c\/([a-f0-9-]{36})(?:\/|$)/i;
    const WIDTH_KEY = 'ag_ko_proj_pane_width';
    const COLLAPSED_KEY = 'ag_ko_proj_pane_collapsed';

    let projectsMap = {}; // id -> project
    let childIdsSet = new Set();
    let activeProjectId = '';
    let activeTab = 'threads'; // 'threads' | 'context' | 'new-thread'
    let threadsList = [];
    let selectedThreadId = '';
    let dropdownOpen = false;
    let modalOpen = false;
    let resizingPane = false;
    let lastRemoteActive = false;
    let paneCollapsed = false;
    let paneWidth = 460;

    try {
      const w = parseInt(localStorage.getItem(WIDTH_KEY) || '460', 10);
      if (isFinite(w) && w >= 320 && w <= 820) paneWidth = w;
      paneCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1';
    } catch {}

    function getCurrentConvId() {
      const m = UUID_PATH_RE.exec(location.pathname || '');
      return m ? m[1] : '';
    }

    function isRemoteTabActive() {
      const activeTabBtn = document.querySelector('.ag-ko-st-bar .ag-ko-st-tab[data-active="true"]');
      if (activeTabBtn && /원격/.test(activeTabBtn.textContent || '')) return true;
      try {
        if (sessionStorage.getItem('ag_ko_sidebar_tab') === 'remote') return true;
      } catch {}
      return false;
    }

    function openLocalConv(convId) {
      if (!convId) return;
      const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${convId}"] a, [data-testid="conversation-row-sidebar"][data-cascade-id="${convId}"]`);
      if (row) {
        row.click();
        return;
      }
      history.pushState({}, '', `/c/${convId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }

    function injectStyles() {
      if (document.getElementById('ag-ko-project-mode-style')) return;
      const st = document.createElement('style');
      st.id = 'ag-ko-project-mode-style';
      st.textContent = `
        /* 우측 스레드 패널 열림 시 메인 앱(w-screen) 폭을 자동으로 줄여 가림 방지 */
        html.ag-proj-pane-open #root,
        html.ag-proj-pane-open #root > div,
        html.ag-proj-pane-open #root .w-screen {
          width: calc(100vw - var(--ag-proj-pane-w, 0px)) !important;
          max-width: calc(100vw - var(--ag-proj-pane-w, 0px)) !important;
        }

        /* 왼쪽 사이드바 상단: 컨트롤 타워 전용 그룹 */
        #ag-ko-ct-group {
          display: flex !important;
          flex-direction: column !important;
          gap: 4px !important;
          width: 100% !important;
          padding: 8px 8px 10px 8px !important;
          margin-bottom: 6px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important;
          box-sizing: border-box !important;
          flex-shrink: 0 !important;
        }
        .ag-ct-group-hdr {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          gap: 6px !important;
          padding: 2px 4px 4px 4px !important;
          user-select: none !important;
        }
        .ag-ct-group-title {
          display: inline-flex !important;
          align-items: center !important;
          gap: 6px !important;
          font-size: 11.5px !important;
          font-weight: 700 !important;
          color: #a5b4fc !important;
          letter-spacing: 0.02em !important;
        }
        .ag-ct-group-dot {
          width: 6px !important;
          height: 6px !important;
          border-radius: 50% !important;
          background: #818cf8 !important;
          box-shadow: 0 0 8px #818cf8 !important;
          flex-shrink: 0 !important;
        }
        .ag-ct-add-btn {
          display: inline-flex !important;
          align-items: center !important;
          gap: 3px !important;
          height: 22px !important;
          padding: 0 8px !important;
          border-radius: 6px !important;
          border: 1px solid rgba(129, 140, 248, 0.38) !important;
          background: rgba(99, 102, 241, 0.2) !important;
          color: #e0e7ff !important;
          font-size: 11px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
          flex-shrink: 0 !important;
        }
        .ag-ct-add-btn:hover {
          background: rgba(99, 102, 241, 0.36) !important;
          border-color: rgba(165, 180, 252, 0.65) !important;
        }
        .ag-ct-list {
          display: flex !important;
          flex-direction: column !important;
          gap: 4px !important;
          width: 100% !important;
          box-sizing: border-box !important;
        }
        .ag-ct-item {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          width: 100% !important;
          min-width: 0 !important;
          padding: 7px 10px !important;
          border-radius: 8px !important;
          border: 1px solid rgba(129, 140, 248, 0.22) !important;
          border-left: 3px solid #6366f1 !important;
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.03)) !important;
          color: #e2e8f0 !important;
          font-size: 12.5px !important;
          font-weight: 500 !important;
          text-align: left !important;
          cursor: pointer !important;
          box-sizing: border-box !important;
          overflow: hidden !important;
          transition: background 140ms ease, border-color 140ms ease !important;
        }
        .ag-ct-item:hover {
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.24), rgba(99, 102, 241, 0.08)) !important;
          border-color: rgba(165, 180, 252, 0.45) !important;
        }
        .ag-ct-item.active {
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.32), rgba(99, 102, 241, 0.12)) !important;
          border-color: rgba(165, 180, 252, 0.65) !important;
          color: #ffffff !important;
          font-weight: 600 !important;
        }
        .ag-ct-item-name {
          flex: 1 1 auto !important;
          min-width: 0 !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
          line-height: 1.3 !important;
        }
        .ag-ct-empty {
          padding: 6px 8px !important;
          font-size: 11.5px !important;
          color: #64748b !important;
        }
        /* 컨트롤 타워 본체(상단 전용 그룹에 표시) 및 자식 스레드(우측 패널에 표시)는 일반 목록에서 숨김 */
        .ag-proj-hidden-child {
          display: none !important;
        }

        /* 우측 도킹 스레드 패널 */
        #ag-ko-project-pane {
          position: fixed !important;
          top: 38px !important;
          right: 0 !important;
          bottom: 0 !important;
          z-index: 9000 !important;
          display: none !important;
          flex-direction: column !important;
          background: #0d1017 !important;
          border-left: 1px solid rgba(148, 163, 184, 0.16) !important;
          box-shadow: -8px 0 28px rgba(0, 0, 0, 0.35) !important;
          color: #e2e8f0 !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
          box-sizing: border-box !important;
        }
        #ag-ko-project-pane.open {
          display: flex !important;
        }
        #ag-ko-project-pane-resize {
          position: absolute !important;
          top: 0 !important;
          left: -3px !important;
          bottom: 0 !important;
          width: 6px !important;
          cursor: col-resize !important;
          z-index: 10 !important;
        }
        #ag-ko-project-pane-resize:hover {
          background: rgba(99, 102, 241, 0.45) !important;
        }
        .ag-proj-pane-tabs {
          display: flex !important;
          align-items: center !important;
          gap: 4px !important;
          height: 38px !important;
          padding: 0 10px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important;
          background: #111520 !important;
          flex-shrink: 0 !important;
          user-select: none !important;
        }
        .ag-proj-tab-btn {
          display: inline-flex !important;
          align-items: center !important;
          gap: 5px !important;
          height: 26px !important;
          padding: 0 10px !important;
          border-radius: 6px !important;
          border: 1px solid transparent !important;
          background: transparent !important;
          color: #94a3b8 !important;
          font-size: 12px !important;
          font-weight: 500 !important;
          cursor: pointer !important;
        }
        .ag-proj-tab-btn:hover {
          background: rgba(255, 255, 255, 0.06) !important;
          color: #e2e8f0 !important;
        }
        .ag-proj-tab-btn.active {
          background: rgba(99, 102, 241, 0.18) !important;
          border-color: rgba(129, 140, 248, 0.35) !important;
          color: #e0e7ff !important;
          font-weight: 600 !important;
        }
        .ag-proj-tab-count {
          font-size: 10.5px !important;
          padding: 0 5px !important;
          border-radius: 999px !important;
          background: rgba(148, 163, 184, 0.2) !important;
          color: #cbd5e1 !important;
        }
        .ag-proj-spacer { flex: 1 1 auto !important; }
        .ag-proj-icon-btn {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 26px !important;
          height: 26px !important;
          border-radius: 6px !important;
          border: none !important;
          background: transparent !important;
          color: #94a3b8 !important;
          font-size: 14px !important;
          cursor: pointer !important;
        }
        .ag-proj-icon-btn:hover {
          background: rgba(255, 255, 255, 0.08) !important;
          color: #f8fafc !important;
        }
        .ag-proj-inst-btn {
          display: inline-flex !important;
          align-items: center !important;
          gap: 4px !important;
          height: 24px !important;
          padding: 0 9px !important;
          border-radius: 6px !important;
          border: 1px solid rgba(129, 140, 248, 0.42) !important;
          background: rgba(99, 102, 241, 0.2) !important;
          color: #e0e7ff !important;
          font-size: 11.5px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
          flex-shrink: 0 !important;
        }
        .ag-proj-inst-btn:hover {
          background: rgba(99, 102, 241, 0.36) !important;
          border-color: rgba(165, 180, 252, 0.7) !important;
        }
        /* 우측 상단(패널 접힘 시에도 바로 누를 수 있는) 지침 버튼 */
        #ag-ko-proj-inst-top-btn {
          position: fixed !important;
          top: 6px !important;
          right: 118px !important;
          z-index: 99998 !important;
          -webkit-app-region: no-drag !important;
          display: none !important;
          align-items: center !important;
          gap: 4px !important;
          height: 25px !important;
          padding: 0 10px !important;
          border-radius: 7px !important;
          border: 1px solid rgba(129, 140, 248, 0.45) !important;
          background: rgba(30, 34, 52, 0.92) !important;
          color: #e0e7ff !important;
          font-size: 11.5px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
          backdrop-filter: blur(8px) !important;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25) !important;
        }
        #ag-ko-proj-inst-top-btn.visible { display: inline-flex !important; }
        #ag-ko-proj-inst-top-btn:hover {
          background: rgba(79, 70, 229, 0.42) !important;
          border-color: rgba(165, 180, 252, 0.75) !important;
        }

        /* 스레드 선택 헤더 */
        .ag-proj-thread-bar {
          position: relative !important;
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          height: 36px !important;
          padding: 0 12px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.12) !important;
          background: #0f131d !important;
          flex-shrink: 0 !important;
        }
        .ag-proj-thread-select-btn {
          display: flex !important;
          align-items: center !important;
          gap: 7px !important;
          flex: 1 1 auto !important;
          min-width: 0 !important;
          height: 26px !important;
          padding: 0 8px !important;
          border-radius: 6px !important;
          border: 1px solid rgba(148, 163, 184, 0.18) !important;
          background: rgba(255, 255, 255, 0.03) !important;
          color: #f1f5f9 !important;
          font-size: 12px !important;
          font-weight: 500 !important;
          cursor: pointer !important;
          text-align: left !important;
        }
        .ag-proj-thread-select-btn:hover {
          background: rgba(255, 255, 255, 0.07) !important;
        }
        .ag-proj-thread-title {
          flex: 1 1 auto !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
        }
        .ag-proj-dot {
          width: 7px !important;
          height: 7px !important;
          border-radius: 50% !important;
          flex-shrink: 0 !important;
          background: #22c55e !important;
        }
        .ag-proj-dot.running {
          background: #60a5fa !important;
          box-shadow: 0 0 8px #60a5fa !important;
        }
        .ag-proj-dropdown {
          position: absolute !important;
          top: 36px !important;
          left: 8px !important;
          right: 8px !important;
          max-height: 300px !important;
          overflow-y: auto !important;
          background: #141926 !important;
          border: 1px solid rgba(129, 140, 248, 0.32) !important;
          border-radius: 10px !important;
          padding: 6px !important;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6) !important;
          z-index: 20 !important;
        }
        .ag-proj-dropdown-item {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          width: 100% !important;
          padding: 7px 9px !important;
          border-radius: 7px !important;
          border: none !important;
          background: transparent !important;
          color: #e2e8f0 !important;
          font-size: 12px !important;
          cursor: pointer !important;
          text-align: left !important;
        }
        .ag-proj-dropdown-item:hover { background: rgba(255, 255, 255, 0.07) !important; }
        .ag-proj-dropdown-item.selected { background: rgba(99, 102, 241, 0.22) !important; color: #e0e7ff !important; font-weight: 600 !important; }
        .ag-proj-dropdown-status { font-size: 10.5px !important; color: #94a3b8 !important; flex-shrink: 0 !important; }

        /* 패널 본문 */
        .ag-proj-pane-body {
          position: relative !important;
          flex: 1 1 auto !important;
          min-height: 0 !important;
          overflow-y: auto !important;
          display: flex !important;
          flex-direction: column !important;
        }
        .ag-proj-empty {
          margin: auto !important;
          padding: 28px 20px !important;
          text-align: center !important;
          color: #94a3b8 !important;
          font-size: 12.5px !important;
          line-height: 1.6 !important;
        }
        .ag-proj-context-wrap {
          padding: 14px !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 12px !important;
        }
        .ag-proj-label {
          font-size: 11.5px !important;
          font-weight: 600 !important;
          color: #94a3b8 !important;
          margin-bottom: 4px !important;
        }
        .ag-proj-input, .ag-proj-textarea {
          width: 100% !important;
          padding: 8px 10px !important;
          border-radius: 8px !important;
          border: 1px solid rgba(148, 163, 184, 0.22) !important;
          background: #141926 !important;
          color: #f1f5f9 !important;
          font-size: 12.5px !important;
          font-family: inherit !important;
          box-sizing: border-box !important;
        }
        .ag-proj-textarea {
          min-height: 120px !important;
          resize: vertical !important;
          line-height: 1.5 !important;
        }
        .ag-proj-primary-btn {
          padding: 7px 14px !important;
          border-radius: 8px !important;
          border: none !important;
          background: #4f46e5 !important;
          color: #ffffff !important;
          font-size: 12.5px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
        }
        .ag-proj-primary-btn:hover { background: #4338ca !important; }
        .ag-proj-secondary-btn {
          padding: 7px 12px !important;
          border-radius: 8px !important;
          border: 1px solid rgba(148, 163, 184, 0.25) !important;
          background: transparent !important;
          color: #cbd5e1 !important;
          font-size: 12px !important;
          cursor: pointer !important;
        }

        /* 우측 패널 접힘 상태 토글 탭 */
        #ag-ko-project-pane-expand {
          position: fixed !important;
          top: 50% !important;
          right: 0 !important;
          transform: translateY(-50%) !important;
          z-index: 9001 !important;
          display: none !important;
          padding: 12px 6px !important;
          border-radius: 8px 0 0 8px !important;
          border: 1px solid rgba(129, 140, 248, 0.4) !important;
          border-right: none !important;
          background: #141926 !important;
          color: #c7d2fe !important;
          font-size: 12px !important;
          font-weight: 600 !important;
          writing-mode: vertical-rl !important;
          cursor: pointer !important;
          box-shadow: -4px 0 14px rgba(0, 0, 0, 0.4) !important;
        }
        #ag-ko-project-pane-expand.visible { display: flex !important; }

        /* 새 프로젝트 모달 */
        .ag-proj-modal-backdrop {
          position: fixed !important;
          inset: 0 !important;
          z-index: 2147483080 !important;
          background: rgba(5, 8, 15, 0.72) !important;
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          backdrop-filter: blur(4px) !important;
        }
        .ag-proj-modal {
          width: min(440px, 92vw) !important;
          padding: 18px !important;
          border-radius: 14px !important;
          background: #111622 !important;
          border: 1px solid rgba(129, 140, 248, 0.35) !important;
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65) !important;
          display: flex !important;
          flex-direction: column !important;
          gap: 12px !important;
          color: #f1f5f9 !important;
        }
        .ag-proj-modal-title {
          font-size: 15px !important;
          font-weight: 700 !important;
          color: #e0e7ff !important;
        }
        .ag-proj-modal-actions {
          display: flex !important;
          justify-content: flex-end !important;
          gap: 8px !important;
          margin-top: 4px !important;
        }
      `;
      (document.head || document.documentElement).appendChild(st);
    }

    // ---- 우측 패널 DOM 생성 ----
    let paneEl = null;
    let expandBtnEl = null;
    let instTopBtnEl = null;
    let tabThreadsBtn = null;
    let tabThreadsCount = null;
    let tabContextBtn = null;
    let tabNewThreadBtn = null;
    let threadBarEl = null;
    let threadSelectBtn = null;
    let threadSelectDot = null;
    let threadSelectTitle = null;
    let dropdownEl = null;
    let bodyEl = null;

    function ensurePaneDom() {
      if (paneEl && paneEl.isConnected) return;
      injectStyles();

      paneEl = document.createElement('div');
      paneEl.id = 'ag-ko-project-pane';
      paneEl.setAttribute('data-ag-ko-skip', '1');
      paneEl.style.width = paneWidth + 'px';

      const resizeHandle = document.createElement('div');
      resizeHandle.id = 'ag-ko-project-pane-resize';
      resizeHandle.addEventListener('mousedown', ev => {
        ev.preventDefault();
        resizingPane = true;
        syncThreadView();
        const startX = ev.clientX;
        const startW = paneWidth;
        const onMove = mv => {
          const next = Math.max(320, Math.min(820, startW + (startX - mv.clientX)));
          paneWidth = next;
          paneEl.style.width = paneWidth + 'px';
          if (instTopBtnEl && !paneCollapsed) instTopBtnEl.style.right = (paneWidth + 118) + 'px';
          applyMainPadding();
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          window.removeEventListener('blur', onUp);
          resizingPane = false;
          try { localStorage.setItem(WIDTH_KEY, String(paneWidth)); } catch {}
          syncThreadView();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onUp);
      });

      const tabsBar = document.createElement('div');
      tabsBar.className = 'ag-proj-pane-tabs';

      tabThreadsBtn = document.createElement('button');
      tabThreadsBtn.type = 'button';
      tabThreadsBtn.className = 'ag-proj-tab-btn active';
      const tLbl = document.createElement('span');
      tLbl.textContent = '스레드';
      tabThreadsCount = document.createElement('span');
      tabThreadsCount.className = 'ag-proj-tab-count';
      tabThreadsCount.textContent = '0';
      tabThreadsBtn.append(tLbl, tabThreadsCount);
      tabThreadsBtn.addEventListener('click', () => {
        activeTab = 'threads';
        dropdownOpen = false;
        renderPane();
      });

      tabContextBtn = document.createElement('button');
      tabContextBtn.type = 'button';
      tabContextBtn.className = 'ag-proj-tab-btn';
      tabContextBtn.textContent = '컨텍스트';
      tabContextBtn.addEventListener('click', () => {
        activeTab = 'context';
        dropdownOpen = false;
        renderPane();
      });

      tabNewThreadBtn = document.createElement('button');
      tabNewThreadBtn.type = 'button';
      tabNewThreadBtn.className = 'ag-proj-icon-btn';
      tabNewThreadBtn.textContent = '+';
      tabNewThreadBtn.title = '새 스레드 시작';
      tabNewThreadBtn.addEventListener('click', () => {
        activeTab = 'new-thread';
        dropdownOpen = false;
        renderPane();
      });

      const spacer = document.createElement('div');
      spacer.className = 'ag-proj-spacer';

      const instBtn = document.createElement('button');
      instBtn.type = 'button';
      instBtn.className = 'ag-proj-inst-btn';
      instBtn.textContent = '지침';
      instBtn.title = '컨트롤 타워 및 스레드 공통 지침 수정';
      instBtn.addEventListener('click', () => { openInstructionsModal(); });

      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'ag-proj-icon-btn';
      refreshBtn.textContent = '↻';
      refreshBtn.title = '스레드 목록 새로고침';
      refreshBtn.addEventListener('click', () => { void refreshThreads(); });

      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'ag-proj-icon-btn';
      collapseBtn.textContent = '◧';
      collapseBtn.title = '스레드 패널 접기';
      collapseBtn.addEventListener('click', () => {
        paneCollapsed = true;
        try { localStorage.setItem(COLLAPSED_KEY, '1'); } catch {}
        renderPane();
      });

      tabsBar.append(tabThreadsBtn, tabContextBtn, tabNewThreadBtn, spacer, instBtn, refreshBtn, collapseBtn);

      threadBarEl = document.createElement('div');
      threadBarEl.className = 'ag-proj-thread-bar';
      threadSelectBtn = document.createElement('button');
      threadSelectBtn.type = 'button';
      threadSelectBtn.className = 'ag-proj-thread-select-btn';
      threadSelectDot = document.createElement('span');
      threadSelectDot.className = 'ag-proj-dot';
      threadSelectTitle = document.createElement('span');
      threadSelectTitle.className = 'ag-proj-thread-title';
      threadSelectTitle.textContent = '스레드 없음';
      const chev = document.createElement('span');
      chev.textContent = '▾';
      chev.style.color = '#94a3b8';
      threadSelectBtn.append(threadSelectDot, threadSelectTitle, chev);
      threadSelectBtn.addEventListener('click', ev => {
        ev.stopPropagation();
        if (!threadsList.length) return;
        dropdownOpen = !dropdownOpen;
        renderDropdown();
        syncThreadView();
      });

      dropdownEl = document.createElement('div');
      dropdownEl.className = 'ag-proj-dropdown';
      dropdownEl.style.display = 'none';
      threadBarEl.append(threadSelectBtn, dropdownEl);

      bodyEl = document.createElement('div');
      bodyEl.className = 'ag-proj-pane-body';

      paneEl.append(resizeHandle, tabsBar, threadBarEl, bodyEl);
      document.body.appendChild(paneEl);

      expandBtnEl = document.createElement('button');
      expandBtnEl.id = 'ag-ko-project-pane-expand';
      expandBtnEl.type = 'button';
      expandBtnEl.textContent = '스레드';
      expandBtnEl.title = '프로젝트 스레드 패널 열기';
      expandBtnEl.addEventListener('click', () => {
        paneCollapsed = false;
        try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
        renderPane();
      });
      document.body.appendChild(expandBtnEl);

      instTopBtnEl = document.createElement('button');
      instTopBtnEl.id = 'ag-ko-proj-inst-top-btn';
      instTopBtnEl.type = 'button';
      instTopBtnEl.setAttribute('data-ag-ko-skip', '1');
      instTopBtnEl.textContent = '지침';
      instTopBtnEl.title = '컨트롤 타워 및 스레드 공통 지침 보기/수정';
      instTopBtnEl.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        openInstructionsModal();
      });
      document.body.appendChild(instTopBtnEl);
    }

    function applyMainPadding() {
      const show = Boolean(activeProjectId && !paneCollapsed && !isRemoteTabActive());
      if (show) {
        document.documentElement.classList.add('ag-proj-pane-open');
        document.documentElement.style.setProperty('--ag-proj-pane-w', paneWidth + 'px');
      } else {
        document.documentElement.classList.remove('ag-proj-pane-open');
        document.documentElement.style.removeProperty('--ag-proj-pane-w');
      }
    }

    function renderDropdown() {
      if (!dropdownEl) return;
      while (dropdownEl.firstChild) dropdownEl.removeChild(dropdownEl.firstChild);
      if (!dropdownOpen || !threadsList.length) {
        dropdownEl.style.display = 'none';
        return;
      }
      dropdownEl.style.display = 'block';
      for (const th of threadsList) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'ag-proj-dropdown-item' + (th.id === selectedThreadId ? ' selected' : '');
        const dot = document.createElement('span');
        dot.className = 'ag-proj-dot' + (th.runState === 'RUN_STATE_RUNNING' ? ' running' : '');
        const lbl = document.createElement('span');
        lbl.className = 'ag-proj-thread-title';
        lbl.textContent = th.title || '스레드';
        const st = document.createElement('span');
        st.className = 'ag-proj-dropdown-status';
        st.textContent = th.runState === 'RUN_STATE_RUNNING' ? '작업 중' : '대기';
        item.append(dot, lbl, st);
        item.addEventListener('click', ev => {
          ev.stopPropagation();
          selectedThreadId = th.id;
          dropdownOpen = false;
          ipc.invoke('ag-ko-proj-update', { id: activeProjectId, lastSelectedThreadId: selectedThreadId }).catch(() => {});
          renderPane();
        });
        dropdownEl.appendChild(item);
      }
    }

    function syncThreadView() {
      const shouldShowView = Boolean(
        activeProjectId &&
        !paneCollapsed &&
        !isRemoteTabActive() &&
        activeTab === 'threads' &&
        !dropdownOpen &&
        !modalOpen &&
        !resizingPane &&
        selectedThreadId &&
        bodyEl &&
        paneEl &&
        paneEl.classList.contains('open')
      );

      if (!shouldShowView) {
        ipc.invoke('ag-ko-proj-thread-view-sync', { visible: false }).catch(() => {});
        return;
      }
      const r = bodyEl.getBoundingClientRect();
      if (r.width < 120 || r.height < 120) {
        ipc.invoke('ag-ko-proj-thread-view-sync', { visible: false }).catch(() => {});
        return;
      }
      ipc.invoke('ag-ko-proj-thread-view-sync', {
        visible: true,
        conversationId: selectedThreadId,
        bounds: { x: r.left, y: r.top, width: r.width, height: r.height },
      }).catch(() => {});
    }

    function renderPane() {
      ensurePaneDom();
      const remoteOn = isRemoteTabActive();
      const isProject = Boolean(activeProjectId && projectsMap[activeProjectId]);

      if (!isProject || remoteOn) {
        paneEl.classList.remove('open');
        expandBtnEl.classList.remove('visible');
        if (instTopBtnEl) instTopBtnEl.classList.remove('visible');
        applyMainPadding();
        syncThreadView();
        return;
      }

      if (instTopBtnEl) {
        instTopBtnEl.classList.add('visible');
        instTopBtnEl.style.right = paneCollapsed ? '118px' : (paneWidth + 118) + 'px';
      }

      if (paneCollapsed) {
        paneEl.classList.remove('open');
        expandBtnEl.classList.add('visible');
        applyMainPadding();
        syncThreadView();
        return;
      }

      paneEl.classList.add('open');
      expandBtnEl.classList.remove('visible');
      applyMainPadding();

      tabThreadsBtn.classList.toggle('active', activeTab === 'threads');
      tabContextBtn.classList.toggle('active', activeTab === 'context');
      tabThreadsCount.textContent = String(threadsList.length);

      while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

      if (activeTab === 'threads') {
        threadBarEl.style.display = 'flex';
        const cur = threadsList.find(t => t.id === selectedThreadId) || threadsList[0] || null;
        if (cur && cur.id !== selectedThreadId) selectedThreadId = cur.id;
        if (cur) {
          threadSelectDot.style.display = 'inline-block';
          threadSelectDot.className = 'ag-proj-dot' + (cur.runState === 'RUN_STATE_RUNNING' ? ' running' : '');
          threadSelectTitle.textContent = cur.title || '스레드';
        } else {
          threadSelectDot.style.display = 'none';
          threadSelectTitle.textContent = '생성된 스레드 없음';
          const empty = document.createElement('div');
          empty.className = 'ag-proj-empty';
          empty.textContent = '가운데 프로젝트 창에 작업을 지시하면 컨트롤 타워가 스레드를 생성해 이곳에 표시합니다.\n또는 상단 + 버튼으로 스레드를 직접 시작할 수 있습니다.';
          empty.style.whiteSpace = 'pre-line';
          bodyEl.appendChild(empty);
        }
        renderDropdown();
      } else if (activeTab === 'context') {
        threadBarEl.style.display = 'none';
        const proj = projectsMap[activeProjectId];
        const wrap = document.createElement('div');
        wrap.className = 'ag-proj-context-wrap';

        const lbl1 = document.createElement('div');
        lbl1.className = 'ag-proj-label';
        lbl1.textContent = '컨트롤 타워 이름';
        const titleIn = document.createElement('input');
        titleIn.className = 'ag-proj-input';
        titleIn.value = proj.title || '';

        const lbl2 = document.createElement('div');
        lbl2.className = 'ag-proj-label';
        lbl2.textContent = '공유 컨텍스트 / 작업 규칙';
        const ctxArea = document.createElement('textarea');
        ctxArea.className = 'ag-proj-textarea';
        ctxArea.placeholder = '프로젝트 목표, 코드 규칙, 주의사항 등을 적어두세요...';
        ctxArea.value = proj.context || '';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
        const saveMsg = document.createElement('span');
        saveMsg.style.cssText = 'font-size:11.5px;color:#4ade80;';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'ag-proj-primary-btn';
        saveBtn.textContent = '컨텍스트 저장';
        saveBtn.addEventListener('click', async () => {
          const res = await ipc.invoke('ag-ko-proj-update', {
            id: activeProjectId,
            title: titleIn.value.trim(),
            context: ctxArea.value,
          });
          if (res?.ok && res.project) {
            projectsMap[activeProjectId] = res.project;
            saveMsg.textContent = '저장됨';
            styleSidebar();
            setTimeout(() => { saveMsg.textContent = ''; }, 2000);
          }
        });
        row.append(saveMsg, saveBtn);
        wrap.append(lbl1, titleIn, lbl2, ctxArea, row);
        bodyEl.appendChild(wrap);
      } else if (activeTab === 'new-thread') {
        threadBarEl.style.display = 'none';
        const wrap = document.createElement('div');
        wrap.className = 'ag-proj-context-wrap';

        const lbl1 = document.createElement('div');
        lbl1.className = 'ag-proj-label';
        lbl1.textContent = '새 스레드 이름';
        const tIn = document.createElement('input');
        tIn.className = 'ag-proj-input';
        tIn.placeholder = '예: UI 리팩토링, 버그 수정';

        const lbl2 = document.createElement('div');
        lbl2.className = 'ag-proj-label';
        lbl2.textContent = '첫 작업 지시 (선택)';
        const pArea = document.createElement('textarea');
        pArea.className = 'ag-proj-textarea';
        pArea.placeholder = '이 스레드에 바로 시킬 작업을 입력하세요...';

        const errEl = document.createElement('div');
        errEl.style.cssText = 'font-size:11.5px;color:#f87171;';

        const btns = document.createElement('div');
        btns.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
        const cancelB = document.createElement('button');
        cancelB.type = 'button';
        cancelB.className = 'ag-proj-secondary-btn';
        cancelB.textContent = '취소';
        cancelB.addEventListener('click', () => { activeTab = 'threads'; renderPane(); });

        const createB = document.createElement('button');
        createB.type = 'button';
        createB.className = 'ag-proj-primary-btn';
        createB.textContent = '스레드 시작';
        createB.addEventListener('click', async () => {
          createB.disabled = true;
          createB.textContent = '생성 중...';
          errEl.textContent = '';
          const res = await ipc.invoke('ag-ko-proj-create-thread', {
            projectConvId: activeProjectId,
            title: tIn.value.trim() || '새 스레드',
            prompt: pArea.value.trim(),
          });
          if (res?.ok && res.thread) {
            selectedThreadId = res.thread.id;
            childIdsSet.add(res.thread.id);
            activeTab = 'threads';
            await refreshThreads();
            styleSidebar();
            renderPane();
          } else {
            errEl.textContent = res?.error || '스레드 생성에 실패했습니다.';
            createB.disabled = false;
            createB.textContent = '스레드 시작';
          }
        });
        btns.append(cancelB, createB);
        wrap.append(lbl1, tIn, lbl2, pArea, errEl, btns);
        bodyEl.appendChild(wrap);
      }

      requestAnimationFrame(syncThreadView);
    }

    function getDefaultInstructionsText(title) {
      return [
        `당신은 "${title || '컨트롤 타워'}" 컨트롤 타워(오케스트레이터) 세션입니다.`,
        '',
        '앞으로 이 대화에서 사용자가 작업을 요청하면 다음 규칙으로 동작하세요:',
        '1. 직접 코드를 길게 구현하거나 파일을 대량 편집하지 말고, 작업을 독립적인 단위로 나누어 `invoke_subagent(TypeName="self", Role="<작업명>", Prompt="...")`로 자식 스레드 세션을 생성해 위임하세요.',
        '2. 자식 스레드를 생성할 때 이 컨트롤 타워의 공통 지침과 컨텍스트를 반드시 Prompt에 포함하세요.',
        '3. 사용자가 진행 중인 작업에 대해 방향 수정이나 추가 지시를 하면, 해당 스레드의 `conversationId`로 `send_message`를 보내 지시를 전달하세요.',
        '4. 자식 스레드가 작업을 완료하고 보고하면, 핵심 결과와 변경 사항을 간결하게 정리해 사용자에게 보고하세요.',
      ].join('\n');
    }

    function sendInstructionsUpdateToActiveChat(instructionsText) {
      try {
        const editor = document.querySelector('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] textarea');
        if (!editor) return false;
        const msg = [
          '[컨트롤 타워 & 스레드 공통 지침 업데이트]',
          '지금부터 이 컨트롤 타워와 모든 자식 스레드(진행 중인 스레드에는 send_message로 전달하고, 새로 생성할 스레드에는 Prompt에 포함)에 아래 수정된 지침을 최우선으로 적용하세요:',
          '',
          instructionsText.trim(),
          '',
          '확인 후 짧게 반영 완료만 답하고 다음 지시를 기다리세요.',
        ].join('\n');

        editor.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', msg);
        const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        editor.dispatchEvent(pasteEv);

        setTimeout(() => {
          const sendBtn = document.querySelector('[data-testid="agent-input-box"] button[type="submit"], [data-testid="agent-input-box"] button[aria-label*="Send" i], [data-testid="agent-input-box"] button[aria-label*="전송"]');
          if (sendBtn && !sendBtn.disabled) {
            sendBtn.click();
          } else {
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
          }
        }, 120);
        return true;
      } catch {
        return false;
      }
    }

    function openInstructionsModal() {
      const proj = activeProjectId ? projectsMap[activeProjectId] : null;
      if (!proj) return;
      modalOpen = true;
      syncThreadView();

      const backdrop = document.createElement('div');
      backdrop.className = 'ag-proj-modal-backdrop';
      backdrop.setAttribute('data-ag-ko-skip', '1');

      const modal = document.createElement('div');
      modal.className = 'ag-proj-modal';
      modal.style.width = 'min(580px, 92vw)';

      const heading = document.createElement('div');
      heading.className = 'ag-proj-modal-title';
      heading.textContent = `지침 설정 — ${proj.title || '컨트롤 타워'}`;

      const desc = document.createElement('div');
      desc.style.cssText = 'font-size:12px;color:#94a3b8;line-height:1.5;';
      desc.textContent = '저장하면 이 컨트롤 타워와 모든 자식 스레드(신규 및 진행 중 스레드)에 공통 지침으로 적용됩니다.';

      const instArea = document.createElement('textarea');
      instArea.className = 'ag-proj-textarea';
      instArea.style.minHeight = '220px';
      instArea.value = (proj.instructions && proj.instructions.trim())
        ? proj.instructions
        : getDefaultInstructionsText(proj.title);

      const applyNowWrap = document.createElement('label');
      applyNowWrap.style.cssText = 'display:flex;align-items:center;gap:7px;font-size:12px;color:#cbd5e1;cursor:pointer;user-select:none;';
      const applyNowChk = document.createElement('input');
      applyNowChk.type = 'checkbox';
      applyNowChk.checked = true;
      const applyNowTxt = document.createElement('span');
      applyNowTxt.textContent = '현재 열려 있는 컨트롤 타워 & 스레드에 변경된 지침 즉시 전달';
      applyNowWrap.append(applyNowChk, applyNowTxt);

      const errEl = document.createElement('div');
      errEl.style.cssText = 'font-size:11.5px;color:#f87171;';

      const actions = document.createElement('div');
      actions.className = 'ag-proj-modal-actions';
      actions.style.justifyContent = 'space-between';

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ag-proj-secondary-btn';
      resetBtn.textContent = '기본값 복원';
      resetBtn.addEventListener('click', () => {
        instArea.value = getDefaultInstructionsText(proj.title);
      });

      const rightBtns = document.createElement('div');
      rightBtns.style.cssText = 'display:flex;gap:8px;';

      const closeModal = () => {
        modalOpen = false;
        backdrop.remove();
        syncThreadView();
      };

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-proj-secondary-btn';
      cancelBtn.textContent = '취소';
      cancelBtn.addEventListener('click', closeModal);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ag-proj-primary-btn';
      saveBtn.textContent = '저장 및 적용';
      saveBtn.addEventListener('click', async () => {
        const nextInst = instArea.value.trim();
        if (!nextInst) { errEl.textContent = '지침 내용을 입력하세요.'; return; }
        saveBtn.disabled = true;
        saveBtn.textContent = '저장 중...';
        errEl.textContent = '';
        const res = await ipc.invoke('ag-ko-proj-update', {
          id: proj.id,
          instructions: nextInst,
        });
        if (res?.ok && res.project) {
          projectsMap[proj.id] = res.project;
          const shouldSend = applyNowChk.checked;
          closeModal();
          if (shouldSend) {
            setTimeout(() => sendInstructionsUpdateToActiveChat(nextInst), 80);
          }
        } else {
          errEl.textContent = '지침 저장에 실패했습니다.';
          saveBtn.disabled = false;
          saveBtn.textContent = '저장 및 적용';
        }
      });

      rightBtns.append(cancelBtn, saveBtn);
      actions.append(resetBtn, rightBtns);
      backdrop.addEventListener('click', ev => { if (ev.target === backdrop) closeModal(); });
      modal.append(heading, desc, instArea, applyNowWrap, errEl, actions);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      setTimeout(() => instArea.focus(), 40);
    }

    function openCreateProjectModal() {
      modalOpen = true;
      syncThreadView();

      const backdrop = document.createElement('div');
      backdrop.className = 'ag-proj-modal-backdrop';
      backdrop.setAttribute('data-ag-ko-skip', '1');

      const modal = document.createElement('div');
      modal.className = 'ag-proj-modal';

      const heading = document.createElement('div');
      heading.className = 'ag-proj-modal-title';
      heading.textContent = '새 컨트롤 타워 만들기';

      const lbl1 = document.createElement('div');
      lbl1.className = 'ag-proj-label';
      lbl1.textContent = '컨트롤 타워 이름';
      const titleIn = document.createElement('input');
      titleIn.className = 'ag-proj-input';
      titleIn.placeholder = '예: 엘리멘탈셰터, 주사위 게임 마무리';

      const lbl2 = document.createElement('div');
      lbl2.className = 'ag-proj-label';
      lbl2.textContent = '공유 컨텍스트 / 작업 규칙 (선택)';
      const ctxIn = document.createElement('textarea');
      ctxIn.className = 'ag-proj-textarea';
      ctxIn.placeholder = '컨트롤 타워와 자식 스레드가 공통으로 지켜야 할 목표·규칙을 입력하세요...';

      const errEl = document.createElement('div');
      errEl.style.cssText = 'font-size:11.5px;color:#f87171;';

      const actions = document.createElement('div');
      actions.className = 'ag-proj-modal-actions';

      const closeModal = () => {
        modalOpen = false;
        backdrop.remove();
        syncThreadView();
      };

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-proj-secondary-btn';
      cancelBtn.textContent = '취소';
      cancelBtn.addEventListener('click', closeModal);

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'ag-proj-primary-btn';
      submitBtn.textContent = '생성';
      submitBtn.addEventListener('click', async () => {
        const title = titleIn.value.trim();
        if (!title) { errEl.textContent = '이름을 입력하세요.'; return; }
        submitBtn.disabled = true;
        submitBtn.textContent = '생성 중...';
        errEl.textContent = '';
        const res = await ipc.invoke('ag-ko-proj-create', {
          title,
          context: ctxIn.value.trim(),
        });
        if (res?.ok && res.project) {
          projectsMap[res.project.id] = res.project;
          paneCollapsed = false;
          try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
          closeModal();
          styleSidebar();
          openLocalConv(res.project.id);
          setTimeout(() => { checkActiveConversation(true); }, 250);
        } else {
          errEl.textContent = res?.error || '컨트롤 타워 생성 실패';
          submitBtn.disabled = false;
          submitBtn.textContent = '생성';
        }
      });

      backdrop.addEventListener('click', ev => { if (ev.target === backdrop) closeModal(); });
      actions.append(cancelBtn, submitBtn);
      modal.append(heading, lbl1, titleIn, lbl2, ctxIn, errEl, actions);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      setTimeout(() => titleIn.focus(), 40);
    }

    let lastSidebarGroupSig = '';
    function renderControlTowerGroup() {
      const sidebar = document.querySelector('[data-testid="conversation-list-sidebar"]');
      if (!sidebar) return;

      let group = document.getElementById('ag-ko-ct-group');
      if (!group) {
        group = document.createElement('div');
        group.id = 'ag-ko-ct-group';
        group.setAttribute('data-ag-ko-skip', '1');

        const hdr = document.createElement('div');
        hdr.className = 'ag-ct-group-hdr';
        const titleWrap = document.createElement('span');
        titleWrap.className = 'ag-ct-group-title';
        const dot = document.createElement('span');
        dot.className = 'ag-ct-group-dot';
        const titleTxt = document.createElement('span');
        titleTxt.textContent = '컨트롤 타워';
        titleWrap.append(dot, titleTxt);

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'ag-ct-add-btn';
        addBtn.textContent = '＋ 새로 만들기';
        addBtn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openCreateProjectModal();
        });
        hdr.append(titleWrap, addBtn);

        const list = document.createElement('div');
        list.className = 'ag-ct-list';
        group.append(hdr, list);
      }
      if (group.parentNode !== sidebar || sidebar.firstChild !== group) {
        sidebar.insertBefore(group, sidebar.firstChild);
      }

      const items = Object.values(projectsMap || {}).sort((a, b) =>
        String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''))
      );
      const sig = `${activeProjectId}|` + items.map(p => `${p.id}:${p.title}`).join('|');
      if (sig === lastSidebarGroupSig) return;
      lastSidebarGroupSig = sig;

      const list = group.querySelector('.ag-ct-list');
      if (!list) return;
      while (list.firstChild) list.removeChild(list.firstChild);

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'ag-ct-empty';
        empty.textContent = '생성된 컨트롤 타워가 없습니다';
        list.appendChild(empty);
        return;
      }

      for (const proj of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-ct-item' + (proj.id === activeProjectId ? ' active' : '');
        btn.title = proj.title || '컨트롤 타워';
        const dot = document.createElement('span');
        dot.className = 'ag-ct-group-dot';
        const name = document.createElement('span');
        name.className = 'ag-ct-item-name';
        name.textContent = proj.title || '컨트롤 타워';
        btn.append(dot, name);
        btn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          openLocalConv(proj.id);
          setTimeout(() => checkActiveConversation(false), 60);
        });
        list.appendChild(btn);
      }
    }

    function styleSidebar() {
      injectStyles();
      renderControlTowerGroup();
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const cid = row.getAttribute('data-cascade-id') || '';
        if (!cid) continue;

        if (projectsMap[cid] || childIdsSet.has(cid)) {
          row.classList.add('ag-proj-hidden-child');
        } else {
          row.classList.remove('ag-proj-hidden-child');
        }
      }
    }

    async function refreshProjects() {
      try {
        const res = await ipc.invoke('ag-ko-proj-list');
        projectsMap = res?.projects || {};
        childIdsSet = new Set(res?.childIds || []);
        styleSidebar();
        checkActiveConversation(false);
      } catch {}
    }

    async function refreshThreads() {
      const reqProjId = activeProjectId;
      if (!reqProjId || !projectsMap[reqProjId]) return;
      try {
        const res = await ipc.invoke('ag-ko-proj-list-threads', { projectConvId: reqProjId });
        if (reqProjId !== activeProjectId) return;
        const nextList = Array.isArray(res?.threads) ? res.threads : [];
        for (const t of nextList) {
          if (t && t.id) childIdsSet.add(t.id);
        }
        const prevSig = threadsList.map(t => `${t.id}:${t.runState}:${t.title}`).join('|');
        const nextSig = nextList.map(t => `${t.id}:${t.runState}:${t.title}`).join('|');
        threadsList = nextList;

        const proj = projectsMap[activeProjectId];
        if (!selectedThreadId || !threadsList.some(t => t.id === selectedThreadId)) {
          const preferred = proj?.lastSelectedThreadId;
          if (preferred && threadsList.some(t => t.id === preferred)) {
            selectedThreadId = preferred;
          } else {
            selectedThreadId = threadsList[0]?.id || '';
          }
        }
        if (prevSig !== nextSig) {
          styleSidebar();
          if (tabThreadsCount) tabThreadsCount.textContent = String(threadsList.length);
          if (activeTab === 'threads') renderPane();
        }
      } catch {}
    }

    function checkActiveConversation(forceReloadThreads) {
      const cid = getCurrentConvId();
      const nextProjId = (cid && projectsMap[cid]) ? cid : '';
      if (nextProjId !== activeProjectId || forceReloadThreads) {
        activeProjectId = nextProjId;
        dropdownOpen = false;
        activeTab = 'threads';
        threadsList = [];
        selectedThreadId = projectsMap[activeProjectId]?.lastSelectedThreadId || '';
        styleSidebar();
        renderPane();
        if (activeProjectId) {
          void refreshThreads();
        }
      } else {
        // 원격 탭 전환 등으로 상태가 바뀌었을 수 있으므로 동기화 (컨텍스트/새 스레드 입력 중에는 폼 보존)
        if (activeTab === 'threads' || isRemoteTabActive() !== lastRemoteActive) {
          lastRemoteActive = isRemoteTabActive();
          renderPane();
        } else {
          syncThreadView();
        }
      }
    }

    document.addEventListener('click', () => {
      if (dropdownOpen) {
        dropdownOpen = false;
        renderDropdown();
        syncThreadView();
      }
    });
    window.addEventListener('resize', () => { if (activeProjectId) syncThreadView(); });
    window.addEventListener('popstate', () => { setTimeout(() => checkActiveConversation(false), 60); });
    window.addEventListener('ag-ko-sidebar-tab-change', () => {
      lastRemoteActive = isRemoteTabActive();
      renderPane();
    });
    window.addEventListener('beforeunload', () => {
      ipc.invoke('ag-ko-proj-thread-view-sync', { visible: false }).catch(() => {});
    });

    // SPA 라우팅(history.pushState / replaceState) 감지
    const origPush = history.pushState;
    if (origPush && !origPush.__agProjWrapped) {
      history.pushState = function () {
        const ret = origPush.apply(this, arguments);
        setTimeout(() => checkActiveConversation(false), 60);
        return ret;
      };
      history.pushState.__agProjWrapped = true;
    }

    const start = () => {
      injectStyles();
      void refreshProjects();
      new MutationObserver(() => {
        styleSidebar();
      }).observe(document.body || document.documentElement, { childList: true, subtree: true });

      // 주기적으로 현재 프로젝트의 자식 스레드(invoke_subagent) 자동 감지 & 상태 갱신
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const remoteNow = isRemoteTabActive();
        if (remoteNow !== lastRemoteActive) {
          lastRemoteActive = remoteNow;
          renderPane();
        }
        const cid = getCurrentConvId();
        if ((cid && projectsMap[cid] ? cid : '') !== activeProjectId) {
          checkActiveConversation(false);
        } else if (activeProjectId && !remoteNow) {
          void refreshThreads();
          syncThreadView();
        }
      }, 3000);
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] project_mode failed', e); } catch {}
  }
})();
