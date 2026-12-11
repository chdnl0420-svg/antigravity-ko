;/* ==== Antigravity PC 원격: 서버리스 [CT] 태그 기반 컨트롤 타워 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!window.__agKoRemotePreload) return;
    if (/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname)) return;
    if (window.__agKoRemoteProjectModeInstalled) return;
    window.__agKoRemoteProjectModeInstalled = true;

    const UUID_RE = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i;
    const CT_TAG_RE = /^(\[CT(?:-(?:보관|ARCHIVED))?\]\s*)/i;
    const CT_ARCHIVED_RE = /^\[CT-(?:보관|ARCHIVED)\]\s*/i;
    const REL_TIME_EXACT_RE = /^(?:방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const REL_TIME_TAIL_RE = /\s*(방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const CLOUD_DISCONNECTED_RE = /^(?:Remote Conversations|원격 대화|Connect|연결되지 않음|Not connected)$/i;

    let domProjects = {}; // id -> { id, title, timeText, archived, order }
    let activeProjectId = '';
    let archivedExpanded = false;
    let lastGroupSig = '';
    let isGroupPointerActive = false;
    let pointerUnlockTimer = null;

    function stripCtTag(s) {
      return String(s || '').replace(CT_TAG_RE, '').trim();
    }

    function splitTitleAndTime(rawText) {
      const cleaned = stripCtTag(rawText);
      const tm = REL_TIME_TAIL_RE.exec(cleaned);
      if (tm && tm.index > 0) {
        const title = cleaned.slice(0, tm.index).trim();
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
          const t = (n.nodeValue || '').trim();
          if (t) texts.push(t);
        }
      } catch {}
      const fullText = texts.length ? texts.join('') : (row.textContent || '').trim();
      const tagM = CT_TAG_RE.exec(fullText) || (texts[0] ? CT_TAG_RE.exec(texts[0]) : null);
      let timeText = '';
      let titleParts = texts.slice();
      if (titleParts.length >= 2 && REL_TIME_EXACT_RE.test(titleParts[titleParts.length - 1])) {
        timeText = titleParts.pop();
      }
      const joinedTitle = titleParts.length ? titleParts.join(' ') : fullText;
      const split = splitTitleAndTime(joinedTitle);
      return {
        tag: tagM ? tagM[1] : (row.dataset.agCtTag || ''),
        title: split.title || '컨트롤 타워',
        timeText: timeText || split.timeText || '',
      };
    }

    function unlockGroupPointer() {
      isGroupPointerActive = false;
      if (pointerUnlockTimer) { clearTimeout(pointerUnlockTimer); pointerUnlockTimer = null; }
    }

    function lockGroupPointer() {
      isGroupPointerActive = true;
      if (pointerUnlockTimer) clearTimeout(pointerUnlockTimer);
      pointerUnlockTimer = setTimeout(() => { isGroupPointerActive = false; pointerUnlockTimer = null; }, 1000);
    }

    function detectAppLang() {
      try {
        const docLang = String(document.documentElement?.lang || '').trim().toLowerCase();
        if (docLang.startsWith('en')) return 'en';
        if (docLang.startsWith('ko')) return 'ko';
      } catch {}
      try { if (window.__agKoApplied) return 'ko'; } catch {}
      try { return String(navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en'; } catch {}
      return 'ko';
    }

    function getCtLabels() {
      const isEn = detectAppLang() === 'en';
      return isEn
        ? { ct: 'Control Tower', archived: 'Archived', emptyAll: 'No Control Towers yet', emptyActive: 'No active Control Towers' }
        : { ct: '컨트롤 타워', archived: '보관됨', emptyAll: '생성된 컨트롤 타워가 없습니다', emptyActive: '활성 컨트롤 타워가 없습니다' };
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

    function isRemoteDisconnected() {
      try {
        const btns = document.querySelectorAll('button, [role="button"]');
        let sawCloudIdle = false;
        for (let i = 0; i < btns.length; i++) {
          const b = btns[i];
          const r = b.getBoundingClientRect();
          const inSwitcherZone = (r.bottom > window.innerHeight - 96 && r.left < 340) || (r.bottom > 0 && r.top < 140 && r.left < 280);
          if (!inSwitcherZone) continue;
          const t = String(b.textContent || '').replace(/^[\s•●·○◉☁]+/, '').replace(/[\s✓✔⌄∨v▾▼▽❯›⌵﹀^]+$/, '').trim();
          if (!t || t.length > 60) continue;
          if (CLOUD_DISCONNECTED_RE.test(t)) sawCloudIdle = true;
          else if (/[●•]/.test(String(b.textContent || ''))) return false;
        }
        return sawCloudIdle;
      } catch {}
      return false;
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
        setTimeout(() => { if (getCurrentConvId() !== convId) navigateSpa(); }, 120);
        return;
      }
      navigateSpa();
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
        if (ev.key === 'Escape') delete input.dataset.agCtPrefix;
        else if (ev.key === 'Enter') restorePrefix();
      }, true);
      input.addEventListener('blur', restorePrefix, true);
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

    function injectStyles() {
      if (document.getElementById('ag-ko-remote-proj-style')) return;
      const st = document.createElement('style');
      st.id = 'ag-ko-remote-proj-style';
      st.textContent = `
        #ag-rct-group {
          display: flex !important; flex-direction: column !important; gap: 4px !important; width: 100% !important;
          padding: 8px 8px 10px 8px !important; margin-bottom: 4px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; box-sizing: border-box !important;
          flex-shrink: 0 !important; max-height: 38vh !important; overflow-y: auto !important;
          position: relative !important; z-index: 2 !important; user-select: none !important; -webkit-app-region: no-drag !important;
        }
        #ag-rct-group *, #ag-rct-group button { user-select: none !important; -webkit-app-region: no-drag !important; }
        .ag-rct-hdr { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 6px !important; padding: 2px 4px 4px 4px !important; }
        .ag-rct-title { display: inline-flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; font-weight: 700 !important; color: #a5b4fc !important; }
        .ag-rct-dot { width: 6px !important; height: 6px !important; border-radius: 50% !important; background: #818cf8 !important; box-shadow: 0 0 8px #818cf8 !important; flex-shrink: 0 !important; }
        .ag-rct-item {
          display: flex !important; align-items: center !important; gap: 8px !important; width: 100% !important; min-width: 0 !important;
          padding: 8px 10px !important; border-radius: 8px !important; border: 1px solid rgba(129, 140, 248, 0.22) !important; border-left: 3px solid #6366f1 !important;
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.03)) !important;
          color: #e2e8f0 !important; font-size: 12.5px !important; font-weight: 500 !important; text-align: left !important; cursor: pointer !important; box-sizing: border-box !important; overflow: hidden !important;
        }
        .ag-rct-item:hover { background: linear-gradient(90deg, rgba(99, 102, 241, 0.24), rgba(99, 102, 241, 0.08)) !important; }
        .ag-rct-item.active { background: linear-gradient(90deg, rgba(99, 102, 241, 0.32), rgba(99, 102, 241, 0.12)) !important; border-color: rgba(165, 180, 252, 0.65) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-item.archived { opacity: 0.76 !important; border-left-color: #64748b !important; background: rgba(148, 163, 184, 0.08) !important; }
        .ag-rct-item-name { flex: 1 1 auto !important; min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; }
        .ag-rct-time { margin-left: auto !important; flex-shrink: 0 !important; font-size: 11px !important; font-weight: 400 !important; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; font-variant-numeric: tabular-nums !important; color: rgba(255, 255, 255, 0.45) !important; white-space: nowrap !important; }
        .ag-rct-empty { padding: 6px 8px !important; font-size: 11.5px !important; color: #64748b !important; }
        .ag-rct-arch-toggle { display: flex !important; align-items: center !important; justify-content: space-between !important; width: 100% !important; padding: 5px 8px !important; margin-top: 2px !important; border-radius: 6px !important; border: 1px dashed rgba(148, 163, 184, 0.22) !important; background: transparent !important; color: #94a3b8 !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; box-sizing: border-box !important; }
        .ag-rct-hidden { display: none !important; }
        .ag-ct-hidden-sysmsg { display: none !important; }
      `;
      (document.head || document.documentElement).appendChild(st);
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

    function isVirtualizedSidebarRow(row) {
      let el = row;
      for (let d = 0; d < 3 && el && el !== document.body; d++, el = el.parentElement) {
        const st = el.style;
        if (st && ((st.position === 'absolute') || (st.transform && st.transform.includes('translateY')))) return true;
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
      if (anyRow) return anyRow.closest('[role="navigation"], aside, nav') || anyRow.parentElement;
      return null;
    }

    function mountGroupForSidebar(group, sidebar) {
      if (!group || !sidebar) return;
      const parent = sidebar.parentNode;
      let canMountBefore = Boolean(parent && parent !== document.body && parent !== document.documentElement);
      if (canMountBefore) {
        try {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
          if (cs && cs.display && cs.display.includes('flex') && cs.flexDirection === 'row') canMountBefore = false;
        } catch {}
      }
      if (canMountBefore) {
        if (group.parentNode !== parent || group.nextSibling !== sidebar) parent.insertBefore(group, sidebar);
      } else if (group.parentNode !== sidebar || sidebar.firstChild !== group) {
        sidebar.insertBefore(group, sidebar.firstChild);
      }
    }

    function scanSidebarForControlTowers() {
      const next = {};
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const cid = row.getAttribute('data-cascade-id') || '';
        if (!cid) continue;
        const meta = extractRowMeta(row);
        if (meta.tag) {
          row.dataset.agCtTag = meta.tag;
          next[cid] = {
            id: cid,
            title: meta.title || domProjects[cid]?.title || '컨트롤 타워',
            timeText: meta.timeText || '',
            archived: CT_ARCHIVED_RE.test(meta.tag),
            order: i,
          };
          stripTagFromTextNodes(row);
        }
      }
      domProjects = next;

      // 상단 헤더 & document.title & Rename input 태그 숨김
      const headers = document.querySelectorAll('[data-main-content-header="true"], header, h1, h2, [data-testid="conversation-title"]');
      for (let i = 0; i < headers.length; i++) {
        if (headers[i].closest && headers[i].closest('#ag-rct-group')) continue;
        stripTagFromTextNodes(headers[i]);
      }
      if (document.title && CT_TAG_RE.test(document.title)) {
        document.title = stripCtTag(document.title);
      }
      const inputs = document.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="file"])');
      for (let i = 0; i < inputs.length; i++) guardRenameInput(inputs[i]);

      // 일반 flow 행 숨김 (가상 스크롤 빈 공간 방지)
      for (let i = 0; i < rows.length; i++) {
        const cid = rows[i].getAttribute('data-cascade-id') || '';
        if (domProjects[cid] && !isVirtualizedSidebarRow(rows[i])) rows[i].classList.add('ag-rct-hidden');
        else rows[i].classList.remove('ag-rct-hidden');
      }
    }

    function styleSidebar(forceRebuild) {
      injectStyles();
      hideControlTowerSystemBubbles();

      if (isRemoteDisconnected()) {
        const g = document.getElementById('ag-rct-group');
        if (g) g.remove();
        domProjects = {};
        lastGroupSig = '';
        return;
      }

      scanSidebarForControlTowers();
      const sidebar = findSidebarContainer();
      if (!sidebar) return;

      activeProjectId = getCurrentConvId();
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
        const tt = document.createElement('span'); tt.textContent = getCtLabels().ct;
        tw.append(dt, tt);
        hdr.appendChild(tw);
        const ls = document.createElement('div'); ls.className = 'ag-rct-list'; ls.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
        group.append(hdr, ls);
      }
      mountGroupForSidebar(group, sidebar);

      const lbl = getCtLabels();
      const items = Object.values(domProjects).sort((a, b) => a.order - b.order);
      const activeItems = items.filter(p => !p.archived);
      const archivedItems = items.filter(p => p.archived);
      const sig = `${archivedExpanded ? '1' : '0'}|` + items.map(p => `${p.id}:${p.title}:${p.timeText || ''}:${p.archived ? 1 : 0}`).join('|');
      const ls = group.querySelector('.ag-rct-list');
      const needRebuild = recreated || forceRebuild || sig !== lastGroupSig || (ls && ls.childElementCount === 0);

      if (needRebuild && (!isGroupPointerActive || recreated || forceRebuild)) {
        lastGroupSig = sig;
        if (ls) {
          while (ls.firstChild) ls.removeChild(ls.firstChild);
          const makeBtn = proj => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ag-rct-item' + (proj.id === activeProjectId ? ' active' : '') + (proj.archived ? ' archived' : '');
            btn.setAttribute('data-proj-id', proj.id);
            const d = document.createElement('span'); d.className = 'ag-rct-dot';
            const n = document.createElement('span'); n.className = 'ag-rct-item-name'; n.textContent = proj.title;
            btn.append(d, n);
            if (proj.timeText) {
              const tm = document.createElement('span'); tm.className = 'ag-rct-time'; tm.textContent = proj.timeText;
              btn.appendChild(tm);
            }
            btn.addEventListener('click', ev => {
              ev.preventDefault(); ev.stopPropagation();
              unlockGroupPointer();
              openRemoteConv(proj.id);
            });
            return btn;
          };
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
              for (const proj of activeItems) ls.appendChild(makeBtn(proj));
            }
            if (archivedItems.length > 0) {
              const tog = document.createElement('button');
              tog.type = 'button';
              tog.className = 'ag-rct-arch-toggle';
              tog.textContent = `${archivedExpanded ? '▾' : '▸'} ${lbl.archived} (${archivedItems.length})`;
              tog.addEventListener('click', ev => {
                ev.preventDefault(); ev.stopPropagation();
                unlockGroupPointer();
                archivedExpanded = !archivedExpanded;
                lastGroupSig = '';
                styleSidebar(true);
              });
              ls.appendChild(tog);
              if (archivedExpanded) {
                for (const proj of archivedItems) ls.appendChild(makeBtn(proj));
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

    let styleRaf = false;
    function scheduleStyleSidebar() {
      if (styleRaf) return;
      styleRaf = true;
      requestAnimationFrame(() => {
        styleRaf = false;
        styleSidebar(false);
      });
    }

    document.addEventListener('focusin', ev => {
      if (ev && ev.target && ev.target.tagName === 'INPUT') guardRenameInput(ev.target);
    }, true);

    const start = () => {
      styleSidebar(true);
      new MutationObserver(scheduleStyleSidebar).observe(document.documentElement, { childList: true, subtree: true });
      setInterval(() => {
        if (document.visibilityState === 'visible') styleSidebar(false);
      }, 1500);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] remote_project_mode failed', e); } catch {}
  }
})();
