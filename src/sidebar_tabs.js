;/* ==== Antigravity 한글화 패치: 왼쪽 사이드바 로컬/원격 탭 ==== */
// 왼쪽 대화 목록 상단에 [로컬] / [원격] 탭을 추가한다.
// 원격 탭에서는 컴퓨터(대분류) > 프로젝트(중분류) > 원격 세션 순으로 트리 구조를 보여 준다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window !== window.top || !/^https:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin)) return;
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
    let remotePanel = null;
    let currentList = null;
    let frame = 0;

    function injectStyles() {
      if (document.getElementById('ag-ko-sidebar-tabs-style')) return;
      const style = document.createElement('style');
      style.id = 'ag-ko-sidebar-tabs-style';
      style.textContent = `
        .ag-ko-st-bar {
          flex: none; display: flex; align-items: center; gap: 4px;
          margin: 4px 8px 6px; padding: 3px; border-radius: 8px;
          background: color-mix(in srgb, var(--sidebar-secondary, rgba(127,127,127,.14)) 70%, transparent);
          border: 1px solid var(--border, rgba(127,127,127,.2));
          user-select: none;
        }
        .ag-ko-st-tab {
          flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          height: 26px; padding: 0 8px; border: none; border-radius: 6px;
          background: transparent; color: var(--muted-foreground, #9aa0a6);
          font: inherit; font-size: 12px; font-weight: 500; cursor: pointer;
          transition: background-color 120ms ease, color 120ms ease;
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
      if (!isSshWindow && ipc) {
        const webUrl = remoteHomeUrl();
        const rcBar = document.createElement('div');
        rcBar.style.cssText = 'display:flex;gap:4px;margin:2px 0 8px;';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'ag-ko-rt-empty-btn';
        backBtn.style.cssText = 'margin:0;flex:none;padding:5px 7px;';
        backBtn.title = '뒤로';
        backBtn.textContent = '←';
        backBtn.addEventListener('click', () => {
          ipc.invoke('ag-ko-remote-view-action', 'back').catch(() => {});
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'ag-ko-rt-empty-btn';
        homeBtn.style.cssText = 'margin:0;flex:1;padding:5px 6px;font-weight:500;';
        homeBtn.textContent = '웹앱 홈';
        homeBtn.addEventListener('click', () => {
          ipc.invoke('ag-ko-remote-view-action', 'home', webUrl).catch(() => {});
        });
        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.className = 'ag-ko-rt-empty-btn';
        reloadBtn.style.cssText = 'margin:0;flex:none;padding:5px 8px;';
        reloadBtn.title = '새로고침';
        reloadBtn.textContent = '↻';
        reloadBtn.addEventListener('click', () => {
          ipc.invoke('ag-ko-remote-view-action', 'reload').catch(() => {});
        });
        const extBtn = document.createElement('button');
        extBtn.type = 'button';
        extBtn.className = 'ag-ko-rt-empty-btn';
        extBtn.style.cssText = 'margin:0;flex:none;padding:5px 8px;';
        extBtn.title = '기본 브라우저로 열기';
        extBtn.textContent = '↗';
        extBtn.addEventListener('click', () => {
          ipc.invoke('ag-ko-remote-view-action', 'open-external', webUrl).catch(() => {});
        });
        rcBar.append(backBtn, homeBtn, reloadBtn, extBtn);
        remotePanel.append(rcBar);
      }

      if (!computers.length) {
        const empty = document.createElement('div');
        empty.className = 'ag-ko-rt-empty';
        empty.textContent = '오른쪽 화면에 Antigravity 원격 웹앱이 표시됩니다.';
        if (!isSshWindow && ipc) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ag-ko-rt-empty-btn';
          btn.textContent = 'SSH 컴퓨터 연결…';
          btn.addEventListener('click', () => {
            const trigger = document.querySelector('[data-testid="project-selector-connect-ssh-host"], [data-testid="ssh-connect-button"]');
            if (trigger) trigger.click();
            else {
              const host = window.prompt('연결할 SSH 호스트를 입력하세요 (예: user@host)');
              if (host && host.trim()) ipc.invoke('ssh:connect', host.trim(), {}).catch(() => {});
            }
          });
          empty.append(document.createElement('br'), btn);
        }
        remotePanel.append(empty);
        return;
      }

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
      // 왼쪽 사이드바 열의 오른쪽 경계와 상단 타이틀바 아래 영역을 계산한다.
      const anchor = tabBar || currentList;
      let sidebarRight = 260;
      const overlayHeight = navigator.windowControlsOverlay?.getTitlebarAreaRect?.()?.height || 0;
      let top = Math.max(38, Math.ceil(overlayHeight));
      if (anchor) {
        let el = anchor;
        while (el && el.parentElement && el.parentElement !== document.body) {
          const r = el.getBoundingClientRect();
          if (r.left <= 24 && r.width >= 180 && r.width <= window.innerWidth * 0.55 && r.height >= window.innerHeight * 0.5) {
            sidebarRight = Math.ceil(r.right);
          }
          el = el.parentElement;
        }
      }
      const mainView = document.querySelector('[data-testid="conversation-view"], main');
      if (mainView) {
        const mr = mainView.getBoundingClientRect();
        if (mr.width >= 200 && mr.height >= 200) {
          top = Math.max(top, Math.floor(mr.top));
          if (mr.left >= 160 && mr.left <= window.innerWidth * 0.6) sidebarRight = Math.floor(mr.left);
        }
      }
      return {
        x: sidebarRight,
        y: top,
        width: Math.max(0, Math.floor(window.innerWidth - sidebarRight)),
        height: Math.max(0, Math.floor(window.innerHeight - top)),
      };
    }

    function syncRemoteWebview(forceNavigate, customUrl) {
      if (!ipc || isSshWindow) return;
      if (activeTab !== 'remote') {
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

    function applyTabState() {
      if (tabBar) {
        for (const btn of tabBar.querySelectorAll('.ag-ko-st-tab')) {
          btn.dataset.active = String(btn.dataset.tab === activeTab);
        }
      }
      if (currentList) currentList.style.display = activeTab === 'remote' ? 'none' : '';
      if (remotePanel) remotePanel.style.display = activeTab === 'remote' ? 'block' : 'none';
      renderRemotePanel();
      syncRemoteWebview(false);
    }

    function setTab(next) {
      activeTab = next;
      try { sessionStorage.setItem(TAB_KEY, next); } catch {}
      if (next === 'remote') {
        try { document.activeElement?.blur?.(); } catch {}
      }
      applyTabState();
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
          if (rcInfo?.companionOrigin && rcInfo.companionOrigin !== prevOrigin && activeTab === 'remote') {
            syncRemoteWebview(true);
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
      const list = document.querySelector(LIST_SEL);
      if (!list || !list.parentElement) return;
      injectStyles();
      if (currentList !== list) currentList = list;

      if (!tabBar || !tabBar.isConnected || tabBar.nextElementSibling !== list) {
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
        localBtn.addEventListener('click', () => setTab('local'));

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
        remoteBtn.addEventListener('click', () => setTab('remote'));

        tabBar.append(localBtn, remoteBtn);
        list.parentElement.insertBefore(tabBar, list);
      }

      if (!remotePanel || !remotePanel.isConnected || remotePanel.previousElementSibling !== list) {
        if (remotePanel) remotePanel.remove();
        remotePanel = document.createElement('div');
        remotePanel.className = 'ag-ko-rt-panel';
        remotePanel.setAttribute('data-ag-ko-skip', '1');
        remotePanel.setAttribute('data-ag-ko-remote-panel', '1');
        list.parentElement.insertBefore(remotePanel, list.nextSibling);
      }

      applyTabState();
      if (!lastFetch) fetchAll(true);
    }

    const schedule = () => { if (!frame) frame = requestAnimationFrame(mount); };
    function start() {
      if (!document.body) return setTimeout(start, 20);
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      window.addEventListener('resize', () => { if (activeTab === 'remote') syncRemoteWebview(false); }, { passive: true });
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
