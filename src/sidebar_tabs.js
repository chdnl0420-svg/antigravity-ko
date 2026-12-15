;/* ==== Antigravity 한글화 패치: 왼쪽 사이드바 로컬/원격 탭 ==== */
// 왼쪽 대화 목록 상단에 [로컬] / [원격] 탭을 추가한다.
// 원격 탭에서는 컴퓨터(대분류) > 프로젝트(중분류) > 원격 세션 순으로 트리 구조를 보여 준다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window !== window.top || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin)) return;
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) return;
    if (window.__agKoSidebarTabs) return;
    window.__agKoSidebarTabs = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}

    const TAB_KEY = 'ag_ko_sidebar_tab';
    const COLLAPSE_KEY = 'ag_ko_remote_collapsed';
    const LIST_SEL = '[data-testid="conversation-list-sidebar"]';
    let isSshWindow = false;
    let currentSshHost = null;

    let activeTab = 'local';
    try {
      const saved = sessionStorage.getItem(TAB_KEY);
      if (saved === 'local' || saved === 'remote') activeTab = saved;
    } catch {}

    let collapsed = new Set();
    try {
      const raw = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]');
      if (Array.isArray(raw)) collapsed = new Set(raw);
    } catch {}
    function saveCollapsed() {
      try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed].slice(0, 300))); } catch {}
    }

    let csrf = null;
    let localSummaries = {};
    let remoteWindows = [];
    let sshHosts = [];
    let rcInfo = null;
    let rcLocations = [];
    let fetching = false;
    let lastFetch = 0;
    let tabBar = null;
    let tabHandle = null;
    let remotePanel = null;
    let currentList = null;
    let frame = 0;

    function injectStyles() {
      if (document.getElementById('ag-ko-sidebar-tabs-style')) return;
      const style = document.createElement('style');
      style.id = 'ag-ko-sidebar-tabs-style';
      style.textContent = `
        /* 전체 DOM(*)에 visibility:hidden/opacity:0을 걸면 긴 대화의 GPU 타일이 파기되어 복귀가 느려지므로,
           아래 영역은 원격 WebContentsView가 덮게 두고 상단 타이틀바 띠만 body::before로 덮는다.
           (body::after에 drag를 두면 DOM 순서상 .ag-ko-st-bar 뒤에 계산돼 로컬/원격 클릭을 가로채므로 절대 사용하지 않는다.) */
        html.ag-ko-remote-active body::before {
          content: '';
          position: fixed;
          top: 0; left: 0; right: 160px;
          height: var(--ag-ko-remote-top, 40px);
          background: var(--background, #0f1115);
          -webkit-app-region: drag;
          z-index: 99990;
        }
        /* Windows Electron 상단 타이틀바(0..40px)는 -webkit-app-region: drag 영역이라 DOM에 마우스 이벤트를 보내지 않는다.
           따라서 최상단 중앙 소영역(84x14px)만 no-drag + pointer-events: auto로 열어 직접 호버/클릭을 받는다. */
        .ag-ko-st-handle {
          position: fixed; top: 0; left: 50%; transform: translateX(-50%);
          width: 84px; height: 14px;
          background: transparent;
          pointer-events: auto !important;
          -webkit-app-region: no-drag !important;
          cursor: pointer;
          z-index: 99998 !important;
          opacity: 1;
          transition: opacity 160ms ease, transform 160ms ease;
        }
        .ag-ko-st-handle::after {
          content: '';
          position: absolute; top: 0; left: 50%; transform: translateX(-50%);
          width: 56px; height: 4px; border-radius: 0 0 4px 4px;
          background: rgba(148, 163, 184, 0.65);
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
          pointer-events: none;
          transition: background-color 140ms ease;
        }
        .ag-ko-st-handle:hover::after {
          background: rgba(203, 213, 225, 0.9);
        }
        html.ag-ko-remote-active .ag-ko-st-handle,
        .ag-ko-st-handle.ag-ko-st-handle-hidden {
          opacity: 0 !important;
          pointer-events: none !important;
          transform: translate(-50%, -4px) !important;
        }
        .ag-ko-st-bar {
          position: fixed; top: 5px; left: 50%; transform: translate(-50%, -4px);
          z-index: 99999 !important;
          display: inline-flex; align-items: center; gap: 3px;
          padding: 2px; border-radius: 8px;
          background: color-mix(in srgb, var(--sidebar-secondary, #1e2026) 88%, transparent);
          border: 1px solid var(--border, rgba(127,127,127,.28));
          box-shadow: 0 2px 8px rgba(0,0,0,.22);
          backdrop-filter: blur(8px);
          user-select: none;
          opacity: 0;
          pointer-events: none;
          transition: opacity 160ms ease, transform 160ms ease;
        }
        .ag-ko-st-tab {
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          min-width: 58px; height: 24px; padding: 0 10px; border: none; border-radius: 6px;
          background: transparent; color: var(--muted-foreground, #9aa0a6);
          font: inherit; font-size: 12px; font-weight: 500; cursor: pointer;
          pointer-events: none;
          transition: background-color 120ms ease, color 120ms ease;
        }
        html.ag-ko-remote-active .ag-ko-st-bar,
        .ag-ko-st-bar.ag-ko-st-visible,
        .ag-ko-st-bar:hover,
        .ag-ko-st-bar:has(:focus-visible) {
          opacity: 1 !important;
          pointer-events: auto !important;
          -webkit-app-region: no-drag !important;
          transform: translate(-50%, 0) !important;
        }
        html.ag-ko-remote-active .ag-ko-st-bar .ag-ko-st-tab,
        .ag-ko-st-bar.ag-ko-st-visible .ag-ko-st-tab,
        .ag-ko-st-bar:hover .ag-ko-st-tab,
        .ag-ko-st-bar:has(:focus-visible) .ag-ko-st-tab {
          pointer-events: auto !important;
          -webkit-app-region: no-drag !important;
        }
        .ag-ko-st-tab:hover { color: var(--foreground, inherit); }
        .ag-ko-st-tab[data-active="true"] {
          background: var(--background, rgba(255,255,255,.1));
          color: var(--foreground, inherit);
          box-shadow: 0 1px 2px rgba(0,0,0,.15);
        }
        .ag-ko-st-badge {
          display: inline-flex; align-items: center; justify-content: center;
          min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px;
          font-size: 10px; font-weight: 600; line-height: 1;
          background: color-mix(in srgb, currentColor 14%, transparent);
        }
        .ag-ko-rt-panel {
          flex: 1 1 auto; min-height: 0; width: 100%; overflow-y: auto; overscroll-behavior: none;
          padding: 2px 8px 16px; box-sizing: border-box; user-select: none;
        }
        .ag-ko-rt-computer { margin-bottom: 6px; }
        .ag-ko-rt-hdr {
          display: flex; align-items: center; gap: 6px; width: 100%;
          border: none; background: transparent; color: var(--foreground, inherit);
          border-radius: 7px; padding: 5px 6px; cursor: pointer; text-align: left;
          font: inherit; font-size: 12.5px; font-weight: 600;
        }
        .ag-ko-rt-hdr:hover { background: var(--sidebar-muted, rgba(127,127,127,.12)); }
        .ag-ko-rt-chev {
          flex: none; width: 12px; text-align: center; font-size: 10px;
          color: var(--muted-foreground, #9aa0a6); transition: transform 120ms ease;
        }
        .ag-ko-rt-chev[data-open="true"] { transform: rotate(90deg); }
        .ag-ko-rt-dot {
          flex: none; width: 7px; height: 7px; border-radius: 999px;
          background: #3fb950;
        }
        .ag-ko-rt-dot[data-kind="cloud"] { background: #58a6ff; }
        .ag-ko-rt-dot[data-kind="offline"] { background: var(--muted-foreground, #777); opacity: .55; }
        .ag-ko-rt-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ag-ko-rt-cnt { flex: none; font-size: 11px; font-weight: 500; color: var(--muted-foreground, #9aa0a6); }
        .ag-ko-rt-projects { padding-left: 12px; }
        .ag-ko-rt-proj { margin: 2px 0; }
        .ag-ko-rt-proj-hdr {
          display: flex; align-items: center; gap: 5px; width: 100%;
          border: none; background: transparent; color: var(--muted-foreground, #9aa0a6);
          border-radius: 6px; padding: 4px 6px; cursor: pointer; text-align: left;
          font: inherit; font-size: 12px; font-weight: 500;
        }
        .ag-ko-rt-proj-hdr:hover { background: var(--sidebar-muted, rgba(127,127,127,.12)); color: var(--foreground, inherit); }
        .ag-ko-rt-sessions { padding-left: 14px; display: flex; flex-direction: column; gap: 1px; }
        .ag-ko-rt-row {
          display: flex; align-items: center; gap: 6px; width: 100%;
          border: none; background: transparent; color: var(--secondary-foreground, inherit);
          border-radius: 7px; padding: 5px 8px; cursor: pointer; text-align: left;
          font: inherit; font-size: 13px;
        }
        .ag-ko-rt-row:hover { background: var(--sidebar-muted, rgba(127,127,127,.12)); color: var(--foreground, inherit); }
        .ag-ko-rt-row[data-selected="true"] {
          background: var(--sidebar-secondary, rgba(127,127,127,.22));
          color: var(--foreground, inherit); font-weight: 500;
        }
        .ag-ko-rt-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ag-ko-rt-time { flex: none; font-size: 11px; color: var(--muted-foreground, #9aa0a6); }
        .ag-ko-rt-connect {
          flex: none; padding: 2px 7px; border-radius: 5px; font-size: 11px; font-weight: 500;
          border: 1px solid var(--border, rgba(127,127,127,.3));
          background: transparent; color: var(--foreground, inherit); cursor: pointer;
        }
        .ag-ko-rt-connect:hover { background: var(--sidebar-secondary, rgba(127,127,127,.2)); }
        .ag-ko-rt-empty {
          padding: 20px 12px; text-align: center; font-size: 12px;
          color: var(--muted-foreground, #9aa0a6); line-height: 1.5;
        }
        .ag-ko-rt-empty-btn {
          margin-top: 10px; padding: 5px 10px; border-radius: 6px; font: inherit; font-size: 12px;
          border: 1px solid var(--border, rgba(127,127,127,.3));
          background: var(--sidebar-secondary, rgba(127,127,127,.15));
          color: var(--foreground, inherit); cursor: pointer;
        }
        .ag-ko-rt-empty-btn:hover { opacity: .9; }
      `;
      (document.head || document.documentElement).append(style);
    }

    async function getCsrf(fresh) {
      if (csrf && !fresh) return csrf;
      try {
        const stored = localStorage.getItem('agy_session_csrf_token');
        if (stored && !fresh) return (csrf = stored);
      } catch {}
      try {
        const html = await (await fetch(location.href, { cache: 'no-store', credentials: 'include' })).text();
        const m = html.match(/"?csrfToken"?\s*:\s*"([^"]+)"/);
        if (m) return (csrf = m[1]);
      } catch {}
      return csrf;
    }

    function parseSshHostFromUri(uri) {
      if (typeof uri !== 'string' || !uri) return null;
      const sshRemote = /^vscode-remote:\/\/ssh-remote\+([0-9a-f]+)/i.exec(uri);
      if (sshRemote) {
        try {
          let hex = sshRemote[1], out = '';
          for (let i = 0; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
          const parsed = JSON.parse(out);
          if (typeof parsed?.hostName === 'string' && parsed.hostName) return parsed.hostName;
        } catch {}
      }
      const sshScheme = /^ssh:\/\/(?:[^@\/]+@)?([^\/:]+)/i.exec(uri);
      if (sshScheme) return sshScheme[1];
      return null;
    }

    function workspaceUrisOf(summary) {
      const uris = [];
      if (Array.isArray(summary?.trajectoryMetadata?.workspaceUris)) uris.push(...summary.trajectoryMetadata.workspaceUris);
      if (Array.isArray(summary?.workspaces)) {
        for (const w of summary.workspaces) {
          if (w?.workspaceFolderAbsoluteUri) uris.push(w.workspaceFolderAbsoluteUri);
        }
      }
      return uris.filter(Boolean);
    }

    function projectNameOf(summary) {
      for (const uri of workspaceUrisOf(summary)) {
        try {
          const decoded = decodeURIComponent(uri).replace(/[\\/]+$/, '');
          const base = decoded.split(/[\\/]/).pop();
          if (base && base !== 'standalone') return base;
        } catch {}
      }
      const pid = summary?.trajectoryMetadata?.projectId;
      if (pid && pid !== 'outside-of-project' && !/^[a-f0-9-]{36}$/i.test(pid)) return pid;
      return '프로젝트 없음';
    }

    function modifiedMsOf(summary) {
      for (const v of [summary?.lastModifiedTime, summary?.createdTime, summary?.trajectoryMetadata?.createdAt]) {
        if (!v) continue;
        if (typeof v === 'string') { const t = Date.parse(v); if (isFinite(t)) return t; }
        else if (typeof v === 'object' && v.seconds) return Number(v.seconds) * 1000;
      }
      return 0;
    }

    function relativeTime(ms) {
      if (!ms) return '';
      const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (diff < 60) return '방금';
      if (diff < 3600) return `${Math.floor(diff / 60)}분`;
      if (diff < 86400) return `${Math.floor(diff / 3600)}시간`;
      return `${Math.floor(diff / 86400)}일`;
    }

    function isArchivedOrSub(summary) {
      if (!summary) return true;
      if (summary.archived || summary.annotations?.archived) return true;
      if (summary.trajectoryMetadata?.parentConversationId) return true;
      return false;
    }

    function buildRemoteTree() {
      const computers = new Map();
      const ensureComputer = (key, name, kind, meta = {}) => {
        if (!computers.has(key)) computers.set(key, { key, name, kind, projects: new Map(), sessionCount: 0, ...meta });
        return computers.get(key);
      };
      const addSession = (comp, projectName, session) => {
        if (!comp.projects.has(projectName)) comp.projects.set(projectName, []);
        const list = comp.projects.get(projectName);
        if (list.some(s => s.id === session.id && s.windowId === session.windowId)) return;
        list.push(session);
        comp.sessionCount++;
      };

      // 1) 연결된 SSH 원격 창들의 세션 (메인 프로세스 집계)
      for (const rw of remoteWindows) {
        const comp = ensureComputer(`ssh:${rw.hostLabel}`, rw.hostLabel, 'ssh', { windowId: rw.windowId });
        for (const [id, summary] of Object.entries(rw.summaries || {})) {
          if (isArchivedOrSub(summary)) continue;
          addSession(comp, projectNameOf(summary), {
            id,
            windowId: rw.windowId,
            title: (summary.summary || summary.title || '제목 없는 대화').trim(),
            modifiedMs: modifiedMsOf(summary),
            selected: rw.activePath === `/c/${id}`,
          });
        }
      }

      // 2) 현재 창의 원격/클라우드/SSH URI 세션
      for (const [id, summary] of Object.entries(localSummaries || {})) {
        if (isArchivedOrSub(summary)) continue;
        const uris = workspaceUrisOf(summary);
        let sshHost = null;
        for (const u of uris) { sshHost = parseSshHostFromUri(u); if (sshHost) break; }
        const isCloud = Boolean(summary.cloud);
        if (!sshHost && !isCloud && !isSshWindow) continue;
        const compKey = sshHost ? `ssh:${sshHost}` : isSshWindow ? `ssh:${currentSshHost || 'current'}` : `cloud:${summary.trajectoryMetadata?.environmentId || 'default'}`;
        const compName = sshHost || (isSshWindow ? (currentSshHost || '현재 원격 컴퓨터') : (summary.trajectoryMetadata?.environmentId || '클라우드 원격'));
        const kind = sshHost || isSshWindow ? 'ssh' : 'cloud';
        const comp = ensureComputer(compKey, compName, kind, { windowId: null });
        addSession(comp, projectNameOf(summary), {
          id,
          windowId: null,
          title: (summary.summary || summary.title || '제목 없는 대화').trim(),
          modifiedMs: modifiedMsOf(summary),
          selected: location.pathname === `/c/${id}`,
        });
      }

      // 3) Remote Control Federation으로 연결된 다른 PC 목록 (지원 시)
      for (const loc of rcLocations) {
        if (!loc?.instanceId || (rcInfo?.instanceId && loc.instanceId === rcInfo.instanceId)) continue;
        const label = loc.displayName || loc.instanceId;
        const connected = loc.status === 'STATUS_CONNECTED' || loc.status === 1;
        const key = `rc:${loc.instanceId}`;
        if (!computers.has(key)) {
          ensureComputer(key, label, connected ? 'ssh' : 'offline', {
            rcInstanceId: loc.instanceId,
            rcUrl: rcInfo?.companionOrigin ? `${rcInfo.companionOrigin}/r/${encodeURIComponent(loc.instanceId)}` : null,
          });
        }
      }

      // 4) 최근/설정에 등록된 미연결 SSH 컴퓨터
      for (const h of sshHosts) {
        const label = typeof h === 'string' ? h : h?.host;
        if (!label) continue;
        const key = `ssh:${label}`;
        if (!computers.has(key)) {
          ensureComputer(key, label, 'offline', { sshEntry: typeof h === 'object' ? h : { host: label } });
        }
      }

      const list = [...computers.values()];
      for (const comp of list) {
        for (const sessions of comp.projects.values()) sessions.sort((a, b) => b.modifiedMs - a.modifiedMs);
        comp.sortedProjects = [...comp.projects.entries()].sort((a, b) => {
          const at = a[1][0]?.modifiedMs || 0, bt = b[1][0]?.modifiedMs || 0;
          return bt !== at ? bt - at : a[0].localeCompare(b[0]);
        });
      }
      list.sort((a, b) => {
        const rank = k => k === 'ssh' ? 0 : k === 'cloud' ? 1 : 2;
        if (rank(a.kind) !== rank(b.kind)) return rank(a.kind) - rank(b.kind);
        if (b.sessionCount !== a.sessionCount) return b.sessionCount - a.sessionCount;
        return a.name.localeCompare(b.name);
      });
      return list;
    }

    function openLocalSession(id) {
      const targetPath = `/c/${id}`;
      const existing = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${id}"] a, [data-testid="conversation-row-sidebar"][data-cascade-id="${id}"]`);
      if (existing) { existing.click(); return; }
      history.pushState({}, '', targetPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }

    function renderRemotePanel() {
      if (!remotePanel) return;
      const computers = buildRemoteTree();
      const totalRemote = computers.reduce((sum, c) => sum + c.sessionCount, 0);

      // 원격 탭 카운트 배지 갱신
      const badge = tabBar?.querySelector('[data-ag-ko-remote-count]');
      if (badge) {
        badge.textContent = String(totalRemote);
        badge.style.display = totalRemote > 0 ? 'inline-flex' : 'none';
      }

      if (activeTab !== 'remote') return;

      remotePanel.textContent = '';
      if (!computers.length) return;

      for (const comp of computers) {
        const compWrap = document.createElement('div');
        compWrap.className = 'ag-ko-rt-computer';
        const compOpen = !collapsed.has(`c:${comp.key}`);

        const compHdr = document.createElement('button');
        compHdr.type = 'button';
        compHdr.className = 'ag-ko-rt-hdr';
        const chev = document.createElement('span');
        chev.className = 'ag-ko-rt-chev';
        chev.dataset.open = String(compOpen);
        chev.textContent = '▶';
        const dot = document.createElement('span');
        dot.className = 'ag-ko-rt-dot';
        dot.dataset.kind = comp.kind;
        const name = document.createElement('span');
        name.className = 'ag-ko-rt-name';
        name.textContent = comp.name;
        name.title = comp.name;
        compHdr.append(chev, dot, name);

        if (comp.rcUrl && ipc && comp.sessionCount === 0) {
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'ag-ko-rt-connect';
          openBtn.textContent = '열기';
          openBtn.addEventListener('click', e => {
            e.stopPropagation();
            syncRemoteWebview(true, comp.rcUrl);
          });
          compHdr.append(openBtn);
        } else if (comp.kind === 'offline' && comp.sshEntry && !isSshWindow && ipc) {
          const conn = document.createElement('button');
          conn.type = 'button';
          conn.className = 'ag-ko-rt-connect';
          conn.textContent = '연결';
          conn.addEventListener('click', e => {
            e.stopPropagation();
            conn.disabled = true;
            conn.textContent = '연결 중…';
            ipc.invoke('ssh:connect', comp.sshEntry.host, { configFile: comp.sshEntry.configFile })
              .finally(() => { conn.disabled = false; conn.textContent = '연결'; fetchAll(true); });
          });
          compHdr.append(conn);
        } else {
          const cnt = document.createElement('span');
          cnt.className = 'ag-ko-rt-cnt';
          cnt.textContent = String(comp.sessionCount);
          compHdr.append(cnt);
        }

        compHdr.addEventListener('click', () => {
          const k = `c:${comp.key}`;
          if (collapsed.has(k)) collapsed.delete(k); else collapsed.add(k);
          saveCollapsed();
          renderRemotePanel();
        });
        compWrap.append(compHdr);

        if (compOpen && comp.sortedProjects.length) {
          const projList = document.createElement('div');
          projList.className = 'ag-ko-rt-projects';
          for (const [projName, sessions] of comp.sortedProjects) {
            const projWrap = document.createElement('div');
            projWrap.className = 'ag-ko-rt-proj';
            const projKey = `p:${comp.key}:${projName}`;
            const projOpen = !collapsed.has(projKey);

            const projHdr = document.createElement('button');
            projHdr.type = 'button';
            projHdr.className = 'ag-ko-rt-proj-hdr';
            const pChev = document.createElement('span');
            pChev.className = 'ag-ko-rt-chev';
            pChev.dataset.open = String(projOpen);
            pChev.textContent = '▶';
            const pName = document.createElement('span');
            pName.className = 'ag-ko-rt-name';
            pName.textContent = `📁 ${projName}`;
            pName.title = projName;
            const pCnt = document.createElement('span');
            pCnt.className = 'ag-ko-rt-cnt';
            pCnt.textContent = String(sessions.length);
            projHdr.append(pChev, pName, pCnt);
            projHdr.addEventListener('click', () => {
              if (collapsed.has(projKey)) collapsed.delete(projKey); else collapsed.add(projKey);
              saveCollapsed();
              renderRemotePanel();
            });
            projWrap.append(projHdr);

            if (projOpen) {
              const sessList = document.createElement('div');
              sessList.className = 'ag-ko-rt-sessions';
              for (const s of sessions) {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'ag-ko-rt-row';
                row.dataset.selected = String(Boolean(s.selected));
                row.title = s.title;
                const title = document.createElement('span');
                title.className = 'ag-ko-rt-title';
                title.textContent = s.title;
                const time = document.createElement('span');
                time.className = 'ag-ko-rt-time';
                time.textContent = relativeTime(s.modifiedMs);
                row.append(title, time);
                row.addEventListener('click', () => {
                  if (s.windowId != null && ipc) {
                    ipc.invoke('ag-ko-open-remote-session', s.windowId, s.id).catch(() => {});
                  } else {
                    openLocalSession(s.id);
                  }
                });
                sessList.append(row);
              }
              projWrap.append(sessList);
            }
            projList.append(projWrap);
          }
          compWrap.append(projList);
        }
        remotePanel.append(compWrap);
      }
    }

    const DEFAULT_REMOTE_URL = 'https://antigravity.google.com/remote';
    let lastBoundsKey = '';

    function remoteHomeUrl() {
      if (rcInfo?.companionOrigin) {
        return rcInfo.companionOrigin.replace(/\/+$/, '') + '/remote';
      }
      return DEFAULT_REMOTE_URL;
    }

    function computeRightPaneBounds() {
      // 상단 고정 탭 바 및 타이틀바 아래 전체 영역에 원격 웹앱을 도킹한다(사이드바 접기 시에도 상단 탭으로 언제든 로컬 복귀 가능).
      const overlayHeight = navigator.windowControlsOverlay?.getTitlebarAreaRect?.()?.height || 0;
      const barBottom = tabBar && tabBar.isConnected ? Math.ceil(tabBar.getBoundingClientRect().bottom + 6) : 0;
      const top = Math.max(40, Math.ceil(overlayHeight), barBottom);
      document.documentElement.style.setProperty('--ag-ko-remote-top', `${top}px`);
      return {
        x: 0,
        y: top,
        width: Math.max(0, Math.ceil(window.innerWidth)),
        height: Math.max(0, Math.ceil(window.innerHeight - top)),
      };
    }

    function syncRemoteWebview(forceNavigate, customUrl) {
      if (!ipc || isSshWindow) return;
      const modalBlocking = Boolean(document.querySelector('[data-ag-ko-modal-open="1"]'));
      if (activeTab !== 'remote' || modalBlocking) {
        if (lastBoundsKey !== 'hidden') {
          lastBoundsKey = 'hidden';
          ipc.invoke('ag-ko-remote-view-sync', { visible: false }).catch(() => {});
        }
        return;
      }
      const bounds = computeRightPaneBounds();
      if (bounds.width < 80 || bounds.height < 80) return;
      const url = customUrl || remoteHomeUrl();
      const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height},${url}`;
      if (!forceNavigate && key === lastBoundsKey) return;
      lastBoundsKey = key;
      ipc.invoke('ag-ko-remote-view-sync', { visible: true, url, bounds, navigate: Boolean(forceNavigate) }).catch(() => {});
    }

    const INERT_PROTECTED_SEL = '[data-ag-ko-sidebar-tabs], [data-ag-ko-patch-update], [data-ag-ko-modal-open], #ag-ko-local-img-modal, .ag-ko-st-bar, .ag-ko-pu-wrap, [aria-label*="Minimize" i], [aria-label*="Maximize" i], [aria-label*="Close" i], [aria-label*="최소화"], [aria-label*="최대화"], [aria-label*="닫기"]';

    function markInertRecursive(container) {
      if (!container || !container.children) return;
      for (const el of container.children) {
        if (!el || el.nodeType !== 1) continue;
        if (el === tabBar || (el.matches && el.matches(INERT_PROTECTED_SEL))) continue;
        if ((tabBar && el.contains && el.contains(tabBar)) || (el.querySelector && el.querySelector(INERT_PROTECTED_SEL))) {
          // 보호 대상을 자손으로 포함한 조상은 통째로 inert 걸지 않고 형제 자식만 선별 적용
          markInertRecursive(el);
          continue;
        }
        if (!el.inert) {
          el.inert = true;
          el.dataset.agKoRemoteInert = '1';
        }
      }
    }

    function syncLocalInert(isRemote) {
      if (!document.body) return;
      if (isRemote) {
        try { document.activeElement?.blur?.(); } catch {}
        markInertRecursive(document.body);
        if (tabBar) {
          tabBar.inert = false;
          delete tabBar.dataset.agKoRemoteInert;
        }
      } else {
        for (const el of document.body.querySelectorAll('[data-ag-ko-remote-inert="1"]')) {
          el.inert = false;
          delete el.dataset.agKoRemoteInert;
        }
      }
    }

    // 로컬 모드에서 상단 네이티브 헤더 칩과 겹치지 않도록 평소에 숨기고 상단 얇은 핸들 바만 표시한다.
    // 진입은 핸들 바 위(y<=18, 중앙 ±70px)로 좁히고, 열린 뒤에는 버튼 전체(y<=48, 중앙 ±130px)로 유지(히스테리시스)한다.
    const PILL_ENTER_Y = 18;
    const PILL_ENTER_HALF_X = 70;
    const PILL_KEEP_Y = 48;
    const PILL_KEEP_HALF_X = 130;
    const PILL_HIDE_DELAY_MS = 280;
    let pillVisible = false;
    let pillHovered = false;
    let pillHideTimer = null;

    function isPointNearPill(clientX, clientY, viewportWidth, currentlyVisible) {
      if (typeof clientX !== 'number' || typeof clientY !== 'number') return false;
      const maxY = currentlyVisible ? PILL_KEEP_Y : PILL_ENTER_Y;
      const maxHalfX = currentlyVisible ? PILL_KEEP_HALF_X : PILL_ENTER_HALF_X;
      if (clientY < 0 || clientY > maxY) return false;
      const centerX = (Number(viewportWidth) || 0) / 2;
      return Math.abs(clientX - centerX) <= maxHalfX;
    }

    function setPillVisible(next) {
      const want = Boolean(next);
      const barSynced = !tabBar || tabBar.classList.contains('ag-ko-st-visible') === want;
      const handleSynced = !tabHandle || tabHandle.classList.contains('ag-ko-st-handle-hidden') === want;
      if (pillVisible === want && barSynced && handleSynced) return;
      pillVisible = want;
      if (tabBar) tabBar.classList.toggle('ag-ko-st-visible', want);
      if (tabHandle) tabHandle.classList.toggle('ag-ko-st-handle-hidden', want);
    }

    function cancelHidePill() {
      if (pillHideTimer) { clearTimeout(pillHideTimer); pillHideTimer = null; }
    }

    function scheduleHidePill(delayMs = PILL_HIDE_DELAY_MS) {
      if (activeTab === 'remote' && !isSshWindow) return;
      if (!pillVisible || pillHideTimer) return;
      const wait = typeof delayMs === 'number' ? delayMs : PILL_HIDE_DELAY_MS;
      pillHideTimer = setTimeout(() => {
        pillHideTimer = null;
        if (!pillHovered && !(activeTab === 'remote' && !isSshWindow)) {
          setPillVisible(false);
        }
      }, wait);
    }

    function handlePillProximityMove(ev) {
      if (activeTab === 'remote' && !isSshWindow) {
        cancelHidePill();
        setPillVisible(true);
        return;
      }
      const near = pillHovered || isPointNearPill(ev && ev.clientX, ev && ev.clientY, window.innerWidth, pillVisible);
      if (near) {
        cancelHidePill();
        setPillVisible(true);
        return;
      }
      scheduleHidePill();
    }

    function handlePillWindowLeave() {
      pillHovered = false;
      scheduleHidePill();
    }

    function applyTabState() {
      const isRemote = activeTab === 'remote' && !isSshWindow;
      syncRemoteWebview(false);
      document.documentElement.classList.toggle('ag-ko-remote-active', isRemote);
      syncLocalInert(isRemote);
      if (isRemote) {
        cancelHidePill();
        setPillVisible(true);
      } else if (!pillHovered) {
        scheduleHidePill();
      }
      if (tabBar) {
        for (const btn of tabBar.querySelectorAll('.ag-ko-st-tab')) {
          btn.dataset.active = String(btn.dataset.tab === activeTab);
        }
      }
      if (currentList) currentList.style.display = '';
      if (remotePanel) remotePanel.style.display = 'none';
      if (activeTab === 'remote') renderRemotePanel();
    }

    function setTab(next) {
      activeTab = next;
      try { sessionStorage.setItem(TAB_KEY, next); } catch {}
      if (next === 'remote') {
        try { document.activeElement?.blur?.(); } catch {}
      }
      applyTabState();
      try { window.dispatchEvent(new CustomEvent('ag-ko-sidebar-tab-change', { detail: { tab: next } })); } catch {}
      if (next === 'remote') fetchAll(true);
    }

    async function fetchAll(force) {
      if (fetching) return;
      if (!force && Date.now() - lastFetch < 4000) return;
      fetching = true;
      try {
        // 1) 현재 창의 대화 목록
        let tok = await getCsrf(false);
        const call = t => fetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
          method: 'POST', credentials: 'include', signal: AbortSignal.timeout(4000),
          headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', ...(t ? { 'x-codeium-csrf-token': t } : {}) },
          body: '{}',
        });
        let res = await call(tok);
        if (res.status === 401 || res.status === 403) res = await call(await getCsrf(true));
        if (res.ok) {
          const data = await res.json();
          localSummaries = data.trajectorySummaries || {};
        }
      } catch {}

      try {
        // 2) 현재 창의 Remote Control 정보 조회
        const prevOrigin = rcInfo?.companionOrigin || '';
        const tok = await getCsrf(false);
        const rcRes = await fetch('/exa.language_server_pb.LanguageServerService/GetRemoteControlInfo', {
          method: 'POST', credentials: 'include', signal: AbortSignal.timeout(3000),
          headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', ...(tok ? { 'x-codeium-csrf-token': tok } : {}) },
          body: '{}',
        });
        if (rcRes.ok) {
          rcInfo = await rcRes.json();
          if (!prevOrigin && rcInfo?.companionOrigin && activeTab === 'remote' && lastBoundsKey === 'hidden') {
            syncRemoteWebview(false);
          }
        }
      } catch {}

      try {
        // 3) 열려 있는 SSH 원격 창들의 대화 목록 및 SSH 상태
        if (ipc) {
          const state = await ipc.invoke('ssh:get-state').catch(() => null);
          if (state?.currentHost) {
            isSshWindow = true;
            currentSshHost = state.currentHost;
          }
          const list = await ipc.invoke('ag-ko-list-remote-windows');
          if (Array.isArray(list)) remoteWindows = list;
        }
      } catch {}

      try {
        // 4) 최근/SSH 설정 호스트 목록 (preload에서 직접 IPC 호출)
        if (!isSshWindow && ipc) {
          const res = await ipc.invoke('ssh:list-hosts', {});
          const hosts = [];
          if (Array.isArray(res?.recent)) hosts.push(...res.recent);
          if (Array.isArray(res?.configHosts)) hosts.push(...res.configHosts);
          if (Array.isArray(res?.hosts)) hosts.push(...res.hosts);
          sshHosts = hosts;
        }
      } catch {}

      lastFetch = Date.now();
      fetching = false;
      renderRemotePanel();
    }

    function mount() {
      frame = 0;
      if (!document.body) return;
      injectStyles();
      const list = document.querySelector(LIST_SEL);
      if (list && currentList !== list) currentList = list;

      if (!tabHandle || !tabHandle.isConnected) {
        if (tabHandle) tabHandle.remove();
        tabHandle = document.createElement('div');
        tabHandle.className = 'ag-ko-st-handle';
        tabHandle.setAttribute('data-ag-ko-skip', '1');
        tabHandle.setAttribute('data-ag-ko-sidebar-tabs', '1');
        tabHandle.setAttribute('aria-hidden', 'true');
        const openFromHandle = () => {
          cancelHidePill();
          setPillVisible(true);
        };
        tabHandle.addEventListener('mouseenter', openFromHandle);
        tabHandle.addEventListener('pointerenter', openFromHandle);
        tabHandle.addEventListener('click', openFromHandle);
        // 핸들에서 벗어난 뒤 .ag-ko-st-bar로 내려올 여유(500ms)를 두고, 진입하지 않으면 안전하게 닫는다.
        tabHandle.addEventListener('mouseleave', () => scheduleHidePill(500));
        if (pillVisible) tabHandle.classList.add('ag-ko-st-handle-hidden');
        document.body.appendChild(tabHandle);
      }

      if (!tabBar || !tabBar.isConnected) {
        if (tabBar) tabBar.remove();
        tabBar = document.createElement('div');
        tabBar.className = 'ag-ko-st-bar';
        tabBar.setAttribute('data-ag-ko-skip', '1');
        tabBar.setAttribute('data-ag-ko-sidebar-tabs', '1');

        const localBtn = document.createElement('button');
        localBtn.type = 'button';
        localBtn.className = 'ag-ko-st-tab';
        localBtn.dataset.tab = 'local';
        localBtn.textContent = '로컬';
        localBtn.addEventListener('click', () => { setTab('local'); localBtn.blur?.(); });

        const remoteBtn = document.createElement('button');
        remoteBtn.type = 'button';
        remoteBtn.className = 'ag-ko-st-tab';
        remoteBtn.dataset.tab = 'remote';
        const remoteLabel = document.createElement('span');
        remoteLabel.textContent = '원격';
        const remoteBadge = document.createElement('span');
        remoteBadge.className = 'ag-ko-st-badge';
        remoteBadge.setAttribute('data-ag-ko-remote-count', '1');
        remoteBadge.style.display = 'none';
        remoteBtn.append(remoteLabel, remoteBadge);
        remoteBtn.addEventListener('click', () => { setTab('remote'); remoteBtn.blur?.(); });

        tabBar.append(localBtn, remoteBtn);
        tabBar.addEventListener('mouseenter', () => {
          pillHovered = true;
          cancelHidePill();
          setPillVisible(true);
        });
        // 타이틀바 drag 영역으로 이탈 시 mousemove가 발화하지 않으므로 mouseleave에서 직접 유예 숨김을 예약한다.
        tabBar.addEventListener('mouseleave', () => {
          pillHovered = false;
          scheduleHidePill();
        });
        if (pillVisible) tabBar.classList.add('ag-ko-st-visible');
        document.body.appendChild(tabBar);
      }

      applyTabState();
      if (!lastFetch) fetchAll(true);
    }

    const schedule = () => { if (!frame) frame = requestAnimationFrame(mount); };
    function start() {
      if (!document.body) return setTimeout(start, 20);
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      window.addEventListener('mousemove', handlePillProximityMove, { passive: true });
      document.addEventListener('mouseleave', handlePillWindowLeave, { passive: true });
      window.addEventListener('blur', handlePillWindowLeave, { passive: true });
      window.addEventListener('resize', () => { if (activeTab === 'remote') syncRemoteWebview(false); }, { passive: true });
      window.addEventListener('ag-ko-modal-visibility', () => { if (activeTab === 'remote') syncRemoteWebview(false); });
      window.addEventListener('beforeunload', () => {
        if (ipc) ipc.invoke('ag-ko-remote-view-sync', { visible: false }).catch(() => {});
      });
      schedule();
      setInterval(() => fetchAll(false), 10000);
      setInterval(() => { if (activeTab === 'remote') syncRemoteWebview(false); }, 600);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] sidebar_tabs failed', e); } catch {}
  }
})();
