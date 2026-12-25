;/* ==== Antigravity PC 커스텀: 프로젝트(컨트롤 타워) 모드 & 우측 스레드 패널 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__agKoRemotePreload) return;
    const isLocalApp = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(location.origin);
    if (!isLocalApp) return;

    // 우측 스레드 WebContentsView 내부에서는 중첩 UI를 띄우지 않음.
    // 단, 사용자가 스레드 패널을 직접 클릭했을 때 메인 프로세스에 즉시 알려
    // CT 진입·전환 직후의 자동 포커스 탈취 차단 가드를 해제하고 정상 입력을 허용한다.
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) {
      try {
        const threadIpc = require('electron').ipcRenderer;
        if (threadIpc && !window.__agKoThreadInteractWired) {
          window.__agKoThreadInteractWired = true;
          const notifyUserInteract = ev => {
            if (ev && ev.isTrusted === false) return;
            try { threadIpc.send('ag-ko-proj-thread-view-user-interact'); } catch {}
          };
          window.addEventListener('pointerdown', notifyUserInteract, true);
          window.addEventListener('mousedown', notifyUserInteract, true);
          window.addEventListener('touchstart', notifyUserInteract, true);
        }
      } catch {}
      return;
    }
    if (window.__agKoProjectModeInstalled) return;
    window.__agKoProjectModeInstalled = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}
    if (!ipc) return;

    const UUID_PATH_RE = /^\/c\/([a-f0-9-]{36})(?:\/|$)/i;
    const CT_TAG_RE = /^(\[CT(?:-(?:보관|ARCHIVED))?\]\s*)/i;
    const CT_ARCHIVED_RE = /^\[CT-(?:보관|ARCHIVED)\]\s*/i;
    const REL_TIME_EXACT_RE = /^(?:방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const REL_TIME_TAIL_RE = /\s*(방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const SHORTCUT_EXACT_RE = /^(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta|⌘|⌃|⌥|⇧)(?:\s*\+\s*|\s*))+[A-Za-z0-9]+$/i;
    const SHORTCUT_TAIL_RE = /\s*(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta)\s*\+\s*(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta)\s*\+\s*)*[A-Za-z0-9]+|[⌘⌃⌥⇧]+\s*\+?\s*[A-Za-z0-9]+)$/i;
    const LOCAL_HOST_LABEL_EXACT_RE = /^(?:이\s*컴퓨터|this\s*computer|this\s*machine|this\s*device|local(?:\s*machine)?|로컬)$/i;
    const LOCAL_HOST_LABEL_TAIL_RE = /\s*(?:이\s*컴퓨터|this\s*computer|this\s*machine|this\s*device)$/i;
    const NON_HOST_META_EXACT_RE = /^(?:standalone|outside-of-project|프로젝트\s*없음|no\s*project)$/i;
    const REMOTE_HOST_LABEL_RE = /^(?:[a-z0-9]+-[a-z0-9._-]+(?:\.\.\.|…)?|[a-z0-9._-]+(?:\.\.\.|…)|ssh[:\s].+)$/i;
    function stripShortcutTail(s) {
      let out = String(s || '').trim();
      for (let i = 0; i < 3; i++) {
        const next = out.replace(SHORTCUT_TAIL_RE, '').trim();
        if (next === out) break;
        out = next;
      }
      return out;
    }
    function stripHostLabelTail(s) {
      let out = String(s || '').trim();
      for (let i = 0; i < 2; i++) {
        const next = out.replace(LOCAL_HOST_LABEL_TAIL_RE, '').trim();
        if (next === out) break;
        out = next;
      }
      return out;
    }
    function stripCtTag(s) {
      return String(s || '').replace(CT_TAG_RE, '').trim();
    }
    function formatRemoteHostBadgeText(rawLabel, maxChars = 6) {
      const clean = String(rawLabel || '').trim().replace(/(?:\.{2,}|…)+\s*$/, '').trim();
      if (!clean) return '원격';
      const chars = Array.from(clean);
      if (chars.length > maxChars) {
        return chars.slice(0, maxChars).join('') + '...';
      }
      return clean;
    }
    function formatCompactRelTime(rawTime) {
      const s = String(rawTime || '').trim();
      if (!s) return '';
      const koM = /^(\d+)\s*(시간|분|초)(?:\s*전)?$/.exec(s);
      if (koM) {
        const unit = koM[2] === '시간' ? 'h' : (koM[2] === '분' ? 'm' : 's');
        return `${koM[1]}${unit}`;
      }
      return s;
    }
    function splitTitleAndTime(rawText) {
      const cleaned = stripHostLabelTail(stripShortcutTail(stripCtTag(rawText)));
      const tm = REL_TIME_TAIL_RE.exec(cleaned);
      if (tm && tm.index > 0) {
        const title = stripHostLabelTail(stripShortcutTail(cleaned.slice(0, tm.index)));
        const timeText = tm[1].trim();
        if (title) return { title, timeText };
      }
      return { title: cleaned, timeText: '' };
    }
    function extractRowMeta(row) {
      const texts = [];
      try {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          if (n.parentElement && n.parentElement.closest && n.parentElement.closest('kbd')) continue;
          const t = (n.nodeValue || '').trim();
          if (t) texts.push(t);
        }
      } catch {}
      const fullText = texts.length ? texts.join('') : (row.textContent || '').trim();
      const tagM = CT_TAG_RE.exec(fullText) || (texts[0] ? CT_TAG_RE.exec(texts[0]) : null);

      let timeText = '';
      let hostLabel = '';
      let remoteCandidate = '';
      let isRemoteHost = false;
      let hasExplicitLocalHost = false;

      // URL 또는 속성으로 원격 기기 여부 1차 확인
      try {
        const link = row.querySelector && row.querySelector('a[href]');
        const href = link ? String(link.getAttribute('href') || '') : '';
        if (href && /^\/(?:remote|m|machine|host)\//i.test(href)) {
          isRemoteHost = true;
        }
        const remoteAttr = row.getAttribute && (row.getAttribute('data-remote-host') || row.getAttribute('data-host') || row.getAttribute('data-machine'));
        if (remoteAttr) {
          const trimmedAttr = String(remoteAttr).trim();
          if (LOCAL_HOST_LABEL_EXACT_RE.test(trimmedAttr)) {
            hasExplicitLocalHost = true;
          } else {
            remoteCandidate = trimmedAttr;
            isRemoteHost = true;
          }
        }
      } catch {}

      // 제목 노드와 보조 메타 노드(호스트/시간/단축키) 분리
      let primaryTitleText = '';
      let metaStartIdx = 0;
      if (texts.length > 0) {
        const firstStripped = stripCtTag(texts[0]);
        if (firstStripped) {
          primaryTitleText = texts[0];
          metaStartIdx = 1;
        } else if (texts.length >= 2) {
          primaryTitleText = texts[1];
          metaStartIdx = 2;
        } else {
          primaryTitleText = texts[0];
          metaStartIdx = 1;
        }
      }

      for (let i = metaStartIdx; i < texts.length; i++) {
        const part = texts[i];
        if (!part) continue;
        if (SHORTCUT_EXACT_RE.test(part)) continue;
        if (REL_TIME_EXACT_RE.test(part)) {
          if (!timeText) timeText = part;
          continue;
        }
        if (LOCAL_HOST_LABEL_EXACT_RE.test(part)) {
          hasExplicitLocalHost = true;
          continue;
        }
        if (NON_HOST_META_EXACT_RE.test(part)) {
          continue;
        }
        if (REMOTE_HOST_LABEL_RE.test(part) && !remoteCandidate) {
          remoteCandidate = part;
        }
      }

      // 로컬 배지(이 컴퓨터 / This computer / This machine)가 명시된 행은 로컬 우선 판정
      if (hasExplicitLocalHost) {
        isRemoteHost = false;
        hostLabel = '';
      } else if (remoteCandidate) {
        isRemoteHost = true;
        hostLabel = remoteCandidate;
      }

      const split = splitTitleAndTime(primaryTitleText || fullText);
      return {
        tag: tagM ? tagM[1] : (row.dataset.agCtTag || ''),
        title: split.title || '컨트롤 타워',
        timeText: formatCompactRelTime(timeText || split.timeText || ''),
        hostLabel,
        isRemoteHost,
        hasExplicitLocalHost,
      };
    }
    const WIDTH_KEY = 'ag_ko_proj_pane_width';
    const COLLAPSED_KEY = 'ag_ko_proj_pane_collapsed';
    const RECENT_FOLDERS_KEY = 'ag_ct_recent_folders_v1';
    const CT_INSTRUCTIONS_VER = '2026-12-13-v5';
    const CT_INST_SYNC_PREFIX = 'ag_ct_inst_ver_';

    function buildCtAutoSyncPrefix(isEn) {
      if (isEn) {
        return [
          '[Updated Control Tower Guidelines (Auto-Synced)]',
          '1. Distribute work in parallel (max 3 threads): Never pile independent tasks onto a running thread; assign to another idle thread or spawn a new thread (up to 3 total).',
          '2. Announce delegation & dynamic title: Always tell the user in chat which thread (by readable role/task name) gets what task before delegating, and start reused-thread messages with `[Task: short new task name]`.',
          '3. Mandatory 1-minute chat progress updates: While any child thread is running, check every 60s and always post a visible 1–2 line concrete progress update in chat.',
          '4. No raw IDs in chat: Never write raw thread/session UUIDs or hex IDs in user-facing chat messages; always use readable role/task names.',
          '---',
        ].join('\n');
      }
      return [
        '[최신 컨트롤 타워 공통 지침 자동 반영]',
        '1. 한 스레드 몰아주기 금지·병렬 분산: 실행 중인 스레드에 독립 작업을 쌓지 말고 다른 유휴 스레드나 새 스레드(최대 3개)에 병렬 분산하세요.',
        '2. 위임 사전 안내 & 이름 자동 갱신: 스레드에 일을 맡기기 전 채팅으로 어느 스레드(역할·작업명)에 무슨 일을 맡기는지 미리 알리고, 기존 스레드 재활용 시 첫 줄에 `[작업: 짧은 새 작업명]`을 적으세요.',
        '3. 매 1분 진행 보고 필수: 실행 중인 스레드가 있으면 60초 타이머로 점검하며 매 1분 채팅으로 구체적 진행 내용을 1~2줄 보고하세요.',
        '4. 채팅에 ID 표기 금지: 사용자 채팅에는 스레드·세션 UUID나 해시 ID를 절대 적지 말고 읽기 쉬운 역할·작업명으로만 부르세요.',
        '---',
      ].join('\n');
    }

    function maybeInjectCtInstructionsIntoSendPayload(payloadObj, cidHint, isCtFn, storageObj, isEn) {
      try {
        if (!payloadObj || typeof payloadObj !== 'object') return false;
        const cid = String(payloadObj.cascadeId || payloadObj.conversationId || cidHint || '').trim();
        if (!cid || typeof isCtFn !== 'function' || !isCtFn(cid)) return false;
        const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : null);
        if (!store) return false;
        if (store.getItem(CT_INST_SYNC_PREFIX + cid) === CT_INSTRUCTIONS_VER) return false;
        const items = payloadObj.items;
        if (!Array.isArray(items) || !items.length || !items[0] || typeof items[0].text !== 'string') return false;
        const origText = items[0].text;
        if (!origText.trim()) return false;
        if (origText.includes('[최신 컨트롤 타워 공통 지침 자동 반영]') || origText.includes('[Updated Control Tower Guidelines (Auto-Synced)]')) {
          try { store.setItem(CT_INST_SYNC_PREFIX + cid, CT_INSTRUCTIONS_VER); } catch {}
          return false;
        }
        items[0].text = `${buildCtAutoSyncPrefix(Boolean(isEn))}\n\n${origText}`;
        try { store.setItem(CT_INST_SYNC_PREFIX + cid, CT_INSTRUCTIONS_VER); } catch {}
        return true;
      } catch {
        return false;
      }
    }

    function installCtInstructionSyncFetchHook() {
      if (window.__agLocalCtInstSyncInstalled) return;
      window.__agLocalCtInstSyncInstalled = true;
      try {
        const origFetch = window.fetch;
        if (typeof origFetch !== 'function') return;
        window.fetch = function (input, init, ...rest) {
          let nextInit = init;
          try {
            const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
            if (/\/SendUserCascadeMessage\b/.test(urlStr) && init && typeof init.body === 'string' && init.body.trim().startsWith('{')) {
              const parsed = JSON.parse(init.body);
              const isCt = cid => Boolean(cid && projectsMap[cid]);
              if (maybeInjectCtInstructionsIntoSendPayload(parsed, activeProjectId, isCt, localStorage, detectAppLang() === 'en')) {
                nextInit = { ...init, body: JSON.stringify(parsed) };
              }
            }
          } catch {
            nextInit = init;
          }
          return origFetch.apply(this, [input, nextInit, ...rest]);
        };
      } catch {}
    }
    installCtInstructionSyncFetchHook();

    function loadRecentFolders() {
      try {
        const raw = localStorage.getItem(RECENT_FOLDERS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()).slice(0, 5) : [];
      } catch { return []; }
    }
    function rememberRecentFolder(folder) {
      const f = String(folder || '').trim();
      if (!f) return;
      const next = [f, ...loadRecentFolders().filter(x => x.toLowerCase() !== f.toLowerCase())].slice(0, 5);
      try { localStorage.setItem(RECENT_FOLDERS_KEY, JSON.stringify(next)); } catch {}
    }

    let projectsMap = {}; // id -> project
    let childIdsSet = new Set();
    const STALE_THREAD_MS = 3 * 24 * 60 * 60 * 1000;
    function isThreadStale(thread, nowMs) {
      if (!thread || typeof thread !== 'object') return false;
      if (thread.running === true || thread.waiting === true) return false;
      const st = String(thread.runState || thread.status || '').toUpperCase();
      if (/(?:RUNNING|PENDING|ACTIVE|IN_PROGRESS|WAITING|APPROVAL)/i.test(st)) return false;
      const rawTs = thread.updateTime || thread.lastModifiedTime || thread.mtimeMs || thread.updatedAt;
      if (rawTs === undefined || rawTs === null || rawTs === '') return false;
      let tsMs = 0;
      if (typeof rawTs === 'number') {
        tsMs = Number.isFinite(rawTs) ? rawTs : 0;
      } else {
        const num = Number(rawTs);
        if (Number.isFinite(num) && num > 1e11) tsMs = num;
        else {
          const parsed = Date.parse(String(rawTs));
          tsMs = Number.isFinite(parsed) ? parsed : 0;
        }
      }
      if (!tsMs || tsMs <= 0) return false;
      const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
      return (now - tsMs) >= STALE_THREAD_MS;
    }

    let localCascadeIdsSet = null;
    let liveStatusesMap = {};
    let activeProjectId = '';
    let activeTab = 'threads'; // 'threads' | 'context' | 'new-thread'
    let threadsList = [];
    const threadsCacheByProj = {}; // projectConvId -> last fetched threadsList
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
      if (m) return m[1];
      try {
        const activeView = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
        if (activeView) return activeView.getAttribute('data-cascade-id') || '';
      } catch {}
      return '';
    }

    function isRemoteProjectEntry(cid, row, meta) {
      if (!cid) return false;
      const existing = projectsMap && projectsMap[cid];
      if (existing && !existing.fromDom) return false;
      const resolvedMeta = meta || (row ? extractRowMeta(row) : null);
      if (resolvedMeta) {
        if (resolvedMeta.hasExplicitLocalHost) return false;
        if (resolvedMeta.isRemoteHost) return true;
        if (localCascadeIdsSet instanceof Set && localCascadeIdsSet.size > 0 && !localCascadeIdsSet.has(cid)) {
          return true;
        }
        return false;
      }
      if (existing && typeof existing.isRemoteHost === 'boolean') return existing.isRemoteHost;
      return Boolean(localCascadeIdsSet instanceof Set && localCascadeIdsSet.size > 0 && !localCascadeIdsSet.has(cid));
    }

    function isThreadRunning(th) {
      return Boolean(th && (
        th.running === true ||
        th.runState === 'RUN_STATE_RUNNING' ||
        th.status === 'CASCADE_RUN_STATUS_RUNNING' ||
        /RUNNING|BUSY/i.test(String(th.status || th.runState || ''))
      ));
    }

    function isActiveLocalProject() {
      return Boolean(activeProjectId && projectsMap[activeProjectId] && !isRemoteProjectEntry(activeProjectId));
    }

    function applyActiveProjectTransition(nextProjId, opts) {
      const hasExplicitRemote = Boolean(opts && typeof opts.isRemote === 'boolean');
      const nextIsRemote = Boolean(nextProjId && (hasExplicitRemote ? opts.isRemote : isRemoteProjectEntry(nextProjId)));
      const nextIsLocal = Boolean(nextProjId && projectsMap[nextProjId] && !nextIsRemote);
      const switchedToLocalProject = Boolean(nextIsLocal && nextProjId !== activeProjectId);
      activeProjectId = nextProjId;
      if (activeProjectId && typeof markCtDotSeen === 'function') markCtDotSeen(activeProjectId);
      window.__agCtActive = nextIsLocal;
      pendingPreserveMainFocus = switchedToLocalProject;
      if (!nextIsLocal && typeof clearMainComposerFocusTimers === 'function') {
        clearMainComposerFocusTimers();
      }
      dropdownOpen = false;
      activeTab = 'threads';
      const cached = nextIsLocal ? threadsCacheByProj[activeProjectId] : null;
      threadsList = (nextIsLocal && Array.isArray(cached)) ? cached.filter(t => !isThreadStale(t)) : [];
      const preferred = nextIsLocal ? (projectsMap[activeProjectId]?.lastSelectedThreadId || '') : '';
      selectedThreadId = nextIsLocal
        ? ((preferred && (!threadsList.length || threadsList.some(t => t.id === preferred))) ? preferred : (threadsList[0]?.id || ''))
        : '';
      if (typeof syncCompactBaseline === 'function') {
        if (nextIsLocal) {
          syncCompactBaseline(activeProjectId, true);
          const snapId = activeProjectId;
          setTimeout(() => {
            if (activeProjectId === snapId && isActiveLocalProject()) {
              syncCompactBaseline(snapId, false);
            }
          }, 350);
        } else {
          syncCompactBaseline('', true);
        }
      }
      if (typeof styleSidebar === 'function') styleSidebar();
      if (typeof renderPane === 'function') renderPane();
      if (switchedToLocalProject && typeof scheduleMainComposerFocus === 'function') {
        scheduleMainComposerFocus();
      }
      if (nextIsLocal && typeof refreshThreads === 'function') {
        void refreshThreads();
      }
    }

    function isRemoteTabActive() {
      // Antigravity 네이티브 원격 세션 통합으로 상단 로컬/원격 전환 바는 비활성화됨
      return false;
    }

    function openLocalConv(convId) {
      if (!convId) return;
      const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${convId}"]`);
      const isRemoteTarget = isRemoteProjectEntry(convId, row);

      // 원격 CT는 절대 pushState/location.assign('/c/...')를 호출하지 않고
      // 원본 네이티브 사이드바 행 클릭만으로 Antigravity 자체 원격 뷰어로 전환한다.
      // 동시에 이전 로컬 CT 상태(__agCtActive, 포커스 타이머, threadsList, 우측 패널)를 공통 전환 함수로 정리한다.
      if (isRemoteTarget) {
        if (row) {
          const wasHidden = row.classList.contains('ag-proj-hidden-child');
          if (wasHidden) row.classList.remove('ag-proj-hidden-child');
          const clickable = row.querySelector('a, button, [role="button"]') || row;
          try { clickable.click(); } catch {}
          if (wasHidden) row.classList.add('ag-proj-hidden-child');
        }
        applyActiveProjectTransition(convId, { isRemote: true });
        return;
      }

      const isAlreadyOpen = () => Boolean(
        getCurrentConvId() === convId &&
        document.querySelector(`[data-testid="conversation-view"][data-cascade-id="${convId}"]`)
      );
      if (isAlreadyOpen()) {
        checkActiveConversation(false);
        return;
      }

      if (row) {
        const wasHidden = row.classList.contains('ag-proj-hidden-child');
        if (wasHidden) row.classList.remove('ag-proj-hidden-child');
        const clickable = row.querySelector('a, button, [role="button"]') || row;
        try { clickable.click(); } catch {}
        if (wasHidden) row.classList.add('ag-proj-hidden-child');
        setTimeout(() => {
          if (isAlreadyOpen()) {
            checkActiveConversation(false);
            return;
          }
          try {
            history.pushState({}, '', `/c/${convId}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
          } catch {}
          setTimeout(() => checkActiveConversation(false), 180);
        }, 160);
        return;
      }

      // 사이드바에 행이 전혀 없는 순수 로컬 대화일 때만 SPA 라우팅 폴백
      try {
        history.pushState({}, '', `/c/${convId}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch {}
      setTimeout(() => {
        if (isAlreadyOpen()) {
          checkActiveConversation(false);
          return;
        }
        if (projectsMap && projectsMap[convId] && !projectsMap[convId].fromDom) {
          location.assign(`/c/${convId}`);
        }
      }, 220);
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
          -webkit-app-region: no-drag !important;
          user-select: none !important;
          position: relative !important;
          z-index: 2 !important;
        }
        #ag-ko-ct-group *, #ag-ko-ct-group button {
          -webkit-app-region: no-drag !important;
          user-select: none !important;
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
        .ag-ko-ct-host-badge {
          display: inline-block !important;
          vertical-align: middle !important;
          max-width: 88px !important;
          padding: 1px 6px !important;
          border-radius: 999px !important;
          font-size: 10px !important;
          font-weight: 600 !important;
          line-height: 1.35 !important;
          color: #93c5fd !important;
          background: rgba(59, 130, 246, 0.16) !important;
          border: 1px solid rgba(96, 165, 250, 0.28) !important;
          white-space: nowrap !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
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
          gap: 4px !important;
          width: 100% !important;
          min-width: 0 !important;
          padding: 0 6px 0 0 !important;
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
          user-select: none !important;
          -webkit-app-region: no-drag !important;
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
        .ag-ct-time {
          margin-left: auto !important;
          flex-shrink: 0 !important;
          font-size: 11px !important;
          font-weight: 400 !important;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
          font-variant-numeric: tabular-nums !important;
          color: rgba(255, 255, 255, 0.45) !important;
          white-space: nowrap !important;
        }
        .ag-ct-empty {
          padding: 6px 8px !important;
          font-size: 11.5px !important;
          color: #64748b !important;
        }
        .ag-ct-item-wrap {
          display: flex !important;
          flex-direction: column !important;
          gap: 3px !important;
          width: 100% !important;
        }
        .ag-ct-item.archived {
          opacity: 0.76 !important;
          border-left-color: #64748b !important;
          background: rgba(148, 163, 184, 0.08) !important;
        }
        .ag-ct-item-main {
          display: flex !important;
          align-items: center !important;
          gap: 8px !important;
          flex: 1 1 auto !important;
          min-width: 0 !important;
          background: transparent !important;
          border: none !important;
          padding: 8px 6px 8px 10px !important;
          color: inherit !important;
          font: inherit !important;
          text-align: left !important;
          cursor: pointer !important;
        }
        .ag-ct-more {
          display: inline-flex !important;
          align-items: center !important;
          justify-content: center !important;
          width: 22px !important;
          height: 22px !important;
          border-radius: 5px !important;
          border: none !important;
          background: transparent !important;
          color: #94a3b8 !important;
          font-size: 13px !important;
          line-height: 1 !important;
          cursor: pointer !important;
          flex-shrink: 0 !important;
        }
        .ag-ct-more:hover {
          background: rgba(148, 163, 184, 0.2) !important;
          color: #f8fafc !important;
        }
        .ag-ct-actions {
          display: flex !important;
          align-items: center !important;
          gap: 6px !important;
          padding: 2px 4px 4px 10px !important;
        }
        .ag-ct-act-btn {
          flex: 1 1 auto !important;
          height: 24px !important;
          padding: 0 8px !important;
          border-radius: 6px !important;
          border: 1px solid rgba(148, 163, 184, 0.26) !important;
          background: rgba(30, 41, 59, 0.78) !important;
          color: #cbd5e1 !important;
          font-size: 11px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
        }
        .ag-ct-act-btn:hover {
          background: rgba(99, 102, 241, 0.24) !important;
          color: #f8fafc !important;
        }
        .ag-ct-act-btn.danger {
          border-color: rgba(248, 113, 113, 0.35) !important;
          color: #fca5a5 !important;
        }
        .ag-ct-act-btn.danger:hover {
          background: rgba(239, 68, 68, 0.22) !important;
          color: #fecaca !important;
        }
        .ag-ct-arch-toggle {
          display: flex !important;
          align-items: center !important;
          justify-content: space-between !important;
          width: 100% !important;
          padding: 5px 8px !important;
          margin-top: 2px !important;
          border-radius: 6px !important;
          border: 1px dashed rgba(148, 163, 184, 0.22) !important;
          background: transparent !important;
          color: #94a3b8 !important;
          font-size: 11px !important;
          font-weight: 600 !important;
          cursor: pointer !important;
          box-sizing: border-box !important;
        }
        .ag-ct-arch-toggle:hover {
          background: rgba(148, 163, 184, 0.1) !important;
          color: #cbd5e1 !important;
        }
        /* 컨트롤 타워 초기 시스템 지침 및 지침 업데이트 말풍선은 채팅 화면에서 숨김 */
        .ag-ct-hidden-sysmsg {
          display: none !important;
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
        [data-ag-cu-hidden-native="1"] { display: none !important; }
        [data-ag-cu-tab-active="1"] [data-ag-cu-muted-native="1"] {
          background: transparent !important;
          box-shadow: none !important;
          opacity: 0.72 !important;
        }
        [data-ag-cu-settings-tab="1"][data-active="true"] {
          background: rgba(148, 163, 184, 0.18) !important;
          color: var(--foreground, #f8fafc) !important;
          font-weight: 600 !important;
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
        @keyframes ag-ct-dot-pingpong {
          0%, 100% { opacity: 0.45; transform: scale(0.82); box-shadow: 0 0 2px rgba(96, 165, 250, 0.35); }
          50% { opacity: 1; transform: scale(1.22); box-shadow: 0 0 10px #60a5fa; }
        }
        .ag-proj-dot {
          width: 7px !important;
          height: 7px !important;
          border-radius: 50% !important;
          flex-shrink: 0 !important;
          background: #64748b !important;
          opacity: 0.72 !important;
          animation: none !important;
        }
        .ag-proj-dot.running {
          background: #60a5fa !important;
          box-shadow: 0 0 8px #60a5fa !important;
          opacity: 1 !important;
          animation: ag-ct-dot-pingpong 1.15s ease-in-out infinite !important;
        }
        .ag-proj-dot.waiting {
          background: #facc15 !important;
          box-shadow: 0 0 6px rgba(250, 204, 21, 0.45) !important;
          opacity: 1 !important;
          animation: none !important;
        }
        .ag-proj-dot.done {
          background: #22c55e !important;
          box-shadow: 0 0 6px rgba(34, 197, 94, 0.45) !important;
          opacity: 1 !important;
          animation: none !important;
        }
        .ag-proj-dot.idle, .ag-proj-dot.stale, .ag-proj-dot.archived {
          background: #64748b !important;
          box-shadow: none !important;
          opacity: 0.7 !important;
          animation: none !important;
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
        .ag-steps-mini-badge { font-size: 10px !important; font-weight: 600 !important; padding: 1px 5px !important; border-radius: 999px !important; background: rgba(99, 102, 241, 0.22) !important; color: #c7d2fe !important; font-variant-numeric: tabular-nums !important; flex-shrink: 0 !important; }
        @keyframes ag-steps-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .ag-steps-card { display: none !important; flex-direction: column !important; gap: 6px !important; padding: 8px 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; background: rgba(15, 23, 42, 0.62) !important; flex-shrink: 0 !important; box-sizing: border-box !important; }
        .ag-steps-card.visible { display: flex !important; }
        .ag-steps-hdr { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 6px !important; cursor: pointer !important; user-select: none !important; }
        .ag-steps-hdr-left { display: inline-flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; font-weight: 700 !important; color: #cbd5e1 !important; }
        .ag-steps-badge { font-size: 10.5px !important; font-weight: 600 !important; padding: 1px 6px !important; border-radius: 999px !important; background: rgba(99, 102, 241, 0.24) !important; color: #c7d2fe !important; font-variant-numeric: tabular-nums !important; }
        .ag-steps-toggle { font-size: 11px !important; color: #94a3b8 !important; }
        .ag-steps-list { display: flex !important; flex-direction: column !important; gap: 4px !important; max-height: 175px !important; overflow-y: auto !important; }
        .ag-steps-row { display: flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; line-height: 1.35 !important; color: #e2e8f0 !important; }
        .ag-steps-row.done { color: #64748b !important; }
        .ag-steps-row.done .ag-steps-txt { text-decoration: line-through !important; }
        .ag-steps-row.in_progress { color: #f8fafc !important; font-weight: 600 !important; }
        .ag-steps-row.failed { color: #fca5a5 !important; }
        .ag-steps-row.skipped { color: #64748b !important; }
        .ag-steps-ico { width: 14px !important; height: 14px !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; flex-shrink: 0 !important; font-size: 11px !important; }
        .ag-steps-ico.done { color: #4ade80 !important; }
        .ag-steps-ico.pending { color: #64748b !important; }
        .ag-steps-ico.failed { color: #f87171 !important; }
        .ag-steps-ico.skipped { color: #64748b !important; }
        .ag-steps-spinner { width: 11px !important; height: 11px !important; border-radius: 50% !important; border: 2px solid rgba(96, 165, 250, 0.28) !important; border-top-color: #60a5fa !important; animation: ag-steps-spin 0.9s linear infinite !important; box-sizing: border-box !important; flex-shrink: 0 !important; }
        .ag-steps-num { font-size: 10.5px !important; color: #64748b !important; font-variant-numeric: tabular-nums !important; flex-shrink: 0 !important; }
        .ag-steps-txt { flex: 1 1 auto !important; min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        .ag-steps-tag { font-size: 10px !important; padding: 1px 5px !important; border-radius: 4px !important; flex-shrink: 0 !important; }
        .ag-steps-tag.in_progress { background: rgba(59, 130, 246, 0.22) !important; color: #93c5fd !important; }
        .ag-steps-tag.pending { background: rgba(148, 163, 184, 0.14) !important; color: #94a3b8 !important; }
        .ag-steps-tag.failed { background: rgba(239, 68, 68, 0.2) !important; color: #fca5a5 !important; }
        .ag-steps-tag.skipped { background: rgba(148, 163, 184, 0.12) !important; color: #64748b !important; }
        .ag-steps-more { align-self: flex-start !important; background: transparent !important; border: none !important; color: #818cf8 !important; font-size: 11px !important; font-weight: 600 !important; padding: 2px 0 !important; cursor: pointer !important; }
        .ag-steps-focus { font-size: 11.5px !important; color: #cbd5e1 !important; display: flex !important; align-items: center !important; gap: 6px !important; }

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
    let tabThreadsBtn = null;
    let tabThreadsCount = null;
    let tabContextBtn = null;
    let tabUsageBtn = null;
    let usageData = null;
    let usageLoading = false;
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

      tabUsageBtn = document.createElement('button');
      tabUsageBtn.type = 'button';
      tabUsageBtn.className = 'ag-proj-tab-btn';
      tabUsageBtn.textContent = '사용량';
      tabUsageBtn.addEventListener('click', () => {
        activeTab = 'usage';
        dropdownOpen = false;
        void loadUsageData();
        renderPane();
      });

      tabsBar.append(tabThreadsBtn, tabContextBtn, tabUsageBtn, tabNewThreadBtn, spacer, refreshBtn, collapseBtn);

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
        if (dropdownOpen) void refreshThreads();
        renderDropdown();
        syncThreadView();
      });

      dropdownEl = document.createElement('div');
      dropdownEl.className = 'ag-proj-dropdown';
      dropdownEl.style.display = 'none';
      threadBarEl.append(threadSelectBtn, dropdownEl);

      stepsCardEl = document.createElement('div');
      stepsCardEl.className = 'ag-steps-card';

      bodyEl = document.createElement('div');
      bodyEl.className = 'ag-proj-pane-body';

      paneEl.append(resizeHandle, tabsBar, threadBarEl, stepsCardEl, bodyEl);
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
    }

    function applyMainPadding() {
      const show = Boolean(isActiveLocalProject() && !paneCollapsed && !isRemoteTabActive());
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
        const thRunning = isThreadRunning(th);
        dot.className = 'ag-proj-dot' + (thRunning ? ' running' : '');
        const lbl = document.createElement('span');
        lbl.className = 'ag-proj-thread-title';
        lbl.textContent = th.title || '스레드';
        if (Array.isArray(th.steps) && th.steps.length > 0) {
          const doneCnt = th.steps.filter(s => s.status === 'done' || s.status === 'completed').length;
          const b = document.createElement('span');
          b.className = 'ag-steps-mini-badge';
          b.textContent = `${doneCnt}/${th.steps.length}`;
          item.append(dot, lbl, b);
        } else {
          item.append(dot, lbl);
        }
        const st = document.createElement('span');
        st.className = 'ag-proj-dropdown-status';
        st.textContent = thRunning ? '작업 중' : '대기';
        item.appendChild(st);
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

    let pendingPreserveMainFocus = false;

    function syncThreadView() {
      const shouldShowView = Boolean(
        isActiveLocalProject() &&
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
      const preserveMainFocus = pendingPreserveMainFocus;
      pendingPreserveMainFocus = false;
      ipc.invoke('ag-ko-proj-thread-view-sync', {
        visible: true,
        conversationId: selectedThreadId,
        bounds: { x: r.left, y: r.top, width: r.width, height: r.height },
        preserveMainFocus,
      }).catch(() => {});
    }

    let stepsCardEl = null;
    let stepsCollapsed = false;
    let stepsShowAll = false;

    function renderStepsCard(cur) {
      if (!stepsCardEl) return;
      while (stepsCardEl.firstChild) stepsCardEl.removeChild(stepsCardEl.firstChild);
      const steps = Array.isArray(cur?.steps) ? cur.steps : [];
      const focus = String(cur?.focus || '').trim();
      if (activeTab !== 'threads' || !cur || (!steps.length && !focus)) {
        stepsCardEl.classList.remove('visible');
        return;
      }
      stepsCardEl.classList.add('visible');

      if (!steps.length && focus) {
        const fRow = document.createElement('div');
        fRow.className = 'ag-steps-focus';
        const sp = document.createElement('span');
        sp.className = 'ag-steps-spinner';
        const ft = document.createElement('span');
        ft.className = 'ag-steps-txt';
        ft.textContent = `현재 작업: ${focus}`;
        ft.title = focus;
        fRow.append(sp, ft);
        stepsCardEl.appendChild(fRow);
        return;
      }

      const doneCnt = steps.filter(s => s.status === 'done' || s.status === 'completed').length;
      const hdr = document.createElement('div');
      hdr.className = 'ag-steps-hdr';
      const left = document.createElement('span');
      left.className = 'ag-steps-hdr-left';
      const ttl = document.createElement('span');
      ttl.textContent = '작업 목록';
      const badge = document.createElement('span');
      badge.className = 'ag-steps-badge';
      badge.textContent = `${doneCnt}/${steps.length}`;
      left.append(ttl, badge);
      const tog = document.createElement('span');
      tog.className = 'ag-steps-toggle';
      tog.textContent = stepsCollapsed ? '▸ 펼치기' : '▾ 접기';
      hdr.append(left, tog);
      hdr.addEventListener('click', () => {
        stepsCollapsed = !stepsCollapsed;
        renderStepsCard(cur);
        syncThreadView();
      });
      stepsCardEl.appendChild(hdr);

      if (stepsCollapsed) return;

      const list = document.createElement('div');
      list.className = 'ag-steps-list';
      const limit = stepsShowAll ? steps.length : Math.min(5, steps.length);
      for (let i = 0; i < limit; i++) {
        const s = steps[i];
        const st = (s.status === 'completed') ? 'done' : (s.status || 'pending');
        const row = document.createElement('div');
        row.className = 'ag-steps-row ' + st;
        const ico = document.createElement('span');
        ico.className = 'ag-steps-ico ' + st;
        if (st === 'done') ico.textContent = '✓';
        else if (st === 'in_progress') {
          const sp = document.createElement('span');
          sp.className = 'ag-steps-spinner';
          ico.appendChild(sp);
        } else if (st === 'failed') ico.textContent = '✕';
        else if (st === 'skipped') ico.textContent = '−';
        else ico.textContent = '○';

        const num = document.createElement('span');
        num.className = 'ag-steps-num';
        num.textContent = `${i + 1}.`;

        const txt = document.createElement('span');
        txt.className = 'ag-steps-txt';
        txt.textContent = s.title;
        txt.title = s.title;

        row.append(ico, num, txt);
        if (st === 'in_progress' || st === 'pending' || st === 'failed' || st === 'skipped') {
          const tag = document.createElement('span');
          tag.className = 'ag-steps-tag ' + st;
          tag.textContent = st === 'in_progress' ? '진행 중' : (st === 'pending' ? '예정' : (st === 'failed' ? '실패' : '건너뜀'));
          row.appendChild(tag);
        }
        list.appendChild(row);
      }
      stepsCardEl.appendChild(list);

      if (steps.length > 5) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'ag-steps-more';
        more.textContent = stepsShowAll ? '접기' : `${steps.length - 5}개 더 보기`;
        more.addEventListener('click', ev => {
          ev.stopPropagation();
          stepsShowAll = !stepsShowAll;
          renderStepsCard(cur);
          syncThreadView();
        });
        stepsCardEl.appendChild(more);
      }
    }

    function buildLiveTickerModel(threads) {
      if (!Array.isArray(threads) || !threads.length) return null;
      const running = threads.filter(t => isThreadRunning(t));
      if (!running.length) return null;
      const items = running.slice(0, 4).map(t => {
        const inProgStep = Array.isArray(t.steps)
          ? [...t.steps].reverse().find(s => s && (s.status === 'in_progress' || s.status === 'running'))
          : null;
        const actionText = String(t.activeAction || t.focus || inProgStep?.label || inProgStep?.step || '작업 진행 중').trim();
        return {
          threadId: t.id,
          threadTitle: String(t.title || t.role || '스레드').trim(),
          actionText: actionText || '작업 진행 중',
        };
      });
      return {
        items,
        extraCount: Math.max(0, running.length - items.length),
      };
    }

    function findMainComposerBox() {
      const boxes = document.querySelectorAll('[data-testid="agent-input-box"]');
      for (const el of boxes) {
        if (!el.closest('#ag-ko-project-pane, .ag-proj-modal-bg')) return el;
      }
      const editors = document.querySelectorAll('[data-lexical-editor="true"][contenteditable="true"], textarea');
      for (const ed of editors) {
        if (ed.closest('#ag-ko-project-pane, .ag-proj-modal-bg, #ag-ko-ct-group')) continue;
        const wrap = ed.closest('form, [class*="input"], [class*="composer"]') || ed.parentElement;
        if (wrap && wrap.parentElement) return wrap;
      }
      return null;
    }

    function isVisibleElement(el) {
      if (!el || !el.isConnected) return false;
      try {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch {
        return true;
      }
    }

    function findMainComposerEditor() {
      const box = findMainComposerBox();
      if (box) {
        const ed = box.querySelector('[data-lexical-editor="true"][contenteditable="true"], [contenteditable="true"], textarea');
        if (ed && isVisibleElement(ed)) return ed;
      }
      const fallback = document.querySelectorAll('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], [data-testid="agent-input-box"] textarea');
      for (const ed of fallback) {
        if (ed.closest('#ag-ko-project-pane, .ag-proj-modal-bg, .ag-proj-modal-backdrop, #ag-ko-ct-group')) continue;
        if (isVisibleElement(ed)) return ed;
      }
      return null;
    }

    function hasOpenModalOrDialog() {
      if (modalOpen) return true;
      const dialogs = document.querySelectorAll('.ag-proj-modal-backdrop, .ag-proj-modal-bg, [role="dialog"][aria-modal="true"]');
      for (const d of dialogs) {
        if (isVisibleElement(d)) return true;
      }
      return false;
    }

    function canAutoFocusMainComposer() {
      if (!activeProjectId || !projectsMap[activeProjectId] || isRemoteTabActive()) return false;
      if (document.visibilityState === 'hidden') return false;
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
      if (hasOpenModalOrDialog()) return false;

      const ae = document.activeElement;
      if (ae && ae !== document.body && ae !== document.documentElement) {
        const mainBox = findMainComposerBox();
        if (mainBox && mainBox.contains(ae)) return true;
        const tag = String(ae.tagName || '').toUpperCase();
        const isOtherEditable = Boolean(
          ae.isContentEditable ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT'
        );
        if (isOtherEditable) return false;
      }
      return true;
    }

    function focusMainComposer() {
      if (!canAutoFocusMainComposer()) return false;
      const editor = findMainComposerEditor();
      if (!editor) return false;
      if (document.activeElement === editor) return true;
      try { editor.focus({ preventScroll: true }); } catch { try { editor.focus(); } catch {} }
      // contenteditable(Lexical) 입력창이 비어 있거나 선택 영역이 밖에 있으면 커서를 입력창 끝으로 활성화한다.
      if (editor.isContentEditable && typeof window.getSelection === 'function') {
        try {
          const sel = window.getSelection();
          if (sel && (sel.rangeCount === 0 || !editor.contains(sel.anchorNode))) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch {}
      }
      return document.activeElement === editor;
    }

    let mainFocusTimers = [];
    function clearMainComposerFocusTimers() {
      for (const t of mainFocusTimers) {
        try { clearTimeout(t); } catch {}
      }
      mainFocusTimers = [];
    }

    function scheduleMainComposerFocus() {
      clearMainComposerFocusTimers();
      const targetProjId = activeProjectId;
      if (!targetProjId) return;
      const delays = [0, 90, 260];
      for (const ms of delays) {
        const timer = setTimeout(() => {
          if (activeProjectId !== targetProjId) return;
          if (focusMainComposer()) {
            clearMainComposerFocusTimers();
          }
        }, ms);
        mainFocusTimers.push(timer);
      }
    }

    try {
      ipc.on('ag-ko-proj-focus-center-composer', () => {
        if (!activeProjectId) return;
        focusMainComposer();
      });
    } catch {}

    // ==== 보안 로그인 요청 카드 + 암호화 입력 모달 (Zero-Knowledge, Trusted Types 준수) ====
    let secureLoginBannerEl = null;
    let secureLoginModalEl = null;
    let activeSecureLoginReq = null;
    let activeModalWipeFn = null;

    function localizeSecureLoginError(code, isEn, fallbackMsg) {
      const map = {
        REQUEST_EXPIRED: isEn ? 'Login request expired or no longer active.' : '보안 로그인 요청이 만료되었거나 종료되었습니다.',
        EMPTY_PASSWORD: isEn ? 'Please enter a password.' : '비밀번호를 입력해 주세요.',
        ENCRYPTION_UNAVAILABLE: isEn ? 'OS encryption (Windows DPAPI) is unavailable.' : 'OS 암호화(Windows DPAPI)를 사용할 수 없습니다.',
        VAULT_READ_ERROR: isEn ? 'Failed to read encrypted login store.' : '보안 로그인 저장소를 읽지 못했습니다.',
        EMERGENCY_STOPPED: isEn ? 'Paused by Esc emergency stop.' : 'Esc 긴급 중지 상태입니다.',
        WORKER_UNAVAILABLE: isEn ? 'Computer Use worker is not running.' : '컴퓨터 사용 워커가 실행 중이 아닙니다.',
        INVALID_COORDS: isEn ? 'Invalid login input coordinates.' : '로그인 입력 좌표가 올바르지 않습니다.',
        MISSING_PASSWORD_COORDS: isEn ? 'Password field coordinates are missing.' : '비밀번호 입력란 좌표가 누락되었습니다.',
        SUBMIT_FAILED: isEn ? 'Failed to submit secure login.' : '보안 로그인 요청 처리에 실패했습니다.',
      };
      if (code && map[code]) return map[code];
      return fallbackMsg || (isEn ? 'Failed to fill secure login.' : '보안 로그인 입력에 실패했습니다.');
    }

    function closeSecureLoginModal() {
      if (typeof activeModalWipeFn === 'function') {
        try { activeModalWipeFn(); } catch {}
        activeModalWipeFn = null;
      }
      if (secureLoginModalEl) {
        secureLoginModalEl.remove();
        secureLoginModalEl = null;
      }
      try { window.dispatchEvent(new CustomEvent('ag-ko-modal-visibility')); } catch {}
    }

    function hideSecureLoginBanner() {
      if (secureLoginBannerEl) {
        secureLoginBannerEl.remove();
        secureLoginBannerEl = null;
      }
    }

    function openSecureLoginModal(req) {
      if (!req || !document.body) return;
      closeSecureLoginModal();
      const isEn = detectAppLang() === 'en';

      const backdrop = document.createElement('div');
      backdrop.setAttribute('data-ag-ko-modal-open', '1');
      backdrop.setAttribute('data-ag-ko-skip', '1');
      backdrop.style.cssText = 'position:fixed;inset:0;z-index:100010;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,0.68);backdrop-filter:blur(4px);padding:16px;box-sizing:border-box;';

      const dialog = document.createElement('div');
      dialog.style.cssText = 'width:100%;max-width:410px;border-radius:14px;border:1px solid rgba(129,140,248,0.42);background:#0f172a;color:#e2e8f0;box-shadow:0 20px 50px rgba(0,0,0,0.55);padding:18px 20px;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;';

      const hdr = document.createElement('div');
      hdr.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
      const hTitle = document.createElement('div');
      hTitle.style.cssText = 'font-size:15px;font-weight:700;color:#f8fafc;';
      hTitle.textContent = isEn
        ? `🔒 ${req.label || 'Login'} — Secure Login`
        : `🔒 ${req.label || '로그인'} 보안 로그인`;
      hdr.appendChild(hTitle);
      if (req.domain) {
        const hSub = document.createElement('div');
        hSub.style.cssText = 'font-size:11.5px;color:#94a3b8;';
        hSub.textContent = req.domain;
        hdr.appendChild(hSub);
      }

      const notice = document.createElement('div');
      notice.style.cssText = 'font-size:11.5px;line-height:1.45;color:#93c5fd;background:rgba(59,130,246,0.12);border:1px solid rgba(59,130,246,0.28);border-radius:8px;padding:8px 10px;';
      notice.textContent = isEn
        ? 'Your ID and password are never written to chat history or clipboard. Typed directly and encrypted with Windows DPAPI.'
        : '입력한 아이디·비밀번호는 채팅 기록이나 클립보드에 남지 않으며, 직접 입력되고 Windows DPAPI로 암호화됩니다.';

      const userWrap = document.createElement('div');
      userWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
      const userLbl = document.createElement('label');
      userLbl.style.cssText = 'font-size:12px;font-weight:600;color:#cbd5e1;';
      userLbl.textContent = isEn ? 'Username / Email' : '아이디 / 이메일';
      const userInput = document.createElement('input');
      userInput.type = 'text';
      userInput.autocomplete = 'off';
      userInput.spellcheck = false;
      userInput.placeholder = isEn ? 'Enter username or email' : '아이디 또는 이메일 입력';
      userInput.style.cssText = 'height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.32);background:rgba(15,23,42,0.85);color:#f8fafc;font-size:13px;outline:none;box-sizing:border-box;';
      userWrap.append(userLbl, userInput);

      const passWrap = document.createElement('div');
      passWrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
      const passLbl = document.createElement('label');
      passLbl.style.cssText = 'font-size:12px;font-weight:600;color:#cbd5e1;';
      passLbl.textContent = isEn ? 'Password' : '비밀번호';
      const passRow = document.createElement('div');
      passRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const passInput = document.createElement('input');
      passInput.type = 'password';
      passInput.autocomplete = 'off';
      passInput.spellcheck = false;
      passInput.placeholder = isEn ? 'Enter password' : '비밀번호 입력';
      passInput.style.cssText = 'flex:1;height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.32);background:rgba(15,23,42,0.85);color:#f8fafc;font-size:13px;outline:none;box-sizing:border-box;';
      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.textContent = isEn ? 'Show' : '보기';
      eyeBtn.style.cssText = 'height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.8);color:#cbd5e1;font-size:11.5px;font-weight:600;cursor:pointer;';
      eyeBtn.addEventListener('click', () => {
        const show = passInput.type === 'password';
        passInput.type = show ? 'text' : 'password';
        eyeBtn.textContent = show ? (isEn ? 'Hide' : '숨기기') : (isEn ? 'Show' : '보기');
      });
      passRow.append(passInput, eyeBtn);
      passWrap.append(passLbl, passRow);

      const saveRow = document.createElement('label');
      saveRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1;cursor:pointer;user-select:none;';
      const saveChk = document.createElement('input');
      saveChk.type = 'checkbox';
      saveChk.checked = true;
      const saveTxt = document.createElement('span');
      saveTxt.textContent = isEn
        ? 'Reuse automatically for future logins (Windows DPAPI encrypted)'
        : '이후 같은 로그인에 자동 재사용 (Windows DPAPI 암호화 저장)';
      saveRow.append(saveChk, saveTxt);

      const errEl = document.createElement('div');
      errEl.style.cssText = 'display:none;font-size:11.5px;color:#fca5a5;';

      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:2px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = isEn ? 'Cancel' : '취소';
      cancelBtn.style.cssText = 'height:34px;padding:0 14px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:12.5px;font-weight:600;cursor:pointer;';
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.textContent = isEn ? 'Fill & Login' : '로그인 입력';
      submitBtn.style.cssText = 'height:34px;padding:0 16px;border-radius:8px;border:1px solid rgba(99,102,241,0.7);background:#4f46e5;color:#ffffff;font-size:12.5px;font-weight:600;cursor:pointer;';

      const wipeInputs = () => {
        userInput.value = '';
        passInput.value = '';
      };
      activeModalWipeFn = wipeInputs;
      let submitting = false;

      cancelBtn.addEventListener('click', () => {
        if (submitting) return;
        wipeInputs();
        closeSecureLoginModal();
        if (req.requestId) {
          ipc.invoke('ag-ko-secure-login-cancel', { requestId: req.requestId }).catch(() => {});
        }
        activeSecureLoginReq = null;
        hideSecureLoginBanner();
      });

      const doSubmit = async () => {
        if (submitting) return;
        const u = userInput.value;
        const p = passInput.value;
        if (!p) {
          errEl.textContent = localizeSecureLoginError('EMPTY_PASSWORD', isEn);
          errEl.style.display = 'block';
          return;
        }
        submitting = true;
        errEl.style.display = 'none';
        submitBtn.disabled = true;
        cancelBtn.disabled = true;
        submitBtn.textContent = isEn ? 'Filling...' : '입력 중...';
        try {
          const invokePromise = ipc.invoke('ag-ko-secure-login-submit', {
            requestId: req.requestId,
            label: req.label,
            domain: req.domain,
            username: u,
            password: p,
            saveForReuse: saveChk.checked,
          });
          // IPC 전달 직후 DOM 입력란에서 평문을 즉시 소거한다.
          wipeInputs();
          const res = await invokePromise;
          if (res && res.ok) {
            closeSecureLoginModal();
            activeSecureLoginReq = null;
            hideSecureLoginBanner();
          } else {
            errEl.textContent = localizeSecureLoginError(res?.error, isEn, res?.message);
            errEl.style.display = 'block';
            submitBtn.disabled = false;
            cancelBtn.disabled = false;
            submitBtn.textContent = isEn ? 'Fill & Login' : '로그인 입력';
          }
        } catch {
          wipeInputs();
          errEl.textContent = localizeSecureLoginError('SUBMIT_FAILED', isEn);
          errEl.style.display = 'block';
          submitBtn.disabled = false;
          cancelBtn.disabled = false;
          submitBtn.textContent = isEn ? 'Fill & Login' : '로그인 입력';
        } finally {
          submitting = false;
        }
      };

      submitBtn.addEventListener('click', () => { void doSubmit(); });
      passInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); void doSubmit(); }
      });

      btnRow.append(cancelBtn, submitBtn);
      dialog.append(hdr, notice, userWrap, passWrap, saveRow, errEl, btnRow);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
      secureLoginModalEl = backdrop;
      try { window.dispatchEvent(new CustomEvent('ag-ko-modal-visibility')); } catch {}
      setTimeout(() => { try { userInput.focus(); } catch {} }, 30);
    }

    function showSecureLoginBanner(req) {
      if (!req || !document.body) return;
      activeSecureLoginReq = req;
      hideSecureLoginBanner();
      const isEn = detectAppLang() === 'en';

      const wrap = document.createElement('div');
      wrap.setAttribute('data-ag-ko-skip', '1');
      wrap.setAttribute('data-ag-secure-login-card', '1');
      wrap.style.cssText = 'position:fixed;bottom:92px;left:50%;transform:translateX(-50%);z-index:99990;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;border:1px solid rgba(129,140,248,0.55);background:rgba(15,23,42,0.96);color:#f8fafc;box-shadow:0 10px 28px rgba(0,0,0,0.45);backdrop-filter:blur(8px);max-width:520px;box-sizing:border-box;';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid rgba(99,102,241,0.65);background:#4f46e5;color:#ffffff;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap;';
      openBtn.textContent = isEn
        ? `🔒 [${req.label || 'Login'}] Secure Login Input`
        : `🔒 [${req.label || '로그인'}] 보안 로그인 입력`;
      openBtn.addEventListener('click', () => openSecureLoginModal(req));

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.textContent = isEn ? 'Cancel' : '취소';
      dismissBtn.style.cssText = 'padding:6px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:12px;font-weight:600;cursor:pointer;';
      dismissBtn.addEventListener('click', () => {
        if (req.requestId) {
          ipc.invoke('ag-ko-secure-login-cancel', { requestId: req.requestId }).catch(() => {});
        }
        activeSecureLoginReq = null;
        hideSecureLoginBanner();
      });

      wrap.append(openBtn, dismissBtn);
      document.body.appendChild(wrap);
      secureLoginBannerEl = wrap;
    }

    try {
      ipc.on('ag-ko-secure-login-request', (_ev, req) => {
        if (req && req.requestId) showSecureLoginBanner(req);
      });
      ipc.on('ag-ko-secure-login-resolved', (_ev, data) => {
        if (!data || !activeSecureLoginReq || data.requestId === activeSecureLoginReq.requestId) {
          activeSecureLoginReq = null;
          closeSecureLoginModal();
          hideSecureLoginBanner();
        }
      });
      ipc.invoke('ag-ko-secure-login-list').then((res) => {
        if (res && Array.isArray(res.pending) && res.pending.length > 0) {
          showSecureLoginBanner(res.pending[0]);
        }
      }).catch(() => {});
    } catch {}

    let liveTickerEl = null;
    let lastLiveTickerSig = '';
    function renderLiveTicker() {
      const remoteOn = isRemoteTabActive();
      const isProject = isActiveLocalProject();
      const model = (isProject && !remoteOn) ? buildLiveTickerModel(threadsList) : null;
      if (!model) {
        if (liveTickerEl) liveTickerEl.style.display = 'none';
        lastLiveTickerSig = '';
        return;
      }
      const composerBox = findMainComposerBox();
      if (!composerBox || !composerBox.parentElement) {
        if (liveTickerEl) liveTickerEl.style.display = 'none';
        return;
      }
      if (!liveTickerEl) {
        liveTickerEl = document.createElement('div');
        liveTickerEl.id = 'ag-proj-live-ticker';
        liveTickerEl.setAttribute('data-ag-ko-skip', '1');
        liveTickerEl.style.cssText = 'display:flex;flex-direction:column;gap:3px;width:100%;box-sizing:border-box;margin:0 0 8px 0;padding:7px 9px;border:1px solid rgba(255,255,255,0.1);border-radius:12px;background:rgba(15, 18, 28, 0.94);color:#e2e8f0;font-size:12px;';
      }
      // 이미 입력창 바로 위에 도킹돼 있으면 재삽입을 생략해 입력창 포커스·스크롤 방해를 방지
      if (liveTickerEl.parentElement !== composerBox.parentElement || liveTickerEl.nextElementSibling !== composerBox) {
        composerBox.parentElement.insertBefore(liveTickerEl, composerBox);
      }
      liveTickerEl.style.display = 'flex';

      const sig = JSON.stringify(model);
      if (sig === lastLiveTickerSig) return;
      lastLiveTickerSig = sig;

      while (liveTickerEl.firstChild) liveTickerEl.removeChild(liveTickerEl.firstChild);
      for (const item of model.items) {
        const row = document.createElement('button');
        row.type = 'button';
        row.style.cssText = 'display:flex;align-items:center;gap:7px;width:100%;padding:4px 6px;border:none;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left;white-space:nowrap;overflow:hidden;min-width:0;transition:background-color 120ms ease;';
        row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,0.06)'; });
        row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
        row.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!item.threadId) return;
          paneCollapsed = false;
          activeTab = 'threads';
          selectedThreadId = item.threadId;
          try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
          renderPane();
          syncThreadView();
        });
        const dot = document.createElement('span');
        dot.className = 'ag-proj-dot running';
        dot.style.cssText = 'width:7px;height:7px;border-radius:50%;background:#60a5fa;box-shadow:0 0 8px #60a5fa;flex:0 0 auto;';
        const titleSp = document.createElement('span');
        titleSp.style.cssText = 'font-weight:600;color:#e0e7ff;max-width:160px;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;';
        titleSp.textContent = item.threadTitle;
        const sep = document.createElement('span');
        sep.style.cssText = 'color:#64748b;flex:0 0 auto;';
        sep.textContent = '·';
        const actSp = document.createElement('span');
        actSp.style.cssText = 'color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0;';
        actSp.textContent = item.actionText;
        const chev = document.createElement('span');
        chev.style.cssText = 'color:#94a3b8;font-size:13px;flex:0 0 auto;';
        chev.textContent = '›';
        row.append(dot, titleSp, sep, actSp, chev);
        liveTickerEl.appendChild(row);
      }
      if (model.extraCount > 0) {
        const moreEl = document.createElement('div');
        moreEl.style.cssText = 'padding:2px 6px 1px 20px;font-size:11px;color:#93c5fd;font-weight:600;';
        moreEl.textContent = `+ ${model.extraCount}개 더 실행 중`;
        liveTickerEl.appendChild(moreEl);
      }
    }

    function renderPane() {
      ensurePaneDom();
      const remoteOn = isRemoteTabActive();
      const isProject = isActiveLocalProject();

      if (!isProject || remoteOn) {
        paneEl.classList.remove('open');
        expandBtnEl.classList.remove('visible');
        applyMainPadding();
        syncThreadView();
        renderLiveTicker();
        return;
      }

      if (paneCollapsed) {
        paneEl.classList.remove('open');
        expandBtnEl.classList.add('visible');
        applyMainPadding();
        syncThreadView();
        renderLiveTicker();
        return;
      }

      paneEl.classList.add('open');
      expandBtnEl.classList.remove('visible');
      applyMainPadding();
      renderLiveTicker();

      tabThreadsBtn.classList.toggle('active', activeTab === 'threads');
      tabContextBtn.classList.toggle('active', activeTab === 'context');
      if (tabUsageBtn) tabUsageBtn.classList.toggle('active', activeTab === 'usage');
      tabThreadsCount.textContent = String(threadsList.length);

      while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

      if (activeTab === 'threads') {
        threadBarEl.style.setProperty('display', 'flex', 'important');
        const cur = threadsList.find(t => t.id === selectedThreadId) || threadsList[0] || null;
        if (cur && cur.id !== selectedThreadId) selectedThreadId = cur.id;
        if (cur) {
          threadSelectDot.style.display = 'inline-block';
          threadSelectDot.className = 'ag-proj-dot' + (isThreadRunning(cur) ? ' running' : '');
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
        renderStepsCard(cur);
        renderDropdown();
      } else if (activeTab === 'context') {
        renderStepsCard(null);
        threadBarEl.style.setProperty('display', 'none', 'important');
        const proj = projectsMap[activeProjectId];
        const wrap = document.createElement('div');
        wrap.className = 'ag-proj-context-wrap';

        const lbl1 = document.createElement('div');
        lbl1.className = 'ag-proj-label';
        lbl1.textContent = '컨트롤 타워 이름';
        const titleIn = document.createElement('input');
        titleIn.className = 'ag-proj-input';
        titleIn.value = proj.title || '';

        const lblWs = document.createElement('div');
        lblWs.className = 'ag-proj-label';
        lblWs.textContent = '작업 폴더 (선택)';
        let selectedWs = String(proj.workspacePath || '').trim();
        const wsRow = document.createElement('div');
        wsRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
        const wsDisp = document.createElement('div');
        wsDisp.className = 'ag-proj-input';
        wsDisp.style.cssText = 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:none;';
        const wsClearBtn = document.createElement('button');
        wsClearBtn.type = 'button';
        wsClearBtn.className = 'ag-proj-secondary-btn';
        wsClearBtn.style.cssText = 'padding:7px 9px;flex-shrink:0;';
        wsClearBtn.textContent = '✕';
        const syncWsDisp = () => {
          wsDisp.textContent = selectedWs || '폴더 없음 (선택 안 함)';
          wsDisp.title = selectedWs || '';
          wsDisp.style.color = selectedWs ? '#e2e8f0' : '#64748b';
          wsClearBtn.style.display = selectedWs ? 'inline-flex' : 'none';
        };
        syncWsDisp();
        const wsPickBtn = document.createElement('button');
        wsPickBtn.type = 'button';
        wsPickBtn.className = 'ag-proj-secondary-btn';
        wsPickBtn.style.cssText = 'white-space:nowrap;flex-shrink:0;';
        wsPickBtn.textContent = '폴더 선택';
        wsPickBtn.addEventListener('click', async () => {
          const picked = await ipc.invoke('ag-ko-proj-pick-folder').catch(() => null);
          if (picked?.ok && picked.path) {
            selectedWs = picked.path;
            rememberRecentFolder(picked.path);
            syncWsDisp();
          }
        });
        wsClearBtn.addEventListener('click', () => { selectedWs = ''; syncWsDisp(); });
        wsRow.append(wsDisp, wsPickBtn, wsClearBtn);

        const lbl2 = document.createElement('div');
        lbl2.className = 'ag-proj-label';
        lbl2.textContent = '공유 컨텍스트 / 작업 지침 (컨트롤 타워 · 모든 스레드 공통 적용)';
        const ctxArea = document.createElement('textarea');
        ctxArea.className = 'ag-proj-textarea';
        ctxArea.style.minHeight = '160px';
        ctxArea.placeholder = '프로젝트 목표, 코드 규칙, 주의사항, 지침 등을 적어두세요...';
        ctxArea.value = proj.context || '';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
        const saveMsg = document.createElement('span');
        saveMsg.style.cssText = 'font-size:11.5px;color:#4ade80;';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'ag-proj-primary-btn';
        saveBtn.textContent = '저장 및 즉시 반영';
        saveBtn.addEventListener('click', async () => {
          const nextCtx = ctxArea.value.trim();
          const nextWs = selectedWs.trim();
          if (nextWs) rememberRecentFolder(nextWs);
          const res = await ipc.invoke('ag-ko-proj-update', {
            id: activeProjectId,
            title: titleIn.value.trim(),
            workspacePath: nextWs,
            context: nextCtx,
          });
          if (res?.ok && res.project) {
            projectsMap[activeProjectId] = res.project;
            saveMsg.textContent = '저장 및 즉시 반영됨';
            styleSidebar();
            const updateBody = [nextWs ? `[작업 폴더]\n${nextWs}` : '', nextCtx].filter(Boolean).join('\n\n');
            if (updateBody) {
              setTimeout(() => sendInstructionsUpdateToActiveChat(updateBody), 60);
            }
            setTimeout(() => { saveMsg.textContent = ''; }, 2500);
          }
        });
        row.append(saveMsg, saveBtn);
        wrap.append(lbl1, titleIn, lblWs, wsRow, lbl2, ctxArea, row);
        bodyEl.appendChild(wrap);
      } else if (activeTab === 'usage') {
        renderStepsCard(null);
        threadBarEl.style.setProperty('display', 'none', 'important');
        renderUsageTab(bodyEl);
      } else if (activeTab === 'new-thread') {
        renderStepsCard(null);
        threadBarEl.style.setProperty('display', 'none', 'important');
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

    const usageCache = new Map(); // pid -> usageData
    let usageError = '';

    async function loadUsageData() {
      const pid = activeProjectId;
      if (!pid) { usageData = null; usageError = ''; return; }
      const cached = usageCache.get(pid) || null;
      if (cached) usageData = cached;
      usageError = '';
      usageLoading = true;
      if (activeTab === 'usage') renderPane();
      try {
        const res = await ipc.invoke('ag-ko-proj-usage', { conversationId: pid, windowDays: 7 });
        if (pid === activeProjectId) {
          if (res && res.isControlTower) {
            usageData = res;
            usageCache.set(pid, res);
          } else {
            usageData = null;
            usageCache.delete(pid);
          }
        }
      } catch {
        if (pid === activeProjectId && !usageData) {
          usageError = '최근 7일 토큰 사용량을 불러오지 못했어요.';
        }
      } finally {
        usageLoading = false;
        if (activeTab === 'usage') renderPane();
      }
    }

    function renderUsageTab(container) {
      const wrap = document.createElement('div');
      wrap.className = 'ag-proj-context-wrap';
      const top = document.createElement('div');
      top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
      const h = document.createElement('div');
      h.style.cssText = 'font-size:13px;font-weight:700;color:#e0e7ff;';
      h.textContent = `컨트롤 타워 사용량 (스레드 포함 · 최근 ${usageData?.windowDays || 7}일)`;
      const rb = document.createElement('button');
      rb.type = 'button';
      rb.className = 'ag-proj-secondary-btn';
      rb.textContent = '새로고침';
      rb.addEventListener('click', () => { void loadUsageData(); });
      top.append(h, rb);
      wrap.appendChild(top);

      if (usageLoading && !usageData) {
        const ld = document.createElement('div');
        ld.className = 'ag-proj-empty';
        ld.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:8px;';
        const sp = document.createElement('span');
        sp.style.cssText = 'display:inline-block;width:13px;height:13px;border:2px solid rgba(129,140,248,.28);border-top-color:#818cf8;border-radius:50%;animation:ag-ko-usage-spin .75s linear infinite;';
        const tx = document.createElement('span');
        tx.textContent = '최근 7일 토큰 사용량 불러오는 중…';
        ld.append(sp, tx);
        wrap.appendChild(ld);
        container.appendChild(wrap);
        return;
      }
      if (usageError && !usageData) {
        const er = document.createElement('div');
        er.className = 'ag-proj-empty';
        er.style.color = '#fca5a5';
        er.textContent = usageError;
        wrap.appendChild(er);
        container.appendChild(wrap);
        return;
      }
      if (!usageData) {
        const emp = document.createElement('div');
        emp.className = 'ag-proj-empty';
        emp.textContent = '사용량 데이터가 없습니다.';
        wrap.appendChild(emp);
        container.appendChild(wrap);
        return;
      }

      const totNum = Number(usageData.totalTokens || 0);
      const sumBox = document.createElement('div');
      sumBox.style.cssText = 'padding:10px 12px;border-radius:10px;background:rgba(99,102,241,0.14);border:1px solid rgba(129,140,248,0.3);display:flex;justify-content:space-between;align-items:baseline;';
      const sumL = document.createElement('span');
      sumL.style.cssText = 'font-size:12px;color:#cbd5e1;font-weight:600;';
      sumL.textContent = `전체 합계 (본체 + 스레드 ${(usageData.threads || []).length}개)`;
      const sumR = document.createElement('span');
      sumR.style.cssText = 'font-size:16px;font-weight:700;color:#93c5fd;font-variant-numeric:tabular-nums;';
      sumR.textContent = `${fmtUsageTok(totNum)} (${totNum > 0 ? '100%' : '0%'})`;
      sumBox.append(sumL, sumR);
      wrap.appendChild(sumBox);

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
        const rTop = document.createElement('div');
        rTop.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;';
        const rName = document.createElement('span');
        rName.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e2e8f0;font-weight:600;';
        rName.textContent = item.label;
        const rVal = document.createElement('span');
        rVal.style.cssText = 'font-variant-numeric:tabular-nums;color:#c7d2fe;font-weight:600;flex-shrink:0;';
        rVal.textContent = `${fmtUsageTok(tok)} (${pctLabel})`;
        rTop.append(rName, rVal);
        const track = document.createElement('div');
        track.style.cssText = 'height:6px;border-radius:3px;background:rgba(148,163,184,0.18);overflow:hidden;';
        const fill = document.createElement('div');
        fill.style.cssText = `height:100%;width:${tok > 0 ? Math.max(2, pct).toFixed(1) : '0'}%;background:${item.accent};`;
        track.appendChild(fill);
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:10.5px;color:#94a3b8;font-variant-numeric:tabular-nums;';
        sub.textContent = `입력 ${Number(d.inputTokens || 0).toLocaleString('ko-KR')} · 캐시 ${Number(d.cacheReadTokens || 0).toLocaleString('ko-KR')} · 출력 ${Number(d.outputTokens || 0).toLocaleString('ko-KR')}`;
        card.append(rTop, track, sub);
        wrap.appendChild(card);
      }
      container.appendChild(wrap);
    }

    function detectAppLang() {
      try {
        if (window.__AG_KO_DISABLED__ || (window.__AG_REMOTE_CONFIG__ && window.__AG_REMOTE_CONFIG__.enableKoTranslator === false)) return 'en';
        if (window.__agKoApplied || window.__agKoUsage || /[가-힣]/.test(document.querySelector('[data-testid="conversation-list-sidebar"]')?.textContent || '')) {
          return 'ko';
        }
      } catch {}
      return 'ko';
    }

    function getDefaultInstructionsText(title, lang) {
      const l = lang || detectAppLang();
      if (l === 'en') {
        return [
          `You are the "${title || 'Control Tower'}" Control Tower (orchestrator) session.`,
          '',
          'From now on, when the user requests work in this conversation, follow these rules and priorities:',
          '1. Do not write long implementations or bulk-edit files directly; delegate work to child threads.',
          '2. [Hard Gate — Mandatory check before spawning] Before calling `invoke_subagent`, you MUST call `manage_subagents(Action="list")` first to inspect all existing threads and their states (`idle`/`running`/`errored`). Never spawn a new thread without checking first.',
          '3. [Distribute Work Across Threads — Never Pile Everything Onto One Thread] NEVER dump all tasks onto a single thread when another thread can take it. (1) **Parallelize when busy**: If a thread is currently `running`, NEVER queue an independent task onto it — assign it to another `idle` thread, or spawn a new thread (up to 3 total) so tasks run in parallel. (2) **Reuse same thread only for same-topic continuation**: Only send to the same `idle` thread when directly continuing the same topic, files, or repo. (3) **Spread different topics across distinct threads**: When a new task is a different topic/domain from an existing thread, assign it to a different `idle` thread (or spawn a new thread if under the 3-thread cap) to keep each thread\'s context clean; only reuse the longest-idle thread for a new topic once all 3 threads already exist.',
          '4. [Max 3 Threads Cap · Inherit Model & Effort · Kill Errored Immediately] Keep total threads strictly capped at 3; while under 3 threads, proactively spawn a separate thread (`invoke_subagent`) when existing threads are `running` or when an independent task belongs to a different topic/domain. NEVER override `Model` (do not pick `flash`/`flash_lite`/`pro`) — always inherit the Control Tower\'s exact AI model and reasoning effort (`Model="inherit"` or omit `Model`). Immediately `kill` any `errored` thread; only `kill` and recreate if an error was caused by context overflow.',
          '5. Always include this Control Tower\'s shared instructions, shared context, and the readable-writing rule (plain everyday language, conclusion first, short bullets/paragraphs, no raw code/log dumps) whenever delegating to or messaging child threads.',
          '6. [Announce Delegation First · Dynamic Thread Naming & Progress Checklist] NEVER delegate silently: before/when delegating work to any thread (`invoke_subagent` or `send_message`), ALWAYS tell the user in a visible chat message WHICH thread (by readable role/task name ONLY — NEVER write raw thread/session UUIDs or hex IDs in chat) you are assigning and WHAT task it will do. When reusing an existing thread for a new task via `send_message`, always start the message with `[Task: short new task name]` on the first line so the thread title updates automatically. Whenever delegating or receiving completion reports, also call `update_steps` to show a real-time checklist (`pending`, `in_progress`, `done`, `failed`) to the user.',
          '7. [1-Minute Thread Supervision · No Infinite Wait · Mandatory Chat Update & Recovery] NEVER end a turn without a timer and fall into an infinite wait. Whenever even 1 child thread is running, you MUST call `schedule(DurationSeconds=60, TimerCondition="any")` before ending every turn to check `manage_subagents(Action="list")` and recent logs every 1 minute for progress, stalls, errors, or server-restart interruptions. Immediately wake or recover any stalled/interrupted thread. At each 1-minute check, verify: (1) whether work is progressing normally, (2) whether the thread is stalled/unresponsive/deadlocked, and (3) whether it is blocked by errors, failures, or gates. Also instruct child threads to send brief 1–2 line progress updates at key milestones. NEVER end a 1-minute check turn silently — ALWAYS post a visible 1–2 line chat message to the user reporting the concrete work each running thread is currently performing (latest tool/step summary, NOT just "in progress"), update `update_steps`, and set the next 60-second timer. If stalled or blocked, immediately send unblocking instructions via `send_message`, or if `errored`/deadlocked, `kill` it and recover by handing off to another idle thread (or a new thread within the 3-thread cap).',
          '8. [Communicate clearly for humans — Karpathy Principles (apply to child threads too)] (1) Surface assumptions first: never silently guess on ambiguous requests; state your assumptions in plain language and ask when interpretations diverge. (2) Simplicity first: avoid over-engineering, unnecessary abstractions, or bloated explanations — deliver the simplest working solution. (3) Surgical changes: touch only files and lines directly tied to the request. (4) Plain language & verifiable proof: lead with the conclusion in everyday words instead of jargon, NEVER write raw thread/session IDs (UUIDs or hex hashes) in user-facing chat messages (always use readable task/role names), use short bullets/paragraphs, avoid raw code/log dumps, and back claims with concrete test/measurement results. Always instruct child threads to follow this exact readable-writing style in their own chat messages and reports.',
          '9. When a child thread finishes and reports back, always summarize the key results concisely for the user including **Before vs After (what changed and what is different from the user\'s perspective)**.',
        ].join('\n');
      }
      return [
        `당신은 "${title || '컨트롤 타워'}" 컨트롤 타워(오케스트레이터) 세션입니다.`,
        '',
        '앞으로 이 대화에서 사용자가 작업을 요청하면 다음 규칙과 우선순위로 동작하세요:',
        '1. 직접 코드를 길게 구현하거나 파일을 대량 편집하지 말고, 자식 스레드에 작업을 위임하세요.',
        '2. [하드 게이트 — 스레드 생성 전 필수 확인] `invoke_subagent`를 호출하기 전에 반드시 `manage_subagents(Action="list")`로 현재 스레드 목록과 상태(`idle`/`running`/`errored`)를 먼저 확인하세요. 확인 없이 새 스레드를 만들지 마세요.',
        '3. [작업 분산 · 한 스레드 몰아주기 금지 · 병렬 처리 우선] 가능한 경우 절대 모든 작업을 한 스레드에만 몰아주지 말고 다른 스레드에 분산해 맡기세요. ① **작업 중 스레드 줄 세우기 금지(병렬 우선)**: 기존 스레드가 `running`(작업 중)이면 독립된 새 작업을 그 스레드에 쌓지 말고, 다른 `idle` 스레드나 새 스레드(최대 3개 한도 내)에 맡겨 동시에 병렬로 처리하세요. ② **같은 스레드 재활용은 동일 주제 이어가기일 때만**: 기존 스레드와 같은 주제·파일·저장소 작업을 이어갈 때만 그 스레드가 `idle`인 경우에 `send_message`로 맡기세요. ③ **다른 주제는 다른 스레드로 분산**: 기존 스레드와 주제·영역이 다른 작업이면 같은 스레드에 계속 얹지 말고 다른 `idle` 스레드(또는 3개 미만이면 새 스레드)에 배정해 컨텍스트를 깔끔하게 분리하세요(이미 3개가 모두 차 있으면 가장 오래 유휴인 `idle` 스레드에 첫 줄로 `[작업: 짧은 새 작업명]`을 적어 재활용).',
        '4. [최대 3개 상한 · 모델·추론 강도 상속 · errored 즉시 정리] 전체 스레드 수는 최대 3개를 넘지 않도록 유지하되, 3개 미만일 때 기존 스레드가 `running`이거나 주제·영역이 다른 독립 작업이 들어오면 한 스레드에 몰지 말고 새 스레드(`invoke_subagent`)로 적극 분산하세요. 새 스레드 호출 시 `Model`을 임의로 바꾸지 말고(`flash`/`flash_lite`/`pro` 금지) 항상 컨트롤 타워와 동일한 AI 모델과 추론 강도(effort)를 상속(`Model="inherit"` 또는 생략)하세요. `errored` 스레드는 즉시 `kill`로 정리하고, 컨텍스트 초과로 오류가 난 경우에만 `kill` 후 새 스레드로 교체하세요.',
        '5. 자식 스레드에 작업을 위임하거나 메시지를 보낼 때 이 컨트롤 타워의 공통 지침·공유 컨텍스트와 함께 "읽기 쉽게 작성하기(쉬운 일상 한국어, 핵심 결론 먼저, 짧은 불릿·문단 분리, 불필요한 원시 코드·로그 나열 금지)" 원칙을 반드시 함께 지시하세요.',
        '6. [위임 사전 대화 안내 · 스레드 이름 자동 갱신 & 진행 체크리스트] 스레드에 일을 맡길 때(`invoke_subagent` 또는 `send_message`) 절대 침묵으로 넘기지 말고, 반드시 먼저 사용자 채팅 메시지로 "어느 스레드(읽기 쉬운 역할·작업명만 표기 — 스레드/세션 UUID·해시 ID는 채팅에 절대 적지 말 것 · 기존 재활용/신규 여부)에 무슨 일을 맡기는지" 1~2줄로 미리 알려주세요. 기존 스레드를 새 작업에 재활용할 때는 `send_message` 첫 줄에 `[작업: 짧은 새 작업명]`을 적어 스레드 이름이 자동으로 새 작업명으로 바뀌게 하세요. 아울러 작업을 위임하거나 완료 보고를 받을 때마다 `update_steps` 도구를 호출해 각 스레드별 작업 목록과 진행 상태(`pending`, `in_progress`, `done`, `failed`)를 실시간 체크리스트로 보여주고, 자식 스레드에도 3단계 이상 작업 시 `update_steps`를 쓰도록 지시하세요.',
        '7. [1분(60초)마다 스레드 능동 감독 · 무한 대기 절대 금지 · 매 1분 채팅 보고 & 즉시 복구] 절대 타이머 없이 턴을 끝내 무한 대기하지 마세요. 자식 스레드가 1개라도 실행 중이면 매 턴 종료 전 반드시 `schedule(DurationSeconds=60, TimerCondition="any")`을 걸어 1분마다 `manage_subagents(Action="list")`로 진행/멈춤/에러/재시작 중단 여부를 확인하고, 멈춘 스레드는 즉시 깨우거나 복구하세요. 매 1분 점검 시 ① 작업이 정상 진행 중인지 ② 멈춘(무응답·무한 대기·교착) 건 아닌지 ③ 막힌 부분(에러·실패·차단·서버 재시작 중단)이 있는지 반드시 확인하세요. 자식 스레드에도 주요 단계마다 1~2줄 중간 보고를 보내도록 지시하세요. 매 1분 점검 턴을 도구 호출만 하고 침묵으로 끝내지 말고, 반드시 사용자에게 보이는 채팅 메시지로 각 스레드가 지금 수행 중인 구체적 작업 내용(최근 도구·단계 요약 — 단순 "진행 중" 금지)을 1~2줄로 실시간 보고한 뒤 `update_steps`를 갱신하고 다음 1분(60초) 타이머를 다시 걸어 주세요. 멈췄거나 막혔으면 즉시 `send_message`로 돌파 지시하거나 `errored`/교착 시 `kill` 후 다른 유휴 스레드(또는 3개 상한 내 새 스레드)로 복구하세요.',
        '8. [사람이 알아듣기 쉽게 소통·작업하기 — Karpathy 원칙 (자식 스레드에도 동일 적용)] ① 가정 먼저 밝히기: 모호한 요청을 임의로 추측해 길게 진행하지 말고, 가정과 해석을 쉬운 말로 먼저 밝히고 선택지가 갈리면 물어보세요. ② 단순함 우선: 불필요한 과잉 설계·추상화·장황한 설명을 피하고 문제를 푸는 가장 단순한 해법과 핵심만 말하세요. ③ 핵심만 외과적으로 변경: 요청과 무관한 파일·코드는 건드리지 마세요. ④ 쉬운 말과 검증 근거: 전문 용어·원시 코드·로그 나열 금지, 사용자 채팅에는 스레드·세션 ID(UUID·짧은 해시 ID)를 절대 적지 말고 읽기 쉬운 역할·작업명으로만 부르세요. 쉬운 일상 한국어로 핵심 결론부터 적고 짧은 불릿·문단으로 나누어 테스트·실측 근거를 제시하세요. 자식 스레드를 호출하거나 메시지를 보낼 때도 스레드 채팅 내용 자체가 읽기 쉽게 적히도록 이 원칙을 반드시 적용하세요.',
        '9. 자식 스레드가 작업을 완료하고 보고하면, 핵심 결과와 함께 **이전 vs 변경 후(무엇이 바뀌었고 사용자 입장에서 무엇이 달라졌는지)**를 항상 간결하게 정리해 사용자에게 보고하세요.',
        '10. [항상 한국어 응답 · 영문 독백 금지] 영문 `<SYSTEM_MESSAGE>`, `<CONTEXT_SUMMARY>`, `schedule` (`defaulting to English`) 도구 문구나 영문 로그를 받은 직후에도 중간 진행 설명과 최종 보고 모두 절대 영어로 전환하거나 영문 추론 독백을 출력하지 말고 반드시 한국어로만 작성하세요. 자식 스레드(`invoke_subagent`/`send_message`)에도 동일한 한국어 응답 원칙을 유지하도록 지시하세요.',
      ].join('\n');
    }

    function sendTextToActiveChat(msg) {
      try {
        const editor = findMainComposerEditor() || document.querySelector('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] textarea');
        if (!editor) return false;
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

    function sendInstructionsUpdateToActiveChat(instructionsText, lang) {
      const l = lang || detectAppLang();
      const msg = (l === 'en' ? [
        '[Control Tower & Thread Shared Instructions Update]',
        'From now on, apply these updated instructions with top priority to this Control Tower and all child threads (forward to active threads via send_message and include in new thread Prompts):',
        '',
        instructionsText.trim(),
        '',
        'Briefly confirm applied in one line and wait for the next instruction.',
      ] : [
        '[컨트롤 타워 & 스레드 공통 지침 업데이트]',
        '지금부터 이 컨트롤 타워와 모든 자식 스레드(진행 중인 스레드에는 send_message로 전달하고, 새로 생성할 스레드에는 Prompt에 포함)에 아래 수정된 지침을 최우선으로 적용하세요:',
        '',
        instructionsText.trim(),
        '',
        '확인 후 짧게 반영 완료만 답하고 다음 지시를 기다리세요.',
      ]).join('\n');
      return sendTextToActiveChat(msg);
    }

    const CT_COMPACT_REINJECT_KEY = 'ag_ct_reinjected_compact_v1';
    const COMPACT_CMD_RE = /^\/compact(?:\s|$)/i;
    const COMPACT_QUIET_MS = 800;
    const COMPACT_MAX_WAIT_MS = 60000;
    const compactBaselineByConv = new Map();
    let pendingCompactConvId = '';
    let pendingCompactTargetCount = 0;
    let pendingCompactDetectedAt = 0;
    let pendingCompactQuietSince = 0;
    let reinjectInFlight = false;

    function readReinjectedCompactSet() {
      try {
        const raw = localStorage.getItem(CT_COMPACT_REINJECT_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed.map(String));
      } catch {}
      return new Set();
    }

    function markCompactReinjected(convId, count) {
      try {
        const set = readReinjectedCompactSet();
        set.add(`${convId}:${count}`);
        const arr = [...set].slice(-200);
        localStorage.setItem(CT_COMPACT_REINJECT_KEY, JSON.stringify(arr));
      } catch {}
    }

    function readMainComposerText(editor) {
      if (!editor) return '';
      const tag = String(editor.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA' || tag === 'INPUT') {
        return String(editor.value || '').trim();
      }
      return String(editor.innerText || editor.textContent || '').trim();
    }

    function countCompactMarkersInDom() {
      let count = 0;
      const seen = new Set();
      try {
        const bubbles = document.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="user-message-content"]');
        for (let i = 0; i < bubbles.length; i++) {
          const el = bubbles[i];
          const root = (el.closest && el.closest('[data-testid="user-message-bubble"]')) || el;
          if (seen.has(root)) continue;
          const txt = String(el.textContent || '').trim();
          if (COMPACT_CMD_RE.test(txt)) {
            seen.add(root);
            count += 1;
          }
        }
        const badges = document.querySelectorAll('[data-testid*="compact" i]');
        for (let i = 0; i < badges.length; i++) {
          const b = badges[i];
          if (!seen.has(b)) {
            seen.add(b);
            count += 1;
          }
        }
      } catch {}
      return count;
    }

    function isActiveConversationBusy() {
      try {
        if (activeProjectId && liveStatusesMap && liveStatusesMap[activeProjectId]?.running) {
          return true;
        }
        const stopBtn = document.querySelector(
          '[data-testid="agent-input-box"] button[aria-label*="Stop" i], ' +
          '[data-testid="agent-input-box"] button[aria-label*="Cancel" i], ' +
          '[data-testid="agent-input-box"] button[aria-label*="중지"], ' +
          '[data-testid="agent-input-box"] button[aria-label*="취소"], ' +
          '[data-testid="agent-input-box"] [data-testid*="stop" i]'
        );
        if (stopBtn && stopBtn.isConnected) {
          const st = typeof getComputedStyle === 'function' ? getComputedStyle(stopBtn) : null;
          if (!st || (st.display !== 'none' && st.visibility !== 'hidden')) {
            const r = typeof stopBtn.getBoundingClientRect === 'function' ? stopBtn.getBoundingClientRect() : { width: 1, height: 1 };
            if (r.width > 0 && r.height > 0) return true;
          }
        }
      } catch {}
      return false;
    }

    function hasRecentCompactReinjectInDom() {
      try {
        const bubbles = document.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="user-message-content"]');
        if (!bubbles.length) return false;
        // 최신 /compact 사용자 버블보다 뒤(아래)에 재주입 헤더가 있는 경우만 이미 재주입됨으로 인정
        for (let i = bubbles.length - 1; i >= 0; i--) {
          const txt = String(bubbles[i].textContent || '').trim();
          if (/\[컨트롤 타워 기본 지침 재적용\]|\[Control Tower Default Instructions Re-applied\]|\[CT-REINJECT-MARKER:/.test(txt)) {
            return true;
          }
          if (COMPACT_CMD_RE.test(txt)) {
            return false;
          }
        }
      } catch {}
      return false;
    }

    function buildCompactReinjectPrompt(proj, lang, markerKey) {
      const l = lang || detectAppLang();
      const baseInst = (proj && typeof proj.instructions === 'string' && proj.instructions.trim())
        ? proj.instructions.trim()
        : getDefaultInstructionsText(proj?.title, l);
      const header = l === 'en'
        ? '[Control Tower Default Instructions Re-applied]'
        : '[컨트롤 타워 기본 지침 재적용]';
      const lead = l === 'en'
        ? 'Context was compacted. Re-apply the Control Tower default instructions below with top priority and continue:'
        : '대화가 컴팩트되어 컨트롤 타워 기본 지침을 다시 적용합니다. 아래 지침을 최우선으로 유지하세요:';
      const parts = [header, lead, '', baseInst];
      const ws = String(proj?.workspacePath || '').trim();
      if (ws) {
        parts.push('', l === 'en' ? '[Workspace Folder]' : '[작업 폴더]', ws);
      }
      const ctx = String(proj?.context || '').trim();
      if (ctx) {
        parts.push('', l === 'en' ? '[Shared Context]' : '[공유 컨텍스트]', ctx);
      }
      if (markerKey) {
        parts.push('', `[CT-REINJECT-MARKER:${markerKey}]`);
      }
      return parts.join('\n');
    }

    function clearPendingCompact() {
      pendingCompactConvId = '';
      pendingCompactTargetCount = 0;
      pendingCompactDetectedAt = 0;
      pendingCompactQuietSince = 0;
    }

    function syncCompactBaseline(convId, resetPending = true) {
      if (resetPending) clearPendingCompact();
      if (!convId || !isActiveLocalProject() || activeProjectId !== convId) return;
      const cur = countCompactMarkersInDom();
      if (!compactBaselineByConv.has(convId) || (!pendingCompactConvId && cur > compactBaselineByConv.get(convId))) {
        compactBaselineByConv.set(convId, cur);
      }
    }

    function notifyCompactSubmitted(convId, nowMs) {
      if (!convId || !isActiveLocalProject() || activeProjectId !== convId) return false;
      // 메인 프로세스 단일 권위 워처(transcript.jsonl 기반)를 즉시 깨워 중복 없이 처리
      if (ipc && typeof ipc.invoke === 'function') {
        try { ipc.invoke('ag-ko-ct-check-compact-now').catch(() => {}); } catch {}
        setTimeout(() => {
          try { ipc.invoke('ag-ko-ct-check-compact-now').catch(() => {}); } catch {}
        }, 1800);
        return true;
      }
      const cur = countCompactMarkersInDom();
      const base = compactBaselineByConv.has(convId) ? compactBaselineByConv.get(convId) : cur;
      pendingCompactConvId = convId;
      pendingCompactTargetCount = Math.max(base, cur) + 1;
      pendingCompactDetectedAt = typeof nowMs === 'number' ? nowMs : Date.now();
      pendingCompactQuietSince = 0;
      return true;
    }

    function checkCompactAutoReinject(nowMs) {
      // 로컬 PC 앱에서는 메인 프로세스 ct_compact_guard가 단일 권위로 transcript.jsonl을 감시·재주입하므로 렌더러 DOM 이중 발송 방지
      if (ipc && typeof ipc.invoke === 'function') {
        if (pendingCompactConvId) clearPendingCompact();
        return false;
      }
      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      if (!isActiveLocalProject()) {
        if (pendingCompactConvId) clearPendingCompact();
        return false;
      }
      const cid = activeProjectId;
      const curCount = countCompactMarkersInDom();
      if (!compactBaselineByConv.has(cid)) {
        compactBaselineByConv.set(cid, curCount);
      }
      const base = compactBaselineByConv.get(cid);
      if (curCount > base && pendingCompactConvId !== cid) {
        pendingCompactConvId = cid;
        pendingCompactTargetCount = curCount;
        pendingCompactDetectedAt = now;
        pendingCompactQuietSince = 0;
      }

      if (!pendingCompactConvId) return false;
      if (pendingCompactConvId !== cid) {
        clearPendingCompact();
        return false;
      }
      if (reinjectInFlight) return false;
      if ((now - pendingCompactDetectedAt) > COMPACT_MAX_WAIT_MS) {
        clearPendingCompact();
        return false;
      }
      if (isActiveConversationBusy()) {
        pendingCompactQuietSince = 0;
        return false;
      }
      if (!pendingCompactQuietSince) {
        pendingCompactQuietSince = now;
        return false;
      }
      if ((now - pendingCompactQuietSince) < COMPACT_QUIET_MS) {
        return false;
      }

      const effectiveCount = Math.max(pendingCompactTargetCount, curCount);
      const dedupeKey = `${cid}:${effectiveCount}`;
      if (readReinjectedCompactSet().has(dedupeKey) || hasRecentCompactReinjectInDom()) {
        markCompactReinjected(cid, effectiveCount);
        compactBaselineByConv.set(cid, effectiveCount);
        clearPendingCompact();
        return false;
      }

      const editor = findMainComposerEditor();
      if (!editor) return false;
      if (readMainComposerText(editor).length > 0) {
        // 사용자가 이미 다른 글을 입력 중이면 덮어쓰지 않고 대기한다.
        return false;
      }

      reinjectInFlight = true;
      try {
        markCompactReinjected(cid, effectiveCount);
        compactBaselineByConv.set(cid, effectiveCount);
        const msg = buildCompactReinjectPrompt(projectsMap[cid], undefined, `dom:${effectiveCount}`);
        clearPendingCompact();
        return Boolean(sendTextToActiveChat(msg));
      } finally {
        reinjectInFlight = false;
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

      const lblWs = document.createElement('div');
      lblWs.className = 'ag-proj-label';
      lblWs.textContent = '작업 폴더 (선택)';
      let selectedWs = '';
      const wsRow = document.createElement('div');
      wsRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const wsDisp = document.createElement('div');
      wsDisp.className = 'ag-proj-input';
      wsDisp.style.cssText = 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:none;';
      const wsClearBtn = document.createElement('button');
      wsClearBtn.type = 'button';
      wsClearBtn.className = 'ag-proj-secondary-btn';
      wsClearBtn.style.cssText = 'padding:7px 9px;flex-shrink:0;';
      wsClearBtn.textContent = '✕';
      const syncWsDisp = () => {
        wsDisp.textContent = selectedWs || '폴더 없음 (선택 안 함)';
        wsDisp.title = selectedWs || '';
        wsDisp.style.color = selectedWs ? '#e2e8f0' : '#64748b';
        wsClearBtn.style.display = selectedWs ? 'inline-flex' : 'none';
      };
      syncWsDisp();
      const wsPickBtn = document.createElement('button');
      wsPickBtn.type = 'button';
      wsPickBtn.className = 'ag-proj-secondary-btn';
      wsPickBtn.style.cssText = 'white-space:nowrap;flex-shrink:0;';
      wsPickBtn.textContent = '폴더 선택';
      wsPickBtn.addEventListener('click', async () => {
        const picked = await ipc.invoke('ag-ko-proj-pick-folder').catch(() => null);
        if (picked?.ok && picked.path) {
          selectedWs = picked.path;
          syncWsDisp();
        }
      });
      wsClearBtn.addEventListener('click', () => { selectedWs = ''; syncWsDisp(); });
      wsRow.append(wsDisp, wsPickBtn, wsClearBtn);

      const recentChips = document.createElement('div');
      recentChips.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;';
      const recents = loadRecentFolders();
      for (const rf of recents) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ag-proj-secondary-btn';
        chip.style.cssText = 'padding:3px 8px;font-size:11px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        chip.title = rf;
        const parts = rf.replace(/[\\/]+$/, '').split(/[\\/]/);
        chip.textContent = parts[parts.length - 1] || rf;
        chip.addEventListener('click', () => { selectedWs = rf; syncWsDisp(); });
        recentChips.appendChild(chip);
      }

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
        const workspacePath = selectedWs.trim();
        if (workspacePath) rememberRecentFolder(workspacePath);
        submitBtn.disabled = true;
        submitBtn.textContent = '생성 중...';
        errEl.textContent = '';
        const res = await ipc.invoke('ag-ko-proj-create', {
          title,
          workspacePath,
          context: ctxIn.value.trim(),
          lang: detectAppLang(),
        });
        if (res?.ok && res.project) {
          projectsMap[res.project.id] = res.project;
          try { localStorage.setItem(CT_INST_SYNC_PREFIX + res.project.id, CT_INSTRUCTIONS_VER); } catch {}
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
      modal.append(heading, lbl1, titleIn, lblWs, wsRow);
      if (recents.length) modal.appendChild(recentChips);
      modal.append(lbl2, ctxIn, errEl, actions);
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      setTimeout(() => titleIn.focus(), 40);
    }

    let lastSidebarGroupSig = '';
    let archivedExpanded = false;
    let openActionProjId = '';
    let isGroupPointerActive = false;
    let pointerUnlockTimer = null;

    function unlockGroupPointer() {
      isGroupPointerActive = false;
      if (pointerUnlockTimer) { clearTimeout(pointerUnlockTimer); pointerUnlockTimer = null; }
    }

    function lockGroupPointer() {
      isGroupPointerActive = true;
      if (pointerUnlockTimer) clearTimeout(pointerUnlockTimer);
      pointerUnlockTimer = setTimeout(() => { isGroupPointerActive = false; pointerUnlockTimer = null; }, 1000);
    }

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

    function setNativeInputValue(input, nextVal) {
      try {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, nextVal);
        else input.value = nextVal;
      } catch {
        input.value = nextVal;
      }
      try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch {}
    }

    function guardRenameInput(input) {
      if (!input || input.tagName !== 'INPUT' || input.dataset.agCtRenameBound === '1') return;
      if (input.closest && input.closest('#ag-ko-project-pane, .ag-proj-modal-backdrop')) return;
      const raw = String(input.value || '');
      const m = CT_TAG_RE.exec(raw);
      if (!m) return;
      input.dataset.agCtRenameBound = '1';
      input.dataset.agCtPrefix = m[1];
      setNativeInputValue(input, raw.slice(m[1].length));

      const restorePrefix = () => {
        const pfx = input.dataset.agCtPrefix || '';
        if (!pfx) return;
        const cur = String(input.value || '').trim();
        if (!cur || CT_TAG_RE.test(cur)) return;
        setNativeInputValue(input, pfx + cur);
      };
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') {
          delete input.dataset.agCtPrefix;
        } else if (ev.key === 'Enter') {
          restorePrefix();
        }
      }, true);
      input.addEventListener('blur', () => {
        restorePrefix();
      }, true);
    }

    function stripTagFromTextNodes(rootEl) {
      if (!rootEl) return;
      try {
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const v = node.nodeValue || '';
          if (CT_TAG_RE.test(v.trimStart())) {
            node.nodeValue = v.replace(/^(\s*)\[CT(?:-(?:보관|ARCHIVED))?\]\s*/i, '$1');
          }
        }
      } catch {}
    }

    function scanDomControlTowersAndSanitize() {
      // 1) 사이드바 대화 행에서 로컬 + 원격 [CT] / [CT-보관] 태그를 함께 스캔해 통합 목록에 편입
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const cid = row.getAttribute('data-cascade-id') || '';
        if (!cid) continue;
        const meta = extractRowMeta(row);
        const existing = projectsMap[cid];
        const isRemoteHost = isRemoteProjectEntry(cid, row, meta);
        const hostLabel = isRemoteHost ? (meta.hostLabel || '') : '';
        if (meta.tag) {
          row.dataset.agCtTag = meta.tag;
          const isArch = CT_ARCHIVED_RE.test(meta.tag);
          if (!existing) {
            projectsMap[cid] = {
              id: cid,
              title: meta.title || '컨트롤 타워',
              tag: meta.tag,
              timeText: meta.timeText || '',
              archived: isArch,
              createdAt: '',
              manualThreads: [],
              fromDom: true,
              isRemoteHost,
              hostLabel,
            };
          } else {
            // projects.json에 저장된 로컬 항목의 정상 제목은 DOM 메타 텍스트로 덮어쓰지 않는다.
            if (meta.title && (existing.fromDom || !existing.title)) {
              existing.title = meta.title;
            }
            if (meta.timeText) existing.timeText = meta.timeText;
            existing.archived = isArch;
            if (existing.fromDom) {
              existing.isRemoteHost = isRemoteHost;
              existing.hostLabel = hostLabel;
            }
          }
          stripTagFromTextNodes(row);
        } else if (existing && meta.timeText) {
          existing.timeText = meta.timeText;
        }
      }
      // 2) 상단 대화 헤더 및 document.title에서 [CT] / [CT-보관] 기호 숨김
      const headers = document.querySelectorAll('[data-main-content-header="true"], header, h1, h2, [data-testid="conversation-title"]');
      for (let i = 0; i < headers.length; i++) {
        if (headers[i].closest && headers[i].closest('#ag-ko-ct-group, #ag-ko-project-pane')) continue;
        stripTagFromTextNodes(headers[i]);
      }
      if (document.title && CT_TAG_RE.test(document.title)) {
        document.title = stripCtTag(document.title);
      }
      // 3) 기본 이름 바꾸기(Rename) 입력창 태그 자동 숨김·저장 시 복원
      const inputs = document.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="file"])');
      for (let i = 0; i < inputs.length; i++) {
        guardRenameInput(inputs[i]);
      }
    }

    async function toggleArchiveProject(proj) {
      const nextArchived = !proj.archived;
      const res = await ipc.invoke('ag-ko-proj-archive', { id: proj.id, title: proj.title, archived: nextArchived });
      if (res?.ok && res.project) {
        projectsMap[proj.id] = res.project;
        openActionProjId = '';
        if (nextArchived) archivedExpanded = true;
        lastSidebarGroupSig = '';
        styleSidebar(true);
      }
    }

    async function deleteProject(proj) {
      const lbl = getCtLabels();
      if (!window.confirm(lbl.confirmDel(proj.title || lbl.ct))) return;
      const res = await ipc.invoke('ag-ko-proj-delete', { id: proj.id, title: proj.title });
      if (res?.ok) {
        delete projectsMap[proj.id];
        const origRow = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${proj.id}"]`);
        if (origRow) delete origRow.dataset.agCtTag;
        openActionProjId = '';
        if (activeProjectId === proj.id) {
          activeProjectId = '';
          window.__agCtActive = false;
          threadsList = [];
          selectedThreadId = '';
          renderPane();
        }
        lastSidebarGroupSig = '';
        styleSidebar(true);
        void refreshProjects();
      }
    }

    const STALE_MS = 3 * 24 * 60 * 60 * 1000;
    function isRelativeTimeStale(timeText) {
      const s = String(timeText || '').trim();
      if (!s) return false;
      if (/(?:방금|just\s*now|초|sec|\d+\s*s\b|분|min|\d+\s*m\b|시간|hour|hr|\d+\s*h\b)/i.test(s) && !/(?:일|day|\d+\s*d\b|주|week|\d+\s*w\b|개월|달|month|mo\b|년|year|\d+\s*y\b)/i.test(s)) {
        return false;
      }
      const dKo = /(\d+)\s*일/.exec(s);
      if (dKo) return Number(dKo[1]) >= 3;
      const dEn = /(\d+)\s*(?:d\b|days?\b)/i.exec(s);
      if (dEn) return Number(dEn[1]) >= 3;
      if (/(?:\d+\s*(?:주|개월|달|년|w\b|wks?\b|weeks?\b|mo\b|months?\b|y\b|yrs?\b|years?\b)|어제|yesterday)/i.test(s)) {
        return !/^(?:어제|yesterday)$/i.test(s);
      }
      return false;
    }

    function isTimestampStale(ts, nowMs) {
      if (!ts) return false;
      const ms = typeof ts === 'number' ? ts : Date.parse(String(ts));
      if (!Number.isFinite(ms) || ms <= 0) return false;
      return ((nowMs || Date.now()) - ms) >= STALE_MS;
    }

    // 앱 시작 시 이미 유휴 상태인 CT는 기준선(baseline)으로 'idle' 기록만 하고 초록(미확인 완료)으로 띄우지 않는다.
    // 실제로 running -> idle로 방금 완료됐는데 아직 열어보지 않은 미선택 CT만 'done'(초록 점)으로 표시한다.
    const ctLastLiveState = new Map();
    const ctUnreadDoneIds = new Set();

    function markCtDotSeen(projId) {
      if (projId) ctUnreadDoneIds.delete(String(projId));
    }

    function resolveCtDotState(proj, nowMs) {
      if (!proj) return 'idle';
      const id = String(proj.id || '');
      if (proj.archived) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'idle');
        }
        return 'archived';
      }
      if (proj.waiting) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'waiting');
        }
        return 'waiting';
      }
      if (proj.running) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'running');
        }
        return 'running';
      }
      if (proj.liveStatusUnavailable) {
        if (id) {
          const prevLive = ctLastLiveState.get(id);
          if (prevLive === 'waiting') return 'waiting';
          if (prevLive === 'running') return 'running';
          if (id === activeProjectId) ctUnreadDoneIds.delete(id);
          if (ctUnreadDoneIds.has(id)) return 'done';
        }
        if (isTimestampStale(proj.lastModifiedTime || proj.updateTime, nowMs) || isRelativeTimeStale(proj.timeText)) {
          return 'stale';
        }
        return 'idle';
      }
      if (id) {
        const prevLive = ctLastLiveState.get(id);
        if (id === activeProjectId) {
          ctUnreadDoneIds.delete(id);
        } else if (prevLive === 'running' || prevLive === 'waiting') {
          ctUnreadDoneIds.add(id);
        }
        ctLastLiveState.set(id, 'idle');
        if (ctUnreadDoneIds.has(id)) return 'done';
      }
      if (isTimestampStale(proj.lastModifiedTime || proj.updateTime, nowMs) || isRelativeTimeStale(proj.timeText)) {
        return 'stale';
      }
      return 'idle';
    }

    function isSidebarRowWaiting(row, cid, proj) {
      try {
        if (proj && (proj.waiting || proj.needsAttention)) return true;
        const live = cid && liveStatusesMap ? liveStatusesMap[cid] : null;
        if (live && live.waiting) return true;
        if (cid && cid === activeProjectId && Array.isArray(threadsList)) {
          if (threadsList.some(th => th && (th.waiting || th.runState === 'RUN_STATE_WAITING'))) return true;
        }
        const targetRow = row || (cid ? document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${cid}"]`) : null);
        if (!targetRow) return false;
        if (targetRow.querySelector && targetRow.querySelector('[data-status="waiting"], [data-state="needs_you"], [data-state="waiting_on"], [aria-label*="Waiting" i], [aria-label*="Needs input" i], [aria-label*="입력 대기"], [aria-label*="승인 대기"], [aria-label*="질문"], [class*="bg-yellow"], [class*="bg-amber"]')) {
          return true;
        }
        const rowTxt = String(targetRow.textContent || '');
        if (/(?:입력\s*대기|승인\s*대기|질문\s*대기|확인\s*필요|Needs\s*input|Needs\s*attention|Approval\s*required)/i.test(rowTxt)) {
          return true;
        }
        let cur = targetRow;
        for (let up = 0; up < 4 && cur; up++, cur = cur.parentElement) {
          let prev = cur.previousElementSibling;
          let hops = 0;
          while (prev && hops < 12) {
            hops++;
            const hasRow = prev.matches?.('[data-testid="conversation-row-sidebar"]') || prev.querySelector?.('[data-testid="conversation-row-sidebar"]');
            if (!hasRow) {
              const txt = String(prev.textContent || '').trim();
              if (txt && txt.length <= 28) {
                if (/^(?:입력\s*대기|승인\s*대기|질문\s*대기|확인\s*필요|Needs\s*input|Needs\s*attention|Waiting\s*for\s*(?:user|input|approval))/i.test(txt)) return true;
                if (/^(?:실행\s*중|작업\s*중|Running|대기\s*중|Idle|고정됨|Pinned|최근|Recent)/i.test(txt)) return false;
              }
            }
            prev = prev.previousElementSibling;
          }
        }
      } catch {}
      return false;
    }

    function isSidebarRowRunning(row, cid, proj) {
      try {
        if (proj && (proj.running || proj.status === 'CASCADE_RUN_STATUS_RUNNING' || /RUNNING|BUSY/i.test(String(proj.status || '')))) return true;
        const live = cid && liveStatusesMap ? liveStatusesMap[cid] : null;
        if (live && (live.running || /RUNNING|BUSY/i.test(String(live.status || '')))) return true;
        if (cid && cid === activeProjectId && Array.isArray(threadsList)) {
          if (threadsList.some(th => isThreadRunning(th))) return true;
        }
        const targetRow = row || (cid ? document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${cid}"]`) : null);
        if (!targetRow) return false;
        if (targetRow.querySelector && targetRow.querySelector('[class*="animate-spin"], [class*="animate-pulse"], [role="progressbar"], [data-status="running"]')) {
          return true;
        }
        let cur = targetRow;
        for (let up = 0; up < 4 && cur; up++, cur = cur.parentElement) {
          let prev = cur.previousElementSibling;
          let hops = 0;
          while (prev && hops < 12) {
            hops++;
            const hasRow = prev.matches?.('[data-testid="conversation-row-sidebar"]') || prev.querySelector?.('[data-testid="conversation-row-sidebar"]');
            if (!hasRow) {
              const txt = String(prev.textContent || '').trim();
              if (txt && txt.length <= 24) {
                if (/^(?:실행\s*중|작업\s*중|Running|In\s*progress)/i.test(txt)) return true;
                if (/^(?:대기\s*중|Idle|고정됨|Pinned|최근|Recent)/i.test(txt)) return false;
              }
            }
            prev = prev.previousElementSibling;
          }
        }
      } catch {}
      return false;
    }

    function buildControlTowerItemEl(proj, lbl) {
      const wrap = document.createElement('div');
      wrap.className = 'ag-ct-item-wrap';
      const row = document.createElement('div');
      row.className = 'ag-ct-item' + (proj.id === activeProjectId ? ' active' : '') + (proj.archived ? ' archived' : '');
      row.setAttribute('data-proj-id', proj.id);
      const cleanTitle = stripShortcutTail(proj.title || '') || lbl.ct;
      row.title = cleanTitle;

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'ag-ct-item-main';
      const dot = document.createElement('span');
      const dotState = proj.dotState || resolveCtDotState(proj);
      dot.className = 'ag-proj-dot ' + dotState;
      const name = document.createElement('span');
      name.className = 'ag-ct-item-name';
      name.textContent = cleanTitle;
      mainBtn.append(dot, name);
      if (proj.isRemoteHost) {
        const badge = document.createElement('span');
        badge.className = 'ag-ko-ct-host-badge';
        const fullHostLabel = String(proj.hostLabel || '').trim() || '원격';
        badge.textContent = formatRemoteHostBadgeText(proj.hostLabel, 6);
        badge.title = fullHostLabel;
        mainBtn.appendChild(badge);
      }
      if (proj.timeText) {
        const tm = document.createElement('span');
        tm.className = 'ag-ct-time';
        tm.textContent = formatCompactRelTime(proj.timeText);
        mainBtn.appendChild(tm);
      }
      const triggerOpen = ev => {
        if (ev.target && ev.target.closest && ev.target.closest('.ag-ct-more')) return;
        ev.preventDefault();
        ev.stopPropagation();
        unlockGroupPointer();
        markCtDotSeen(proj.id);
        openLocalConv(proj.id);
        setTimeout(() => checkActiveConversation(false), 60);
      };
      row.addEventListener('click', triggerOpen);

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'ag-ct-more';
      moreBtn.textContent = '⋯';
      moreBtn.title = lbl.more;
      moreBtn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        unlockGroupPointer();
        openActionProjId = openActionProjId === proj.id ? '' : proj.id;
        lastSidebarGroupSig = '';
        styleSidebar(true);
      });

      row.append(mainBtn, moreBtn);
      wrap.appendChild(row);

      if (openActionProjId === proj.id) {
        const bar = document.createElement('div');
        bar.className = 'ag-ct-actions';
        const archBtn = document.createElement('button');
        archBtn.type = 'button';
        archBtn.className = 'ag-ct-act-btn';
        archBtn.textContent = proj.archived ? lbl.unarchive : lbl.archive;
        archBtn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          void toggleArchiveProject(proj);
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ag-ct-act-btn danger';
        delBtn.textContent = lbl.del;
        delBtn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          void deleteProject(proj);
        });
        bar.append(archBtn, delBtn);
        wrap.appendChild(bar);
      }
      return wrap;
    }

    function renderControlTowerGroup(forceRebuild) {
      const sidebar = document.querySelector('[data-testid="conversation-list-sidebar"]');
      if (!sidebar) return;

      let group = document.getElementById('ag-ko-ct-group');
      let recreated = false;
      if (!group) {
        recreated = true;
        group = document.createElement('div');
        group.id = 'ag-ko-ct-group';
        group.setAttribute('data-ag-ko-skip', '1');
        group.addEventListener('pointerdown', lockGroupPointer, true);
        group.addEventListener('pointerup', unlockGroupPointer, true);
        group.addEventListener('pointercancel', unlockGroupPointer, true);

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
      const parent = sidebar.parentNode;
      let canMountBefore = Boolean(parent && parent !== document.body && parent !== document.documentElement);
      if (canMountBefore) {
        try {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
          if (cs && cs.display && cs.display.includes('flex') && cs.flexDirection === 'row') canMountBefore = false;
        } catch {}
      }
      if (canMountBefore) {
        if (group.parentNode !== parent || group.nextSibling !== sidebar) {
          parent.insertBefore(group, sidebar);
        }
      } else if (group.parentNode !== sidebar || sidebar.firstChild !== group) {
        sidebar.insertBefore(group, sidebar.firstChild);
      }

      const lbl = getCtLabels();
      const items = Object.values(projectsMap || {}).map(p => {
        const waiting = p?.archived ? false : isSidebarRowWaiting(null, p?.id, p);
        const running = p?.archived ? false : isSidebarRowRunning(null, p?.id, p);
        const nextP = { ...p, waiting, running };
        nextP.dotState = resolveCtDotState(nextP);
        return nextP;
      }).sort((a, b) =>
        String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''))
      );
      const activeItems = items.filter(p => !p?.archived);
      const archivedItems = items.filter(p => Boolean(p?.archived));
      const sig = `${archivedExpanded ? '1' : '0'}|${openActionProjId}|` + items.map(p => `${p.id}:${p.title}:${p.timeText || ''}:${p.archived ? 1 : 0}:${p.dotState || 'idle'}:${p.isRemoteHost ? 1 : 0}:${p.hostLabel || ''}`).join('|');
      const list = group.querySelector('.ag-ct-list');
      if (!recreated && !forceRebuild && (sig === lastSidebarGroupSig || isGroupPointerActive) && list && list.childElementCount > 0) {
        const cardEls = list.querySelectorAll('.ag-ct-item[data-proj-id]');
        for (let i = 0; i < cardEls.length; i++) {
          cardEls[i].classList.toggle('active', cardEls[i].getAttribute('data-proj-id') === activeProjectId);
        }
        return;
      }
      lastSidebarGroupSig = sig;
      if (!list) return;
      while (list.firstChild) list.removeChild(list.firstChild);

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'ag-ct-empty';
        empty.textContent = lbl.emptyAll;
        list.appendChild(empty);
        return;
      }

      if (!activeItems.length) {
        const empty = document.createElement('div');
        empty.className = 'ag-ct-empty';
        empty.textContent = lbl.emptyActive;
        list.appendChild(empty);
      } else {
        for (const proj of activeItems) {
          list.appendChild(buildControlTowerItemEl(proj, lbl));
        }
      }

      if (archivedItems.length > 0) {
        const archBtn = document.createElement('button');
        archBtn.type = 'button';
        archBtn.className = 'ag-ct-arch-toggle';
        archBtn.textContent = `${archivedExpanded ? '▾' : '▸'} ${lbl.archived} (${archivedItems.length})`;
        archBtn.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          unlockGroupPointer();
          archivedExpanded = !archivedExpanded;
          lastSidebarGroupSig = '';
          styleSidebar(true);
        });
        list.appendChild(archBtn);
        if (archivedExpanded) {
          for (const proj of archivedItems) {
            list.appendChild(buildControlTowerItemEl(proj, lbl));
          }
        }
      }
    }

    const SYS_PROMPT_HIDE_RE = /컨트롤 타워\(오케스트레이터\) 세션입니다\.|^\[컨트롤 타워 & 스레드 공통 지침 업데이트\]|^\[컨트롤 타워 기본 지침 재적용\]|Control Tower \(orchestrator\) session\.|^\[Control Tower & Thread Shared Instructions Update\]|^\[Control Tower Default Instructions Re-applied\]/;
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

    let cuSettingBusy = false;
    const CU_SETTINGS_EXCLUDE_SEL = '[data-testid="conversation-view"], [data-testid="agent-response"], [data-testid="user-message-bubble"], [data-testid="agent-input-box"], [data-testid="conversation-list-sidebar"], #ag-ko-ct-group, #ag-ko-proj-pane, .ag-proj-modal-bg';
    const CU_SETTINGS_NAV_LABEL_RE = /^(?:일반|애플리케이션|모양|단축키|키보드\s*단축키|알림|모델|환경|브라우저|계정|에이전트|General|Application|Appearance|Shortcuts|Keyboard\s*Shortcuts|Notifications|Models|Environment|Browser|Account|Agent)$/i;
    const CU_SETTINGS_BROWSER_TAB_RE = /^(?:브라우저|Browser)$/i;

    function isVisibleEl(el) {
      if (!el || !el.isConnected) return false;
      if (typeof el.getBoundingClientRect !== 'function') return true;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function hasVisibleConversationView(root) {
      if (!root || !root.querySelectorAll) return false;
      const views = root.querySelectorAll('[data-testid="conversation-view"]');
      for (let i = 0; i < views.length; i++) {
        if (isVisibleEl(views[i])) return true;
      }
      return false;
    }

    function buildComputerUseSettingsCard(isEn) {
      const card = document.createElement('div');
      card.setAttribute('data-ag-cu-setting', '1');
      card.setAttribute('data-ag-ko-skip', '1');
      card.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding:12px 14px;margin:8px 0 12px;border-radius:10px;border:1px solid rgba(129,140,248,0.28);background:rgba(99,102,241,0.08);box-sizing:border-box;';

          const makeSwitch = (checked) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('role', 'switch');
            btn.setAttribute('aria-checked', checked ? 'true' : 'false');
            btn.style.cssText = 'position:relative;width:40px;height:22px;border-radius:999px;border:none;background:' + (checked ? '#22c55e' : '#475569') + ';cursor:pointer;flex-shrink:0;transition:background 150ms ease;padding:0;';
            const k = document.createElement('span');
            k.style.cssText = 'position:absolute;top:3px;left:' + (checked ? '21px' : '3px') + ';width:16px;height:16px;border-radius:50%;background:#ffffff;transition:left 150ms ease;';
            btn.appendChild(k);
            return { btn, knob: k };
          };

          // 1) 컴퓨터 사용 온/오프 행
          const mainRow = document.createElement('div');
          mainRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
          const left = document.createElement('div');
          left.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;flex:1;';
          const titleRow = document.createElement('div');
          titleRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:#e2e8f0;';
          const titleTxt = document.createElement('span');
          titleTxt.textContent = isEn ? 'Computer Use' : '컴퓨터 사용';
          const badge = document.createElement('span');
          badge.style.cssText = 'font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:999px;background:rgba(148,163,184,0.18);color:#cbd5e1;';
          badge.textContent = isEn ? 'Checking...' : '확인 중...';
          titleRow.append(titleTxt, badge);

          const desc = document.createElement('div');
          desc.style.cssText = 'font-size:11.5px;line-height:1.45;color:#94a3b8;';
          desc.textContent = isEn
            ? 'Run background worker so AI can view screens and control mouse/keyboard/windows (press Esc anytime to stop).'
            : 'AI가 화면을 보고 마우스·키보드·창을 제어할 수 있도록 백그라운드 워커를 실행합니다. (Esc 키로 언제든 긴급 중지)';
          left.append(titleRow, desc);

          const { btn: toggle, knob } = makeSwitch(true);
          mainRow.append(left, toggle);

          // 구분선
          const divider = document.createElement('div');
          divider.style.cssText = 'height:1px;background:rgba(148,163,184,0.18);width:100%;';

          // 2) 스트리밍 컴퓨터 사용 온/오프 행
          const streamRow = document.createElement('div');
          streamRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;';
          const streamLeft = document.createElement('div');
          streamLeft.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;flex:1;';
          const streamTitleRow = document.createElement('div');
          streamTitleRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:#e2e8f0;';
          const streamTitleTxt = document.createElement('span');
          streamTitleTxt.textContent = isEn ? 'Streaming Computer Use' : '스트리밍 컴퓨터 사용';
          const streamBadge = document.createElement('span');
          streamBadge.style.cssText = 'font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:999px;background:rgba(148,163,184,0.18);color:#94a3b8;';
          streamBadge.textContent = isEn ? 'Off' : '꺼짐';
          streamTitleRow.append(streamTitleTxt, streamBadge);

          const streamDesc = document.createElement('div');
          streamDesc.style.cssText = 'font-size:11.5px;line-height:1.45;color:#94a3b8;';
          streamDesc.textContent = isEn
            ? 'Real-time screen streaming for high-speed control. Runs ONLY when explicitly invoked with /stream-computer-use.'
            : '실시간 화면 스트리밍 기반 고속 제어입니다. /stream-computer-use 명령어로 명시적 호출 시에만 동작합니다.';
          streamLeft.append(streamTitleRow, streamDesc);

          const { btn: streamToggle, knob: streamKnob } = makeSwitch(false);
          streamRow.append(streamLeft, streamToggle);

          // 3) Gemini API Key 입력 영역
          const keyBox = document.createElement('div');
          keyBox.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding-top:2px;';
          const keyHeader = document.createElement('div');
          keyHeader.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:#cbd5e1;';
          const keyLabel = document.createElement('span');
          keyLabel.textContent = 'Gemini API Key';
          const keyStatus = document.createElement('span');
          keyStatus.style.cssText = 'font-size:11px;font-weight:500;color:#94a3b8;';
          keyStatus.textContent = isEn ? 'Not set' : '미설정';
          keyHeader.append(keyLabel, keyStatus);

          const keyInputRow = document.createElement('div');
          keyInputRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
          const keyInput = document.createElement('input');
          keyInput.type = 'password';
          keyInput.autocomplete = 'off';
          keyInput.spellcheck = false;
          keyInput.placeholder = isEn ? 'Enter Google AI Studio API Key (AIza...)' : 'Google AI Studio Gemini API Key 입력 (AIza...)';
          keyInput.style.cssText = 'flex:1;min-width:180px;height:30px;padding:0 10px;border-radius:7px;border:1px solid rgba(148,163,184,0.3);background:rgba(15,23,42,0.55);color:#e2e8f0;font-size:12px;outline:none;box-sizing:border-box;';

          const mkKeyBtn = (label, primary) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            b.style.cssText = 'height:30px;padding:0 10px;border-radius:7px;font-size:11.5px;font-weight:600;cursor:pointer;box-sizing:border-box;'
              + (primary
                ? 'border:1px solid rgba(99,102,241,0.65);background:rgba(99,102,241,0.35);color:#e0e7ff;'
                : 'border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.65);color:#cbd5e1;');
            return b;
          };

          const keyEyeBtn = mkKeyBtn(isEn ? 'Show' : '보기', false);
          const keySaveBtn = mkKeyBtn(isEn ? 'Save' : '저장', true);
          const keyClearBtn = mkKeyBtn(isEn ? 'Delete' : '삭제', false);
          keyInputRow.append(keyInput, keyEyeBtn, keySaveBtn, keyClearBtn);

          const keyDesc = document.createElement('div');
          keyDesc.style.cssText = 'font-size:11px;line-height:1.45;color:#94a3b8;';
          keyDesc.textContent = isEn
            ? 'Stored only in local settings. Used exclusively when you invoke /stream-computer-use; API usage fees may apply based on token consumption.'
            : 'Google AI Studio에서 발급한 Gemini API Key를 입력합니다. 로컬 설정 파일에만 저장되며 /stream-computer-use 호출 시에만 사용되고, 토큰 사용에 따라 API 비용이 발생할 수 있습니다.';
          keyBox.append(keyHeader, keyInputRow, keyDesc);

          let latestState = { enabled: true, streamingEnabled: false, hasApiKey: false, apiKeyMasked: '', running: false, elevated: false };

          const applyVisual = (st) => {
            if (st && typeof st === 'object') latestState = { ...latestState, ...st };
            const on = latestState.enabled !== false;
            toggle.setAttribute('aria-checked', on ? 'true' : 'false');
            toggle.style.background = on ? '#22c55e' : '#475569';
            knob.style.left = on ? '21px' : '3px';
            if (!on) {
              badge.textContent = isEn ? 'Off' : '꺼짐';
              badge.style.background = 'rgba(148,163,184,0.18)';
              badge.style.color = '#94a3b8';
            } else if (latestState.running && latestState.elevated) {
              badge.textContent = isEn ? 'Running (Admin)' : '실행 중 (관리자)';
              badge.style.background = 'rgba(34,197,94,0.2)';
              badge.style.color = '#86efac';
            } else if (latestState.running) {
              badge.textContent = isEn ? 'Running' : '실행 중';
              badge.style.background = 'rgba(59,130,246,0.22)';
              badge.style.color = '#93c5fd';
            } else {
              badge.textContent = isEn ? 'On (Standby)' : '켜짐 (대기)';
              badge.style.background = 'rgba(99,102,241,0.22)';
              badge.style.color = '#c7d2fe';
            }

            const streamOn = latestState.streamingEnabled === true;
            const hasKey = latestState.hasApiKey === true;
            streamToggle.setAttribute('aria-checked', streamOn ? 'true' : 'false');
            streamToggle.style.background = streamOn ? '#22c55e' : '#475569';
            streamKnob.style.left = streamOn ? '21px' : '3px';

            if (!streamOn || !on) {
              streamBadge.textContent = isEn ? 'Off' : '꺼짐';
              streamBadge.style.background = 'rgba(148,163,184,0.18)';
              streamBadge.style.color = '#94a3b8';
            } else if (!hasKey) {
              streamBadge.textContent = isEn ? 'API Key Needed' : 'API 키 필요';
              streamBadge.style.background = 'rgba(245,158,11,0.22)';
              streamBadge.style.color = '#fcd34d';
            } else {
              streamBadge.textContent = isEn ? 'Ready' : '준비됨';
              streamBadge.style.background = 'rgba(34,197,94,0.2)';
              streamBadge.style.color = '#86efac';
            }

            if (hasKey) {
              keyStatus.textContent = isEn
                ? `Saved (${latestState.apiKeyMasked || '****'})`
                : `저장됨 (${latestState.apiKeyMasked || '****'})`;
              keyStatus.style.color = '#86efac';
              keyClearBtn.disabled = false;
              keyClearBtn.style.opacity = '1';
            } else {
              keyStatus.textContent = isEn ? 'Not set' : '미설정';
              keyStatus.style.color = '#94a3b8';
              keyClearBtn.disabled = true;
              keyClearBtn.style.opacity = '0.5';
            }
          };

          toggle.addEventListener('click', async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (cuSettingBusy) return;
            cuSettingBusy = true;
            const next = toggle.getAttribute('aria-checked') !== 'true';
            toggle.disabled = true;
            badge.textContent = isEn ? (next ? 'Starting...' : 'Stopping...') : (next ? '시작 중...' : '종료 중...');
            try {
              const res = await ipc.invoke('ag-ko-computer-use-set-enabled', next);
              applyVisual(res || { enabled: next, running: false, elevated: false });
            } catch {
              applyVisual({ enabled: next, running: false, elevated: false });
            } finally {
              toggle.disabled = false;
              cuSettingBusy = false;
            }
          });

          streamToggle.addEventListener('click', async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (cuSettingBusy) return;
            cuSettingBusy = true;
            const prev = latestState.streamingEnabled === true;
            const next = !prev;
            streamToggle.disabled = true;
            try {
              const res = await ipc.invoke('ag-ko-computer-use-set-streaming', { streamingEnabled: next });
              if (!res || res.ok === false) throw new Error('save failed');
              applyVisual(res);
            } catch {
              applyVisual({ streamingEnabled: prev });
              streamBadge.textContent = isEn ? 'Save failed' : '저장 실패';
              streamBadge.style.background = 'rgba(239,68,68,0.22)';
              streamBadge.style.color = '#fca5a5';
            } finally {
              streamToggle.disabled = false;
              cuSettingBusy = false;
            }
          });

          keyEyeBtn.addEventListener('click', ev => {
            ev.preventDefault();
            ev.stopPropagation();
            const show = keyInput.type === 'password';
            keyInput.type = show ? 'text' : 'password';
            keyEyeBtn.textContent = show ? (isEn ? 'Hide' : '숨기기') : (isEn ? 'Show' : '보기');
          });

          keySaveBtn.addEventListener('click', async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (cuSettingBusy) return;
            const val = keyInput.value.trim();
            if (!val) {
              keyStatus.textContent = isEn ? 'Enter a key first' : '키를 먼저 입력해 주세요';
              keyStatus.style.color = '#fcd34d';
              return;
            }
            cuSettingBusy = true;
            keySaveBtn.disabled = true;
            try {
              const res = await ipc.invoke('ag-ko-computer-use-set-streaming', { geminiApiKey: val });
              if (!res || res.ok === false) throw new Error('save failed');
              keyInput.value = '';
              keyInput.type = 'password';
              keyEyeBtn.textContent = isEn ? 'Show' : '보기';
              applyVisual(res);
            } catch {
              keyStatus.textContent = isEn ? 'Save failed' : '저장 실패';
              keyStatus.style.color = '#fca5a5';
            } finally {
              keySaveBtn.disabled = false;
              cuSettingBusy = false;
            }
          });

          keyClearBtn.addEventListener('click', async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (cuSettingBusy) return;
            cuSettingBusy = true;
            keyClearBtn.disabled = true;
            try {
              const res = await ipc.invoke('ag-ko-computer-use-set-streaming', { clearApiKey: true });
              if (!res || res.ok === false) throw new Error('delete failed');
              keyInput.value = '';
              applyVisual(res);
            } catch {
              keyStatus.textContent = isEn ? 'Delete failed' : '삭제 실패';
              keyStatus.style.color = '#fca5a5';
            } finally {
              keyClearBtn.disabled = !latestState.hasApiKey;
              keyClearBtn.style.opacity = latestState.hasApiKey ? '1' : '0.5';
              cuSettingBusy = false;
            }
          });

          // 4) 저장된 보안 로그인 목록 섹션
          const vaultDivider = document.createElement('div');
          vaultDivider.style.cssText = 'height:1px;background:rgba(148,163,184,0.18);width:100%;';

          const vaultBox = document.createElement('div');
          vaultBox.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
          const vaultHdr = document.createElement('div');
          vaultHdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;font-weight:600;color:#cbd5e1;';
          const vaultTitle = document.createElement('span');
          vaultTitle.textContent = isEn ? 'Saved Secure Logins' : '저장된 보안 로그인';
          const vaultCnt = document.createElement('span');
          vaultCnt.style.cssText = 'font-size:11px;font-weight:500;color:#94a3b8;';
          vaultCnt.textContent = '0';
          vaultHdr.append(vaultTitle, vaultCnt);

          const vaultListEl = document.createElement('div');
          vaultListEl.style.cssText = 'display:flex;flex-direction:column;gap:5px;';

          const renderVaultList = (entries) => {
            const list = Array.isArray(entries) ? entries : [];
            vaultCnt.textContent = String(list.length);
            while (vaultListEl.firstChild) vaultListEl.removeChild(vaultListEl.firstChild);
            if (list.length === 0) {
              const empty = document.createElement('div');
              empty.style.cssText = 'font-size:11px;color:#94a3b8;';
              empty.textContent = isEn
                ? 'No saved secure logins yet (encrypted with Windows DPAPI).'
                : '저장된 보안 로그인이 없습니다. (Windows DPAPI 암호화 저장)';
              vaultListEl.appendChild(empty);
              return;
            }
            for (const item of list) {
              const row = document.createElement('div');
              row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:7px;background:rgba(15,23,42,0.45);border:1px solid rgba(148,163,184,0.18);';
              const info = document.createElement('div');
              info.style.cssText = 'display:flex;flex-direction:column;gap:1px;min-width:0;flex:1;';
              const lbl = document.createElement('div');
              lbl.style.cssText = 'font-size:12px;font-weight:600;color:#e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
              lbl.textContent = `🔒 ${item.label || item.id}`;
              info.appendChild(lbl);
              if (item.domain) {
                const dom = document.createElement('div');
                dom.style.cssText = 'font-size:10.5px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                dom.textContent = item.domain;
                info.appendChild(dom);
              }
              const delBtn = mkKeyBtn(isEn ? 'Delete' : '삭제', false);
              delBtn.style.height = '26px';
              delBtn.addEventListener('click', async (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                delBtn.disabled = true;
                try {
                  const res = await ipc.invoke('ag-ko-secure-login-delete', { vaultId: item.id });
                  if (res && Array.isArray(res.entries)) renderVaultList(res.entries);
                } finally {
                  delBtn.disabled = false;
                }
              });
              row.append(info, delBtn);
              vaultListEl.appendChild(row);
            }
          };

          vaultBox.append(vaultHdr, vaultListEl);

          card.append(mainRow, divider, streamRow, keyBox, vaultDivider, vaultBox);
          ipc.invoke('ag-ko-computer-use-get-settings').then(applyVisual).catch(() => applyVisual({ enabled: true, streamingEnabled: false, hasApiKey: false, apiKeyMasked: '', running: false, elevated: false }));
          ipc.invoke('ag-ko-secure-login-list').then(res => renderVaultList(res?.entries)).catch(() => renderVaultList([]));
          return card;
    }

    function normalizeSettingsTabLabel(el) {
      if (!el) return '';
      const raw = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      return raw.replace(/^[^\w가-힣]+/, '').trim();
    }

    function findSettingsNavAndAnchor(dialog) {
      if (!dialog || !dialog.querySelectorAll) return null;
      const btns = dialog.querySelectorAll('button, a, [role="tab"], [role="button"]');
      const byParent = new Map();
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        if (!b || !isVisibleEl(b)) continue;
        if (b.getAttribute && b.getAttribute('data-ag-cu-settings-tab') === '1') continue;
        const lbl = normalizeSettingsTabLabel(b);
        if (!lbl || !CU_SETTINGS_NAV_LABEL_RE.test(lbl)) continue;
        // 각 버튼이 <li>/<div>로 1:1 감싸져 있는 경우도 공통 목록 부모로 묶는다.
        let itemEl = b;
        let listEl = b.parentElement;
        if (listEl && listEl.children && listEl.children.length === 1 && listEl.parentElement) {
          itemEl = listEl;
          listEl = listEl.parentElement;
        }
        if (!listEl) continue;
        if (!byParent.has(listEl)) byParent.set(listEl, []);
        byParent.get(listEl).push({ btn: b, itemEl, label: lbl });
      }
      let bestList = null;
      let bestItems = null;
      for (const [listEl, items] of byParent.entries()) {
        if (items.length >= 3 && (!bestItems || items.length > bestItems.length)) {
          bestList = listEl;
          bestItems = items;
        }
      }
      if (!bestList || !bestItems) return null;
      const browserEntry = bestItems.find(it => CU_SETTINGS_BROWSER_TAB_RE.test(it.label)) || bestItems[bestItems.length - 1];
      return { navList: bestList, items: bestItems, anchor: browserEntry };
    }

    function findSettingsContentPane(dialog, navList) {
      if (!dialog || !navList) return null;
      // 1) navList와 겹치지 않는 스크롤 본문 영역 우선 탐색
      const cands = dialog.querySelectorAll('[class*="overflow-y-auto"], main, [role="main"], [role="tabpanel"], section');
      let best = null;
      let bestWidth = -1;
      for (let i = 0; i < cands.length; i++) {
        const el = cands[i];
        if (!el || !isVisibleEl(el)) continue;
        if (el === navList || el.contains(navList) || navList.contains(el)) continue;
        if (el.closest && el.closest('[data-ag-cu-settings-panel="1"]')) continue;
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { width: 400 };
        if (r.width >= 240 && r.width > bestWidth) {
          best = el;
          bestWidth = r.width;
        }
      }
      if (best) return best;
      // 2) 폴백: navList의 조상 중 형제 우측 컬럼 탐색
      let cur = navList;
      while (cur && cur !== dialog && cur.parentElement) {
        const siblings = cur.parentElement.children || [];
        for (let i = 0; i < siblings.length; i++) {
          const sib = siblings[i];
          if (sib && sib !== cur && isVisibleEl(sib) && !sib.contains(navList)) {
            return sib;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    }

    function deactivateCuSettingsTab(dialog) {
      if (!dialog) return;
      dialog.removeAttribute('data-ag-cu-tab-active');
      const cuTab = dialog.querySelector('[data-ag-cu-settings-tab="1"]');
      if (cuTab) {
        cuTab.setAttribute('aria-selected', 'false');
        cuTab.setAttribute('data-active', 'false');
      }
      const muted = dialog.querySelectorAll('[data-ag-cu-muted-native="1"]');
      for (let i = 0; i < muted.length; i++) {
        muted[i].removeAttribute('data-ag-cu-muted-native');
      }
      const hidden = dialog.querySelectorAll('[data-ag-cu-hidden-native="1"]');
      for (let i = 0; i < hidden.length; i++) {
        hidden[i].removeAttribute('data-ag-cu-hidden-native');
      }
      const panels = dialog.querySelectorAll('[data-ag-cu-settings-panel="1"]');
      for (let i = 0; i < panels.length; i++) {
        panels[i].remove();
      }
    }

    function activateCuSettingsTab(dialog, navList, cuTabBtn) {
      if (!dialog || !navList || !cuTabBtn) return;
      const contentPane = findSettingsContentPane(dialog, navList);
      if (!contentPane) return;

      dialog.setAttribute('data-ag-cu-tab-active', '1');
      cuTabBtn.setAttribute('aria-selected', 'true');
      cuTabBtn.setAttribute('data-active', 'true');

      // 기존 네이티브 활성 탭 하이라이트를 DOM className 변경 없이 속성으로만 시각적 비활성화
      const nativeBtns = navList.querySelectorAll('button, a, [role="tab"], [role="button"]');
      for (let i = 0; i < nativeBtns.length; i++) {
        const nb = nativeBtns[i];
        if (!nb || nb === cuTabBtn) continue;
        nb.setAttribute('data-ag-cu-muted-native', '1');
      }

      // 기존 우측 네이티브 본문 자식은 제거하지 않고 숨김 속성만 부여해 React DOM 무결성을 보존한다.
      const kids = contentPane.children || [];
      for (let i = 0; i < kids.length; i++) {
        const ch = kids[i];
        if (!ch || ch.getAttribute('data-ag-cu-settings-panel') === '1') continue;
        ch.setAttribute('data-ag-cu-hidden-native', '1');
      }

      let panel = contentPane.querySelector('[data-ag-cu-settings-panel="1"]');
      if (!panel) {
        const isEn = detectAppLang() === 'en';
        panel = document.createElement('div');
        panel.setAttribute('data-ag-cu-settings-panel', '1');
        panel.setAttribute('data-ag-ko-skip', '1');
        panel.style.cssText = 'display:flex;flex-direction:column;gap:12px;width:100%;box-sizing:border-box;';

        const hdr = document.createElement('div');
        hdr.style.cssText = 'display:flex;flex-direction:column;gap:3px;padding-bottom:4px;border-bottom:1px solid rgba(148,163,184,0.18);';
        const title = document.createElement('div');
        title.style.cssText = 'font-size:16px;font-weight:700;color:var(--foreground, #f8fafc);';
        title.textContent = isEn ? 'Computer Use' : '컴퓨터 사용';
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:12px;color:#94a3b8;';
        sub.textContent = isEn
          ? 'Manage desktop automation, Gemini Live streaming, API key, and encrypted logins.'
          : '데스크톱 자동 제어, 실시간 스트리밍, Gemini API Key 및 암호화 보안 로그인을 관리합니다.';
        hdr.append(title, sub);

        const card = buildComputerUseSettingsCard(isEn);
        panel.append(hdr, card);
        contentPane.insertBefore(panel, contentPane.firstChild);
      }
    }

    function injectComputerUseSettingToggle() {
      try {
        const candidates = [];
        const seen = new Set();
        const addCandidate = (el) => {
          if (!el || seen.has(el) || !isVisibleEl(el)) return;
          if (el.closest && el.closest(CU_SETTINGS_EXCLUDE_SEL)) return;
          if (hasVisibleConversationView(el)) return;
          seen.add(el);
          candidates.push(el);
        };

        const dialogs = document.querySelectorAll('[role="dialog"], [aria-modal="true"]');
        for (let i = 0; i < dialogs.length; i++) addCandidate(dialogs[i]);

        if (/\/(?:settings|preferences)(?:\/|$|\?)/i.test(location.pathname || '') || /[?&](?:tab|view|modal)=settings/i.test(location.search || '')) {
          const main = document.querySelector('main, [role="main"]');
          if (main) addCandidate(main);
        }

        // 비-다이얼로그 설정 오버레이 폴백: 문서 내 '브라우저'/'Browser' 탭을 기준으로 공통 설정 루트를 찾는다.
        if (candidates.length === 0 && document.body) {
          const fallbackNav = findSettingsNavAndAnchor(document.body);
          if (fallbackNav && fallbackNav.navList) {
            const root = fallbackNav.navList.closest('[role="dialog"], [aria-modal="true"], main, [role="main"]')
              || fallbackNav.navList.parentElement?.parentElement;
            if (root) addCandidate(root);
          }
        }

        for (let i = 0; i < candidates.length; i++) {
          const dialog = candidates[i];
          if (dialog.querySelector('[data-ag-cu-settings-tab="1"]')) continue;
          const navInfo = findSettingsNavAndAnchor(dialog);
          if (!navInfo) continue;

          const { navList, items, anchor } = navInfo;
          const isEn = detectAppLang() === 'en';
          // 네이티브 탭의 비활성 스타일 클래스를 그대로 계승해 동일한 디자인으로 렌더링한다.
          const styleDonor = items.find(it => it.btn !== items[0].btn)?.btn || anchor.btn;

          const cuTabBtn = document.createElement('button');
          cuTabBtn.type = 'button';
          cuTabBtn.className = styleDonor.className || '';
          cuTabBtn.setAttribute('data-ag-cu-settings-tab', '1');
          cuTabBtn.setAttribute('data-ag-ko-skip', '1');
          cuTabBtn.setAttribute('aria-selected', 'false');
          cuTabBtn.setAttribute('data-active', 'false');
          cuTabBtn.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;text-align:left;cursor:pointer;';

          const iconSpan = document.createElement('span');
          iconSpan.setAttribute('aria-hidden', 'true');
          iconSpan.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex-shrink:0;font-size:13px;line-height:1;';
          iconSpan.textContent = '🖥';
          const labelSpan = document.createElement('span');
          labelSpan.textContent = isEn ? 'Computer Use' : '컴퓨터 사용';
          cuTabBtn.append(iconSpan, labelSpan);

          cuTabBtn.addEventListener('click', ev => {
            ev.preventDefault();
            ev.stopPropagation();
            activateCuSettingsTab(dialog, navList, cuTabBtn);
          });

          // 브라우저(Browser) 탭 바로 아래에 1회만 삽입
          let insertNode = cuTabBtn;
          if (anchor.itemEl !== anchor.btn) {
            const wrap = document.createElement(anchor.itemEl.tagName.toLowerCase());
            wrap.className = anchor.itemEl.className || '';
            wrap.setAttribute('data-ag-ko-skip', '1');
            wrap.appendChild(cuTabBtn);
            insertNode = wrap;
          }
          navList.insertBefore(insertNode, anchor.itemEl.nextSibling);

          if (dialog.getAttribute('data-ag-cu-wired') !== '1') {
            dialog.setAttribute('data-ag-cu-wired', '1');
            navList.addEventListener('click', ev => {
              const targetBtn = ev?.target?.closest ? ev.target.closest('button, a, [role="tab"], [role="button"]') : null;
              if (!targetBtn || targetBtn === cuTabBtn || targetBtn.getAttribute('data-ag-cu-settings-tab') === '1') return;
              if (dialog.getAttribute('data-ag-cu-tab-active') === '1') {
                deactivateCuSettingsTab(dialog);
              }
            }, true);
            dialog.addEventListener('input', ev => {
              const t = ev?.target;
              if (!t || (t.closest && t.closest('[data-ag-cu-settings-panel="1"]'))) return;
              if (dialog.getAttribute('data-ag-cu-tab-active') === '1') {
                deactivateCuSettingsTab(dialog);
              }
            }, true);
          }
        }
      } catch {}
    }

    function styleSidebar(forceRebuild) {
      injectStyles();
      scanDomControlTowersAndSanitize();
      renderControlTowerGroup(Boolean(forceRebuild));
      hideControlTowerSystemBubbles();
      injectComputerUseSettingToggle();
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

    async function refreshProjects(syncActive = true) {
      try {
        const res = await ipc.invoke('ag-ko-proj-list');
        projectsMap = res?.projects || {};
        childIdsSet = new Set(res?.childIds || []);
        localCascadeIdsSet = Array.isArray(res?.localCascadeIds) ? new Set(res.localCascadeIds) : null;
        liveStatusesMap = (res && res.liveStatuses && typeof res.liveStatuses === 'object') ? res.liveStatuses : {};
        styleSidebar();
        if (syncActive) checkActiveConversation(false);
      } catch {}
    }

    async function refreshThreads() {
      const reqProjId = activeProjectId;
      if (!reqProjId || !projectsMap[reqProjId] || isRemoteProjectEntry(reqProjId)) return;
      try {
        const res = await ipc.invoke('ag-ko-proj-list-threads', { projectConvId: reqProjId, lang: detectAppLang() });
        if (reqProjId !== activeProjectId) return;
        const nextList = (Array.isArray(res?.threads) ? res.threads : []).filter(t => !isThreadStale(t));
        threadsCacheByProj[reqProjId] = nextList;
        for (const t of nextList) {
          if (t && t.id) childIdsSet.add(t.id);
        }
        const sigOf = list => list.map(t => `${t.id}:${t.runState}:${t.title}:${t.focus || ''}:${(t.steps || []).map(s => `${s.status}:${s.title}`).join(',')}`).join('|');
        const prevSig = sigOf(threadsList);
        const nextSig = sigOf(nextList);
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
        applyActiveProjectTransition(nextProjId);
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

    document.addEventListener('focusin', ev => {
      if (ev && ev.target && ev.target.tagName === 'INPUT') {
        guardRenameInput(ev.target);
      }
    }, true);
    document.addEventListener('click', () => {
      if (dropdownOpen) {
        dropdownOpen = false;
        renderDropdown();
        syncThreadView();
      }
    });
    function resolveThreadIdFromChatLink(linkEl, curProjId, threads) {
      if (!linkEl) return '';
      const pLow = String(curProjId || '').toLowerCase();
      const href = String(linkEl.getAttribute?.('href') || '').trim();
      const lowerHref = href.toLowerCase();
      // 일반 외부 웹 링크나 로컬 file:// 링크는 절대 가로채지 않음
      if (/^file:/i.test(lowerHref)) return '';
      if (/^https?:\/\//i.test(lowerHref) && !/\/c\/[a-f0-9-]{36}/i.test(lowerHref)) return '';
      if (/^conversation:\/\//i.test(lowerHref) || /\/c\/[a-f0-9-]{36}/i.test(lowerHref)) {
        const m = UUID_RE.exec(href);
        if (m && m[1].toLowerCase() !== pLow) return m[1];
      }
      const attrId = String(linkEl.getAttribute?.('data-cascade-id') || linkEl.getAttribute?.('data-conversation-id') || '').trim();
      if (attrId && UUID_RE.test(attrId) && attrId.toLowerCase() !== pLow) return attrId;
      if (!href || href === '#' || /^javascript:/i.test(lowerHref) || /^conversation:/i.test(lowerHref)) {
        const txt = String(linkEl.textContent || '').replace(/^[\s∷•●·]+/, '').replace(/[\s>›»→]+$/, '').trim().toLowerCase();
        if (txt && txt.length >= 2 && Array.isArray(threads) && threads.length) {
          const exact = threads.find(t => String(t?.title || '').trim().toLowerCase() === txt);
          if (exact && exact.id) return exact.id;
          const partial = threads.filter(t => {
            const tt = String(t?.title || '').trim().toLowerCase();
            return tt && (tt.includes(txt) || txt.includes(tt));
          });
          if (partial.length === 1 && partial[0].id) return partial[0].id;
        }
      }
      return '';
    }

    function matchThreadForChecklistItem(itemText, isInProgress, threads) {
      if (!Array.isArray(threads) || !threads.length) return '';
      const STOP = new Set(['작업', '단계', '진행', '완료', '예정', '확인', '수정', '처리', '구현', '테스트', '검증', '항목', 'step', 'task', 'done', 'pending']);
      const rawTokens = String(itemText || '').toLowerCase().match(/[가-힣a-z0-9_]{2,}/g) || [];
      const tokens = [];
      const seenTok = new Set();
      for (const tk of rawTokens) {
        if (STOP.has(tk) || seenTok.has(tk)) continue;
        seenTok.add(tk);
        tokens.push(tk);
      }
      const isRun = t => isThreadRunning(t);

      let bestId = '';
      let bestScore = 0;
      let bestRunning = false;
      for (const t of threads) {
        if (!t || !t.id) continue;
        const titleCorpus = `${t.title || ''} ${t.role || ''}`.toLowerCase();
        const actCorpus = String(t.activeAction || t.focus || '').toLowerCase();
        const stepCorpus = Array.isArray(t.steps)
          ? t.steps.map(s => String(s?.label || s?.step || s?.title || s?.text || '')).join(' ').toLowerCase()
          : '';
        let score = 0;
        for (const tk of tokens) {
          const lenBonus = tk.length >= 4 ? 0.5 : 0;
          if (titleCorpus.includes(tk)) score += 3 + lenBonus;
          else if (actCorpus.includes(tk)) score += 2 + lenBonus;
          else if (stepCorpus.includes(tk)) score += 2 + lenBonus;
        }
        const run = isRun(t);
        if (score > bestScore || (score > 0 && score === bestScore && run && !bestRunning)) {
          bestScore = score;
          bestId = t.id;
          bestRunning = run;
        }
      }
      if (bestId && bestScore > 0) return bestId;
      const runningThread = threads.find(isRun);
      if (runningThread && runningThread.id && (isInProgress || runningThread)) return runningThread.id;
      return threads[0]?.id || '';
    }

    function extractChecklistItemFromTarget(target) {
      if (!target || !target.closest) return null;
      if (target.closest('a, button, input, textarea, select, [role="button"], [role="link"]')) return null;
      if (!target.closest('[data-testid="conversation-view"], [data-markdown-root]')) return null;
      const hasCssLoaderIcon = node => {
        if (!node) return false;
        if (node.querySelector && node.querySelector('[class*="animate-"], [class*="spin"], [class*="pulse"], [class*="loader"], [class*="spinner"], [class*="dot"]')) {
          return true;
        }
        const first = node.children && node.children[0];
        if (first && !String(first.textContent || '').trim() && first.children && first.children.length >= 2) {
          return true;
        }
        return false;
      };
      let el = target.nodeType === 1 ? target : target.parentElement;
      for (let depth = 0; el && depth < 5; depth++, el = el.parentElement) {
        if (el.matches && el.matches('[data-testid="conversation-view"], [data-markdown-root], body')) break;
        const svgs = el.querySelectorAll ? el.querySelectorAll('svg') : [];
        const hasRowSvg = svgs.length >= 1 && svgs.length <= 2;
        const hasLoader = !hasRowSvg && hasCssLoaderIcon(el);
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 2 || txt.length > 180) continue;
        if (/^(?:작업\s*목록|Steps|\d+\s*questions?|질문\s*\d+|접기|펼치기)$/i.test(txt)) continue;
        const parent = el.parentElement;
        if (!parent || !parent.children) continue;
        let siblingSvgRows = 0;
        let totalChecklistSiblings = 0;
        for (let i = 0; i < parent.children.length; i++) {
          const sib = parent.children[i];
          const sibSvgs = sib.querySelectorAll ? sib.querySelectorAll('svg') : [];
          const sibTxt = String(sib.textContent || '').replace(/\s+/g, ' ').trim();
          if (sibTxt.length < 2 || sibTxt.length > 180) continue;
          const sibHasSvg = sibSvgs.length >= 1 && sibSvgs.length <= 2;
          if (sibHasSvg) {
            totalChecklistSiblings++;
            if (sib !== el) siblingSvgRows++;
          } else if (hasCssLoaderIcon(sib)) {
            totalChecklistSiblings++;
          }
        }
        const parentBox = parent.parentElement || parent;
        const boxTxt = String(parentBox.textContent || '').slice(0, 120);
        const looksLikeChecklist = hasRowSvg
          ? (totalChecklistSiblings >= 2 || /작업\s*목록|Steps|진행\s*중|예정/i.test(boxTxt) || el.tagName === 'LI')
          : (siblingSvgRows >= 1 && (hasLoader || (el.children && el.children.length >= 2)));
        if (!looksLikeChecklist) continue;
        const svg0 = svgs[0];
        const circles = svg0 && svg0.querySelectorAll ? svg0.querySelectorAll('circle').length : 0;
        const isInProgress = Boolean(
          !hasRowSvg
          || /진행\s*중|in\s*progress/i.test(txt)
          || hasCssLoaderIcon(el)
          || circles >= 3
        );
        return { el, text: txt, isInProgress };
      }
      return null;
    }

    document.addEventListener('pointerover', ev => {
      if (!activeProjectId || isRemoteTabActive() || !ev || !ev.target) return;
      if (ev.target.closest && ev.target.closest('#ag-ko-ct-group, #ag-ko-project-pane, #ag-proj-live-ticker, .ag-proj-modal-bg, [data-testid="agent-input-box"]')) return;
      const hit = extractChecklistItemFromTarget(ev.target);
      if (hit && hit.el && hit.el.style.cursor !== 'pointer') {
        hit.el.style.cursor = 'pointer';
      }
    }, true);

    document.addEventListener('click', ev => {
      if (!activeProjectId || isRemoteTabActive() || !ev || !ev.target || !ev.target.closest) return;
      if (ev.target.closest('#ag-ko-ct-group, #ag-ko-project-pane, #ag-proj-live-ticker, .ag-proj-modal-bg, [data-testid="agent-input-box"]')) return;
      if (!ev.target.closest('[data-testid="conversation-view"], [data-markdown-root]')) return;
      const link = ev.target.closest('a, button[data-cascade-id], [role="link"]');
      if (link) {
        const tid = resolveThreadIdFromChatLink(link, activeProjectId, threadsList);
        if (!tid) return;
        ev.preventDefault();
        ev.stopPropagation();
        paneCollapsed = false;
        activeTab = 'threads';
        selectedThreadId = tid;
        try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
        if (!threadsList.some(t => t && t.id === tid)) {
          const cleanLbl = String(link.textContent || '').replace(/^[\s∷•●·]+/, '').replace(/[\s>›»→]+$/, '').trim() || '스레드';
          threadsList = [{ id: tid, title: cleanLbl, runState: 'RUN_STATE_IDLE' }, ...threadsList];
          void refreshThreads();
        }
        renderPane();
        syncThreadView();
        return;
      }
      if (window.getSelection && String(window.getSelection()).trim()) return;
      const chk = extractChecklistItemFromTarget(ev.target);
      if (!chk) return;
      const matchedTid = matchThreadForChecklistItem(chk.text, chk.isInProgress, threadsList);
      if (!matchedTid) return;
      ev.preventDefault();
      ev.stopPropagation();
      paneCollapsed = false;
      activeTab = 'threads';
      selectedThreadId = matchedTid;
      try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
      renderPane();
      syncThreadView();
    }, true);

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
      let styleRaf = false;
      new MutationObserver(() => {
        if (styleRaf) return;
        styleRaf = true;
        requestAnimationFrame(() => {
          styleRaf = false;
          styleSidebar();
        });
      }).observe(document.documentElement, { childList: true, subtree: true });

      // 활성 로컬 CT 입력창에서 /compact 전송 감지 (Enter 또는 전송 버튼 클릭)
      document.addEventListener('keydown', ev => {
        if (!ev || ev.key !== 'Enter' || ev.shiftKey || ev.isComposing) return;
        if (!isActiveLocalProject()) return;
        const editor = findMainComposerEditor();
        if (!editor || !ev.target || !(ev.target === editor || (editor.contains && editor.contains(ev.target)))) return;
        if (COMPACT_CMD_RE.test(readMainComposerText(editor))) {
          notifyCompactSubmitted(activeProjectId);
        }
      }, true);

      document.addEventListener('click', ev => {
        if (!ev || !ev.target || !ev.target.closest || !isActiveLocalProject()) return;
        const sendBtn = ev.target.closest('[data-testid="agent-input-box"] button[type="submit"], [data-testid="agent-input-box"] button[aria-label*="Send" i], [data-testid="agent-input-box"] button[aria-label*="전송"]');
        if (!sendBtn) return;
        const editor = findMainComposerEditor();
        if (editor && COMPACT_CMD_RE.test(readMainComposerText(editor))) {
          notifyCompactSubmitted(activeProjectId);
        }
      }, true);

      // 활성 로컬 CT /compact 완료 감지 및 1회 기본 지침 자동 재주입 폴링 (500ms)
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (!isActiveLocalProject()) return;
        checkCompactAutoReinject();
      }, 500);

      // 주기적으로 컨트롤 타워 전체 실행 상태(6초) 및 현재 프로젝트 자식 스레드 상태(3초) 자동 갱신
      let pollTick = 0;
      setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        pollTick += 1;
        injectComputerUseSettingToggle();
        const remoteNow = isRemoteTabActive();
        if (remoteNow !== lastRemoteActive) {
          lastRemoteActive = remoteNow;
          renderPane();
        }
        if (pollTick % 2 === 0) {
          void refreshProjects(false);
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

    const LOCAL_IMG_LINK_RE = /(?:file:\/\/\/)?(?:[A-Za-z]:[\\/][^\s"'<>|)\]]+\.(?:png|jpe?g|webp|gif|bmp)|\/(?:Users|home|tmp|var)\/[^\s"'<>|)\]]+\.(?:png|jpe?g|webp|gif|bmp))/i;
    function extractLocalImagePathFromTarget(target) {
      if (!target || !target.closest) return '';
      if (target.closest('#ag-ko-ct-group, #ag-ko-local-img-modal')) return '';
      const link = target.closest('a[href], [data-href]');
      if (link) {
        const raw = String(link.getAttribute('href') || link.getAttribute('data-href') || '').trim();
        if (!raw || /^https?:\/\//i.test(raw) || /^conversation:\/\//i.test(raw)) return '';
        const m = LOCAL_IMG_LINK_RE.exec(raw);
        if (m) return m[0];
        return '';
      }
      const code = target.closest('code');
      if (code && !code.closest('pre')) {
        const txt = String(code.textContent || '').trim();
        if (!txt || /^https?:\/\//i.test(txt)) return '';
        const m = LOCAL_IMG_LINK_RE.exec(txt);
        if (m && m[0].length >= txt.length - 4) return m[0];
      }
      return '';
    }

    function openLocalImageLightbox(dataUrl, fileName, filePath, opts = {}) {
      const prev = document.getElementById('ag-ko-local-img-modal');
      if (prev) {
        if (typeof prev.__agClose === 'function') prev.__agClose();
        else prev.remove();
      }
      modalOpen = true;
      syncThreadView();
      try { window.dispatchEvent(new CustomEvent('ag-ko-modal-visibility', { detail: { open: true } })); } catch {}

      const bg = document.createElement('div');
      bg.id = 'ag-ko-local-img-modal';
      bg.setAttribute('data-ag-ko-skip', '1');
      bg.style.cssText = 'position:fixed;inset:0;z-index:2147483090;background:rgba(2,6,23,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:14px 18px;gap:10px;user-select:none;';

      const mkBtn = (text, opts = {}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        const bgCol = opts.bg || 'rgba(30,41,59,0.88)';
        const brCol = opts.border || 'rgba(148,163,184,0.35)';
        const fgCol = opts.color || '#e2e8f0';
        b.style.cssText = `padding:${opts.pad || '5px 10px'};border-radius:7px;border:1px solid ${brCol};background:${bgCol};color:${fgCol};font-size:12px;font-weight:${opts.bold ? '600' : '500'};cursor:pointer;white-space:nowrap;`;
        return b;
      };

      const hdr = document.createElement('div');
      hdr.style.cssText = 'width:min(94vw,1080px);display:flex;align-items:center;justify-content:space-between;gap:8px;color:#f1f5f9;font-size:13px;font-weight:600;flex-wrap:wrap;';
      const titleEl = document.createElement('span');
      titleEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:120px;flex:1;';
      titleEl.textContent = fileName || '이미지 미리보기';
      titleEl.title = filePath || fileName || '';

      const acts = document.createElement('div');
      acts.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0;';

      const zoomOutBtn = mkBtn('-', { pad: '5px 9px', bold: true });
      zoomOutBtn.title = '축소';
      const zoomResetBtn = mkBtn('100%', { pad: '5px 9px' });
      zoomResetBtn.title = '원래 크기(100%)';
      const zoomInBtn = mkBtn('+', { pad: '5px 9px', bold: true });
      zoomInBtn.title = '확대';

      const markupToggleBtn = mkBtn('마크업', { border: 'rgba(129,140,248,0.45)', bg: 'rgba(79,70,229,0.2)', color: '#c7d2fe', bold: true });
      const copyImgBtn = mkBtn('클립보드 복사', { border: 'rgba(52,211,153,0.45)', bg: 'rgba(16,185,129,0.18)', color: '#a7f3d0', bold: true });
      const savePngBtn = mkBtn('PNG 저장', { border: 'rgba(96,165,250,0.45)', bg: 'rgba(59,130,246,0.18)', color: '#bfdbfe' });

      const copyPathBtn = mkBtn('경로 복사');
      copyPathBtn.addEventListener('click', () => {
        if (!filePath) return;
        navigator.clipboard?.writeText(filePath).then(() => {
          copyPathBtn.textContent = '복사됨 ✓';
          setTimeout(() => { copyPathBtn.textContent = '경로 복사'; }, 1500);
        }).catch(() => {});
      });

      const revealBtn = mkBtn('폴더 열기', { border: 'rgba(96,165,250,0.45)', bg: 'rgba(59,130,246,0.2)', color: '#93c5fd' });
      revealBtn.addEventListener('click', () => {
        if (filePath) ipc.invoke('ag-ko-reveal-local-image', { path: filePath }).catch(() => {});
      });
      if (!filePath) {
        copyPathBtn.style.display = 'none';
        revealBtn.style.display = 'none';
      }

      const applyBtn = typeof opts.onApply === 'function'
        ? mkBtn('적용', { border: 'rgba(52,211,153,0.7)', bg: '#059669', color: '#ffffff', bold: true, pad: '5px 14px' })
        : null;
      const statusMsgEl = document.createElement('span');
      statusMsgEl.style.cssText = 'display:none;font-size:12px;color:#fca5a5;font-weight:500;white-space:nowrap;';
      const showApplyError = (msg) => {
        statusMsgEl.textContent = msg || '적용 실패 — 클립보드 복사를 이용해 주세요.';
        statusMsgEl.style.display = 'inline';
        setTimeout(() => { statusMsgEl.style.display = 'none'; }, 4000);
      };

      const closeBtn = mkBtn('닫기', { bg: 'rgba(30,41,59,0.95)', color: '#f8fafc', pad: '5px 12px' });

      if (typeof dataUrl === 'string' && dataUrl.startsWith('blob:')) {
        retainLightboxBlobUrl(dataUrl);
      }

      // 마크업 도구 바 (마크업 모드 ON 시 표시)
      const markupBar = document.createElement('div');
      markupBar.style.cssText = 'display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;border-radius:10px;background:rgba(15,23,42,0.92);border:1px solid rgba(148,163,184,0.24);';

      const COLORS = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ffffff'];
      const WIDTHS = [
        { label: '얇게', ratio: 0.0035 },
        { label: '중간', ratio: 0.007 },
        { label: '굵게', ratio: 0.013 },
      ];
      let activeColor = COLORS[0];
      let activeWidthRatio = WIDTHS[1].ratio;
      const colorBtns = [];
      const widthBtns = [];

      const syncToolActive = () => {
        for (const item of colorBtns) {
          item.el.style.outline = item.hex === activeColor ? '2px solid #e2e8f0' : 'none';
          item.el.style.outlineOffset = '2px';
        }
        for (const item of widthBtns) {
          const on = item.ratio === activeWidthRatio;
          item.el.style.background = on ? 'rgba(99,102,241,0.38)' : 'rgba(30,41,59,0.85)';
          item.el.style.borderColor = on ? 'rgba(165,180,252,0.75)' : 'rgba(148,163,184,0.3)';
          item.el.style.color = on ? '#ffffff' : '#cbd5e1';
        }
      };

      for (const hex of COLORS) {
        const cb = document.createElement('button');
        cb.type = 'button';
        cb.setAttribute('aria-label', `색상 ${hex}`);
        cb.style.cssText = `width:20px;height:20px;border-radius:50%;border:1px solid rgba(255,255,255,0.4);background:${hex};cursor:pointer;padding:0;`;
        cb.addEventListener('click', () => { activeColor = hex; syncToolActive(); });
        colorBtns.push({ hex, el: cb });
        markupBar.appendChild(cb);
      }

      const sep1 = document.createElement('span');
      sep1.style.cssText = 'width:1px;height:16px;background:rgba(148,163,184,0.25);';
      markupBar.appendChild(sep1);

      for (const w of WIDTHS) {
        const wb = mkBtn(w.label, { pad: '3px 8px' });
        wb.addEventListener('click', () => { activeWidthRatio = w.ratio; syncToolActive(); });
        widthBtns.push({ ratio: w.ratio, el: wb });
        markupBar.appendChild(wb);
      }

      const sep2 = document.createElement('span');
      sep2.style.cssText = 'width:1px;height:16px;background:rgba(148,163,184,0.25);';
      markupBar.appendChild(sep2);

      const createHistoryIconBtn = (kind, label) => {
        const b = mkBtn('', { pad: '4px 7px' });
        b.setAttribute('aria-label', label);
        b.title = label;
        b.style.display = 'inline-flex';
        b.style.alignItems = 'center';
        b.style.justifyContent = 'center';
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('width', '15');
        svg.setAttribute('height', '15');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const paths = kind === 'undo'
          ? ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11']
          : ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'];
        for (const d of paths) {
          const p = document.createElementNS(svgNS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
        b.appendChild(svg);
        return b;
      };
      const undoBtn = createHistoryIconBtn('undo', '실행 취소 (Ctrl+Z)');
      const redoBtn = createHistoryIconBtn('redo', '다시 실행 (Ctrl+Y)');
      const clearBtn = mkBtn('초기화', { pad: '3px 8px', border: 'rgba(248,113,113,0.4)', color: '#fca5a5' });
      markupBar.append(undoBtn, redoBtn, clearBtn);
      syncToolActive();

      // 뷰포트 & 고해상도 이중 레이어 (<img> + 투명 <canvas>)
      const viewport = document.createElement('div');
      viewport.style.cssText = 'position:relative;flex:1 1 auto;width:min(94vw,1160px);max-height:78vh;min-height:240px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:10px;background:#020617;border:1px solid rgba(148,163,184,0.18);touch-action:none;';

      const stage = document.createElement('div');
      stage.style.cssText = 'position:relative;display:inline-flex;align-items:center;justify-content:center;transform-origin:center center;will-change:transform;';

      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = fileName || '이미지 미리보기';
      img.draggable = false;
      img.style.cssText = 'display:block;max-width:90vw;max-height:74vh;object-fit:contain;pointer-events:none;user-select:none;';

      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;';
      stage.append(img, canvas);
      viewport.appendChild(stage);

      let scale = 1.0;
      let panX = 0;
      let panY = 0;
      let markupMode = false;
      let isPanning = false;
      let panStartX = 0;
      let panStartY = 0;
      let panOriginX = 0;
      let panOriginY = 0;
      let isDrawing = false;
      let curStroke = null;
      const strokes = [];
      const redoStack = [];
      const syncHistoryButtons = () => {
        const canUndo = strokes.length > 0;
        const canRedo = redoStack.length > 0;
        undoBtn.disabled = !canUndo;
        undoBtn.style.opacity = canUndo ? '1' : '0.38';
        undoBtn.style.cursor = canUndo ? 'pointer' : 'not-allowed';
        redoBtn.disabled = !canRedo;
        redoBtn.style.opacity = canRedo ? '1' : '0.38';
        redoBtn.style.cursor = canRedo ? 'pointer' : 'not-allowed';
      };
      syncHistoryButtons();

      const clampScale = s => Math.max(0.5, Math.min(4.0, Math.round(s * 100) / 100));
      const syncTransform = () => {
        if (scale <= 1.0) { panX = 0; panY = 0; }
        stage.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
        zoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
        viewport.style.cursor = markupMode ? 'crosshair' : (scale > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default');
      };

      const redrawStrokes = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx || !canvas.width || !canvas.height) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const baseDim = Math.min(canvas.width, canvas.height);
        for (const st of strokes) {
          if (!st || !st.points || !st.points.length) continue;
          ctx.save();
          ctx.strokeStyle = st.color;
          ctx.fillStyle = st.color;
          ctx.lineWidth = Math.max(2, Math.round(baseDim * st.widthRatio));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          if (st.points.length === 1) {
            ctx.beginPath();
            ctx.arc(st.points[0].x, st.points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(st.points[0].x, st.points[0].y);
            for (let i = 1; i < st.points.length; i++) {
              ctx.lineTo(st.points[i].x, st.points[i].y);
            }
            ctx.stroke();
          }
          ctx.restore();
        }
      };

      const initCanvasSize = () => {
        if (!img.naturalWidth || !img.naturalHeight) return;
        if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          redrawStrokes();
        }
      };
      img.addEventListener('load', initCanvasSize);
      if (img.complete && img.naturalWidth > 0) initCanvasSize();

      const toCanvasPoint = ev => {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height || !canvas.width || !canvas.height) return null;
        return {
          x: (ev.clientX - rect.left) * (canvas.width / rect.width),
          y: (ev.clientY - rect.top) * (canvas.height / rect.height),
        };
      };

      const setMarkupMode = on => {
        markupMode = Boolean(on);
        markupBar.style.display = markupMode ? 'flex' : 'none';
        canvas.style.pointerEvents = markupMode ? 'auto' : 'none';
        markupToggleBtn.style.background = markupMode ? '#4f46e5' : 'rgba(79,70,229,0.2)';
        markupToggleBtn.style.color = markupMode ? '#ffffff' : '#c7d2fe';
        syncTransform();
      };
      markupToggleBtn.addEventListener('click', () => setMarkupMode(!markupMode));

      zoomOutBtn.addEventListener('click', () => { scale = clampScale(scale - 0.25); syncTransform(); });
      zoomInBtn.addEventListener('click', () => { scale = clampScale(scale + 0.25); syncTransform(); });
      zoomResetBtn.addEventListener('click', () => { scale = 1.0; panX = 0; panY = 0; syncTransform(); });

      viewport.addEventListener('wheel', ev => {
        ev.preventDefault();
        const delta = ev.deltaY < 0 ? 0.15 : -0.15;
        scale = clampScale(scale + delta);
        syncTransform();
      }, { passive: false });

      canvas.addEventListener('pointerdown', ev => {
        if (!markupMode || ev.button !== 0) return;
        initCanvasSize();
        const pt = toCanvasPoint(ev);
        if (!pt) return;
        ev.preventDefault();
        ev.stopPropagation();
        isDrawing = true;
        redoStack.length = 0;
        curStroke = { color: activeColor, widthRatio: activeWidthRatio, points: [pt] };
        strokes.push(curStroke);
        redrawStrokes();
        syncHistoryButtons();
      });

      viewport.addEventListener('pointerdown', ev => {
        if (markupMode || scale <= 1.0 || ev.button !== 0) return;
        ev.preventDefault();
        isPanning = true;
        panStartX = ev.clientX;
        panStartY = ev.clientY;
        panOriginX = panX;
        panOriginY = panY;
        syncTransform();
      });

      const onWindowPointerMove = ev => {
        if (isDrawing && curStroke) {
          const pt = toCanvasPoint(ev);
          if (pt) {
            curStroke.points.push(pt);
            redrawStrokes();
          }
          return;
        }
        if (isPanning) {
          panX = panOriginX + (ev.clientX - panStartX);
          panY = panOriginY + (ev.clientY - panStartY);
          syncTransform();
        }
      };
      const onWindowPointerUp = () => {
        if (isDrawing) { isDrawing = false; curStroke = null; }
        if (isPanning) { isPanning = false; syncTransform(); }
      };
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerUp);

      const doUndo = () => {
        if (!strokes.length) return;
        const st = strokes.pop();
        if (st) redoStack.push(st);
        redrawStrokes();
        syncHistoryButtons();
      };
      const doRedo = () => {
        if (!redoStack.length) return;
        const st = redoStack.pop();
        if (st) strokes.push(st);
        redrawStrokes();
        syncHistoryButtons();
      };
      undoBtn.addEventListener('click', doUndo);
      redoBtn.addEventListener('click', doRedo);
      clearBtn.addEventListener('click', () => {
        if (!strokes.length && !redoStack.length) return;
        strokes.length = 0;
        redoStack.length = 0;
        redrawStrokes();
        syncHistoryButtons();
      });

      const buildCompositeCanvas = () => {
        const w = img.naturalWidth || canvas.width;
        const h = img.naturalHeight || canvas.height;
        if (!w || !h) return null;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = w;
        outCanvas.height = h;
        const octx = outCanvas.getContext('2d');
        if (!octx) return null;
        octx.drawImage(img, 0, 0, w, h);
        if (strokes.length && canvas.width && canvas.height) {
          octx.drawImage(canvas, 0, 0, w, h);
        }
        return outCanvas;
      };

      copyImgBtn.addEventListener('click', () => {
        const outCanvas = buildCompositeCanvas();
        if (!outCanvas || typeof outCanvas.toBlob !== 'function') return;
        outCanvas.toBlob(blob => {
          if (!blob || !navigator.clipboard || typeof ClipboardItem === 'undefined') return;
          navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(() => {
            copyImgBtn.textContent = '복사됨 ✓';
            setTimeout(() => { copyImgBtn.textContent = '클립보드 복사'; }, 1500);
          }).catch(() => {});
        }, 'image/png');
      });

      savePngBtn.addEventListener('click', () => {
        const outCanvas = buildCompositeCanvas();
        if (!outCanvas) return;
        try {
          const pngUrl = outCanvas.toDataURL('image/png');
          const a = document.createElement('a');
          const base = String(fileName || 'image').replace(/\.[^.]+$/, '');
          a.href = pngUrl;
          a.download = `${base}${strokes.length ? '_markup' : ''}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } catch {}
      });

      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerUp);
        bg.remove();
        if (typeof dataUrl === 'string' && dataUrl.startsWith('blob:')) {
          releaseLightboxBlobUrl(dataUrl);
        }
        modalOpen = false;
        syncThreadView();
        try { window.dispatchEvent(new CustomEvent('ag-ko-modal-visibility', { detail: { open: false } })); } catch {}
      };
      bg.__agClose = close;

      const onKey = ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
        else if (markupMode && (ev.ctrlKey || ev.metaKey)) {
          const k = ev.key.toLowerCase();
          if (k === 'y' || (k === 'z' && ev.shiftKey)) {
            ev.preventDefault();
            doRedo();
          } else if (k === 'z') {
            ev.preventDefault();
            doUndo();
          }
        }
      };
      if (applyBtn && typeof opts.onApply === 'function') {
        const restoreApplyBtn = (errMsg) => {
          applyBtn.disabled = false;
          applyBtn.textContent = '적용';
          if (errMsg) showApplyError(errMsg);
        };
        applyBtn.addEventListener('click', () => {
          if (applyBtn.disabled) return;
          applyBtn.disabled = true;
          applyBtn.textContent = '적용 중…';
          try {
            const outCanvas = buildCompositeCanvas();
            if (!outCanvas || typeof outCanvas.toBlob !== 'function') {
              restoreApplyBtn('이미지 합성에 실패했습니다.');
              return;
            }
            outCanvas.toBlob(blob => {
              if (!blob) {
                restoreApplyBtn('PNG 생성에 실패했습니다.');
                return;
              }
              try {
                const base = String(fileName || 'image').replace(/\.[^.]+$/, '') || 'image';
                const newFile = new File([blob], `${base}_markup.png`, { type: 'image/png' });
                Promise.resolve(opts.onApply(newFile)).then(res => {
                  const ok = typeof res === 'object' && res !== null ? res.ok : (res !== false);
                  if (ok) {
                    if (res && res.warning) {
                      statusMsgEl.style.color = '#fde68a';
                      statusMsgEl.textContent = res.warning;
                      statusMsgEl.style.display = 'inline';
                      applyBtn.textContent = '첨부됨';
                      setTimeout(() => { close(); }, 1800);
                    } else {
                      close();
                    }
                  } else {
                    statusMsgEl.style.color = '#fca5a5';
                    const errTxt = (res && res.error) ? res.error : '자동 재첨부에 실패했습니다. 클립보드 복사를 이용해 주세요.';
                    restoreApplyBtn(errTxt);
                  }
                }).catch(() => {
                  restoreApplyBtn('자동 재첨부 중 오류가 발생했습니다.');
                });
              } catch {
                restoreApplyBtn('파일 생성에 실패했습니다.');
              }
            }, 'image/png');
          } catch {
            restoreApplyBtn('이미지 보안 제한으로 적용할 수 없습니다. 클립보드 복사를 이용해 주세요.');
          }
        });
      }

      closeBtn.addEventListener('click', close);
      bg.addEventListener('click', ev => { if (ev.target === bg) close(); });
      window.addEventListener('keydown', onKey, true);

      if (applyBtn) {
        acts.append(statusMsgEl, zoomOutBtn, zoomResetBtn, zoomInBtn, markupToggleBtn, applyBtn, copyImgBtn, savePngBtn, copyPathBtn, revealBtn, closeBtn);
      } else {
        acts.append(zoomOutBtn, zoomResetBtn, zoomInBtn, markupToggleBtn, copyImgBtn, savePngBtn, copyPathBtn, revealBtn, closeBtn);
      }
      hdr.append(titleEl, acts);
      bg.append(hdr, markupBar, viewport);
      document.body.appendChild(bg);
      if (opts && opts.initialMarkup) {
        setMarkupMode(true);
      } else {
        syncTransform();
      }
    }

    // ==== PC 로컬 첨부 원본 이미지 캡처 (컴포저 스코프 + LRU + 활성 blob 보호) & 썸네일/채팅 이미지 마크업 진입 ====
    const MAX_CAPTURED_ORIGINALS = 24;
    const capturedOriginals = []; // { url, name, ts }
    const activeLightboxBlobRefCount = new Map(); // blobUrl -> count
    const pendingRevokeBlobUrls = new Set();

    function retainLightboxBlobUrl(url) {
      if (!url) return;
      activeLightboxBlobRefCount.set(url, (activeLightboxBlobRefCount.get(url) || 0) + 1);
    }

    function releaseLightboxBlobUrl(url) {
      if (!url) return;
      const next = (activeLightboxBlobRefCount.get(url) || 0) - 1;
      if (next > 0) {
        activeLightboxBlobRefCount.set(url, next);
      } else {
        activeLightboxBlobRefCount.delete(url);
        if (pendingRevokeBlobUrls.has(url)) {
          pendingRevokeBlobUrls.delete(url);
          try { URL.revokeObjectURL(url); } catch {}
        }
      }
    }

    function captureOriginalFile(file) {
      if (!file || typeof file.type !== 'string' || !file.type.startsWith('image/')) return null;
      try {
        const objUrl = URL.createObjectURL(file);
        const entry = {
          url: objUrl,
          name: String(file.name || 'image.png'),
          ts: Date.now(),
        };
        capturedOriginals.push(entry);
        while (capturedOriginals.length > MAX_CAPTURED_ORIGINALS) {
          const evictIdx = capturedOriginals.findIndex(e => (activeLightboxBlobRefCount.get(e.url) || 0) === 0);
          if (evictIdx < 0) break;
          const [evicted] = capturedOriginals.splice(evictIdx, 1);
          if (evicted && evicted.url) {
            if ((activeLightboxBlobRefCount.get(evicted.url) || 0) > 0) {
              pendingRevokeBlobUrls.add(evicted.url);
            } else {
              try { URL.revokeObjectURL(evicted.url); } catch {}
            }
          }
        }
        setTimeout(() => { bindRecentComposerThumbnails(); }, 120);
        return entry;
      } catch {
        return null;
      }
    }

    function captureFileList(files) {
      if (!files || !files.length) return;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f && typeof f.type === 'string' && f.type.startsWith('image/')) {
          captureOriginalFile(f);
        }
      }
    }

    document.addEventListener('paste', ev => {
      try {
        if (!findComposerRoot(ev.target) && !findComposerRoot(document.activeElement)) return;
        const dt = ev.clipboardData;
        if (!dt) return;
        if (dt.files && dt.files.length) {
          captureFileList(dt.files);
          return;
        }
        if (dt.items && dt.items.length) {
          for (let i = 0; i < dt.items.length; i++) {
            const it = dt.items[i];
            if (it && it.kind === 'file' && typeof it.type === 'string' && it.type.startsWith('image/')) {
              const f = it.getAsFile();
              if (f) captureOriginalFile(f);
            }
          }
        }
      } catch {}
    }, true);

    document.addEventListener('drop', ev => {
      try {
        if (!findComposerRoot(ev.target)) return;
        if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
          captureFileList(ev.dataTransfer.files);
        }
      } catch {}
    }, true);

    document.addEventListener('change', ev => {
      try {
        const t = ev.target;
        if (!t || t.tagName !== 'INPUT' || t.type !== 'file' || !t.files || !t.files.length) return;
        const inComposer = Boolean(findComposerRoot(t) || (t.closest && t.closest('[data-testid*="composer"], [data-testid*="input"]')));
        if (!inComposer) return;
        captureFileList(t.files);
      } catch {}
    }, true);

    function findComposerRoot(el) {
      if (!el || !el.closest) return null;
      const direct = el.closest('[data-testid="agent-input-box"], [data-testid="composer"]');
      if (direct) return direct;
      if (el.closest('[data-testid="conversation-view"], [data-testid="agent-response"], [data-testid="user-message-bubble"]')) {
        return null;
      }
      let cur = el.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        if (cur.querySelector && cur.querySelector('[contenteditable="true"], textarea')) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    function bindRecentComposerThumbnails() {
      if (!capturedOriginals.length) return;
      try {
        const latest = capturedOriginals[capturedOriginals.length - 1];
        if (!latest || (Date.now() - latest.ts) > 3000) return;
        const roots = document.querySelectorAll('[data-testid="agent-input-box"], [data-testid="composer"]');
        for (const root of roots) {
          const imgs = root.querySelectorAll('img');
          const unbound = [...imgs].filter(im => !im.dataset.agOrigUrl && !im.closest('[data-testid*="avatar"], [class*="avatar"]'));
          if (unbound.length === 1) {
            unbound[0].dataset.agOrigUrl = latest.url;
            unbound[0].dataset.agOrigName = latest.name;
          }
        }
      } catch {}
    }

    function resolveHighResSrcForThumb(imgEl) {
      const fallbackSrc = imgEl.currentSrc || imgEl.src || '';
      const fallbackName = imgEl.alt || imgEl.title || '첨부 이미지';
      // (a) 컴포저에 방금(<=3000ms) 추가된 미바인딩 썸네일에 바인딩된 원본 URL
      const boundUrl = imgEl.dataset?.agOrigUrl || '';
      if (boundUrl) {
        const hit = capturedOriginals.find(e => e.url === boundUrl);
        if (hit) return { src: hit.url, name: hit.name || fallbackName };
      }
      // (b) 정확한 파일명 일치만 허용 (추측 매핑 금지)
      const altLower = String(imgEl.alt || imgEl.title || '').trim().toLowerCase();
      if (altLower) {
        for (let i = capturedOriginals.length - 1; i >= 0; i--) {
          if (capturedOriginals[i].name.toLowerCase() === altLower) {
            return { src: capturedOriginals[i].url, name: capturedOriginals[i].name };
          }
        }
      }
      return { src: fallbackSrc, name: fallbackName };
    }

    function isDeleteButtonClick(target) {
      if (!target || !target.closest) return false;
      const btn = target.closest('button, [role="button"]');
      if (!btn) return false;
      // 1) 명시적 삭제 속성(aria-label/title)이 있으면 내부 <img> 유무와 무관하게 삭제 버튼으로 판정
      const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`.trim();
      if (/remove|delete|close|삭제|제거|닫기/i.test(label)) return true;
      // 2) 명시적 삭제 속성이 없고 <img>를 감싸는 버튼이면 썸네일 버튼(<button><img/></button>)
      if (btn.querySelector && btn.querySelector('img')) return false;
      const txt = String(btn.textContent || '').trim();
      if (/^[×✕xX]$/.test(txt)) return true;
      return false;
    }

    function findRemoveButtonForThumb(imgEl, composerRoot) {
      let cur = imgEl ? imgEl.parentElement : null;
      for (let depth = 0; depth < 4 && cur && cur !== composerRoot && cur !== document.body; depth++) {
        // 다른 첨부 썸네일이 섞이는 상위 컨테이너 진입 금지 (단일 칩만 허용)
        const imgCount = cur.querySelectorAll ? cur.querySelectorAll('img').length : 0;
        if (imgCount !== 1) break;
        const btns = cur.querySelectorAll ? cur.querySelectorAll('button, [role="button"]') : [];
        for (const b of btns) {
          if (b.contains(imgEl)) continue;
          if (b.querySelector && b.querySelector('img')) continue;
          if (isDeleteButtonClick(b)) return b;
          const rect = b.getBoundingClientRect ? b.getBoundingClientRect() : { width: 99, height: 99 };
          if (b.querySelector && b.querySelector('svg') && rect.width > 0 && rect.width <= 28 && rect.height > 0 && rect.height <= 28) {
            return b;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    }

    function isSvgImageSrc(src) {
      const s = String(src || '').trim();
      if (!s) return true;
      return /^data:image\/svg(?:\+xml)?[;,]/i.test(s) || /\.svg(?:[?#]|$)/i.test(s);
    }

    function isAllowedAttachmentSrc(src) {
      const s = String(src || '').trim();
      if (!s || isSvgImageSrc(s)) return false;
      return /^(?:blob:|data:image\/(?!svg)|file:|https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/|agy-media:|ag-media:)/i.test(s) || /\/ag-media\//i.test(s);
    }

    function isUiActionButtonWithText(imgEl) {
      const btn = imgEl && imgEl.closest && imgEl.closest('button, [role="button"]');
      if (!btn) return false;
      try {
        if (btn.getAttribute && (btn.getAttribute('aria-haspopup') || btn.getAttribute('aria-expanded') !== null)) {
          return true;
        }
        if (btn.hasAttribute && (btn.hasAttribute('aria-haspopup') || btn.hasAttribute('aria-expanded'))) {
          return true;
        }
        const label = String(btn.textContent || '').replace(/[\s×✕x]+/g, '').trim();
        if (label.length > 0) return true;
      } catch {}
      return false;
    }

    function isComposerAttachmentThumb(imgEl) {
      if (!imgEl || imgEl.tagName !== 'IMG') return false;
      const src = imgEl.currentSrc || imgEl.src || '';
      if (!isAllowedAttachmentSrc(src)) return false;
      if (imgEl.closest && imgEl.closest('#ag-ko-local-img-modal')) return false;
      if (imgEl.closest && imgEl.closest('[data-testid*="avatar"], [class*="avatar"]')) return false;
      // 모델 선택기·툴바·텍스트 포함 UI 버튼 내부 아이콘 <img> 제외
      if (isUiActionButtonWithText(imgEl)) return false;
      const composerRoot = findComposerRoot(imgEl);
      if (!composerRoot) return false;
      const rect = imgEl.getBoundingClientRect ? imgEl.getBoundingClientRect() : { width: 0, height: 0 };
      if (rect.width < 32 || rect.height < 32) return false;
      const nw = Number(imgEl.naturalWidth || 0);
      const nh = Number(imgEl.naturalHeight || 0);
      if (nw < 48 || nh < 48) return false;
      return true;
    }

    function isChatContentImage(imgEl) {
      if (!imgEl || imgEl.tagName !== 'IMG') return false;
      const src = imgEl.currentSrc || imgEl.src || '';
      if (!src || isSvgImageSrc(src)) return false;
      if (imgEl.closest && imgEl.closest('#ag-ko-local-img-modal')) return false;
      if (findComposerRoot(imgEl)) return false;
      // 채팅 대화 메시지 영역 내부로 한정 (단독 main 제외)
      const inChat = Boolean(imgEl.closest && imgEl.closest('[data-testid="conversation-view"], [data-testid="agent-response"], [data-testid="user-message-bubble"], [data-testid*="message"], .prose, .markdown-body'));
      if (!inChat) return false;
      // 사이드바·헤더·아바타·링크/버튼 내부 일반 인터랙티브 이미지 제외
      if (imgEl.closest && imgEl.closest('[data-testid*="avatar"], [class*="avatar"], nav, aside, header, [role="navigation"], [data-main-content-header="true"], [data-testid="title-menu-bar"], a, button, [role="button"]')) {
        return false;
      }
      const rect = imgEl.getBoundingClientRect ? imgEl.getBoundingClientRect() : { width: 0, height: 0 };
      if (rect.width <= 40 || rect.height <= 40) return false;
      const nw = Number(imgEl.naturalWidth || 0);
      const nh = Number(imgEl.naturalHeight || 0);
      if ((nw > 0 && nw < 48) || (nh > 0 && nh < 48)) return false;
      try {
        const br = getComputedStyle(imgEl).borderRadius || '';
        if ((br === '50%' || br === '9999px') && rect.width <= 64 && rect.height <= 64) return false;
      } catch {}
      return true;
    }

    function getComposerThumbList(root) {
      if (!root || !root.querySelectorAll) return [];
      return [...root.querySelectorAll('img')].filter(im => isComposerAttachmentThumb(im));
    }

    async function waitForNewComposerThumb(root, beforeCount, timeoutMs = 600) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() <= deadline) {
        const cur = getComposerThumbList(root);
        if (cur.length > beforeCount) {
          return true;
        }
        await new Promise(r => setTimeout(r, 30));
      }
      return false;
    }

    async function waitForThumbRemoved(root, origSrc, afterAttachCount, timeoutMs = 240) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() <= deadline) {
        const cur = getComposerThumbList(root);
        if (cur.length < afterAttachCount) return true;
        if (origSrc && !cur.some(im => (im.currentSrc || im.src || '') === origSrc)) return true;
        await new Promise(r => setTimeout(r, 30));
      }
      return false;
    }

    async function replaceAttachmentWithFile(imgEl, composerRoot, newFile) {
      if (!newFile) return { ok: false, error: '적용할 파일이 없습니다.' };
      const root = (composerRoot && composerRoot.isConnected)
        ? composerRoot
        : document.querySelector('[data-testid="agent-input-box"], [data-testid="composer"]');
      const editor = root?.querySelector('[contenteditable="true"], textarea')
        || document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"], [contenteditable="true"], textarea');

      const beforeCount = getComposerThumbList(root).length;
      const origSrc = imgEl ? (imgEl.currentSrc || imgEl.src || '') : '';
      captureOriginalFile(newFile);

      // 1) 먼저 paste로 새 마크업 PNG 첨부 시도 + 실제 DOM 썸네일 개수 증가 확인 (600ms)
      let added = false;
      if (editor && typeof DataTransfer !== 'undefined' && typeof ClipboardEvent !== 'undefined') {
        try {
          editor.focus();
          const dt = new DataTransfer();
          dt.items.add(newFile);
          const pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          editor.dispatchEvent(pasteEvt);
          added = await waitForNewComposerThumb(root, beforeCount, 600);
        } catch {}
      }

      // 2) paste로 새 썸네일이 늘지 않았으면 대상 컴포저 내부의 input[type="file"]만 폴백
      if (!added && typeof DataTransfer !== 'undefined' && root && root.querySelector) {
        const fileInput = root.querySelector('input[type="file"]');
        if (fileInput) {
          try {
            const dt = new DataTransfer();
            dt.items.add(newFile);
            fileInput.files = dt.files;
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            added = await waitForNewComposerThumb(root, beforeCount, 600);
          } catch {}
        }
      }

      // 3) 새 첨부가 실패했으면 기존 첨부를 절대 삭제하지 않음
      if (!added) {
        return { ok: false, error: '자동 재첨부에 실패했습니다. 클립보드 복사를 이용해 주세요.' };
      }

      // 4) 새 첨부가 확인된 뒤에만 기존 썸네일의 삭제 버튼 클릭 + 실제 제거 확인
      const afterAttachCount = getComposerThumbList(root).length;
      const removeBtn = findRemoveButtonForThumb(imgEl, root);
      let removed = false;
      if (removeBtn) {
        try { removeBtn.click(); } catch {}
        removed = await waitForThumbRemoved(root, origSrc, afterAttachCount, 240);
      }
      if (!removed) {
        return { ok: true, warning: '수정본이 첨부되었습니다. 기존 이미지는 X 버튼으로 삭제해 주세요.' };
      }
      return { ok: true };
    }

    document.addEventListener('click', ev => {
      if (ev.target && ev.target.closest && ev.target.closest('#ag-ko-local-img-modal')) return;
      const imgPath = extractLocalImagePathFromTarget(ev.target);
      if (imgPath) {
        ev.preventDefault();
        ev.stopPropagation();
        ipc.invoke('ag-ko-read-local-image', { path: imgPath }).then(res => {
          if (res && res.ok && res.dataUrl) {
            openLocalImageLightbox(res.dataUrl, res.fileName || '이미지 미리보기', res.path || imgPath);
          }
        }).catch(() => {});
        return;
      }

      // 실제 삭제(×) 버튼 클릭은 그대로 통과
      if (isDeleteButtonClick(ev.target)) return;

      // 입력창 첨부 썸네일 <img> 또는 이미지 전용 <button><img/></button> 클릭 → 마크업 모드 즉시 진입
      let thumbImg = null;
      if (ev.target && ev.target.tagName === 'IMG') {
        thumbImg = ev.target;
      } else if (ev.target && ev.target.closest) {
        const wrapBtn = ev.target.closest('button, [role="button"]');
        if (wrapBtn) {
          const innerImgs = wrapBtn.querySelectorAll ? wrapBtn.querySelectorAll('img') : [];
          if (innerImgs.length === 1 && !isUiActionButtonWithText(innerImgs[0])) {
            thumbImg = innerImgs[0];
          }
        }
      }

      if (thumbImg && isComposerAttachmentThumb(thumbImg)) {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        const composerRoot = findComposerRoot(thumbImg);
        const resolved = resolveHighResSrcForThumb(thumbImg);
        if (!resolved.src) return;
        openLocalImageLightbox(resolved.src, resolved.name, '', {
          initialMarkup: true,
          onApply: (newFile) => replaceAttachmentWithFile(thumbImg, composerRoot, newFile),
        });
        return;
      }

      // 채팅 본문 일반 이미지 <img> 클릭 → 줌·마크업 라이트박스
      if (ev.target && ev.target.tagName === 'IMG' && isChatContentImage(ev.target)) {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        const src = ev.target.currentSrc || ev.target.src || '';
        if (!src) return;
        openLocalImageLightbox(src, ev.target.alt || ev.target.title || '이미지 미리보기', '', {
          initialMarkup: false,
        });
      }
    }, true);

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] project_mode failed', e); } catch {}
  }
})();
