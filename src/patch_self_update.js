;/* ==== Antigravity 한글화 패치: GitHub 새 버전 자동 알림 및 설치 버튼 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window !== window.top || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin)) return;
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) return;
    if (window.__agKoPatchSelfUpdate) return;
    window.__agKoPatchSelfUpdate = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch { return; }

    let status = { available: false, currentCommit: '', latestCommit: '', updating: false };
    let nativeUpdateBtn = null;
    let banner = null;
    let modalBackdrop = null;
    let frame = 0;

    const NATIVE_UPDATE_SPECIFIC_RE = /^(?:Update\s+Available|Update\s+Anyway|Restart\s+to\s+Update|Install\s+Update|업데이트\s*사용\s*가능|업데이트\s*설치|업데이트\s*(?:및|&)\s*패치|다시\s*시작하여\s*업데이트|그래도\s*업데이트)(?:\s*(?:→|->|↗|›|»))?$/i;
    const NATIVE_UPDATE_GENERIC_RE = /^(?:Update|업데이트)(?:\s*(?:→|->|↗|›|»))?$/i;
    const NATIVE_EXCLUDE_SEL = '[data-ag-ko-patch-update], [role="dialog"], [aria-modal="true"], [data-testid="conversation-view"], [data-testid="agent-response"], [data-testid="user-message-bubble"], [data-testid="agent-input-box"], [data-testid*="plugin"], [data-testid*="extension"], [data-testid*="settings"]';

    function injectStyles() {
      if (document.getElementById('ag-ko-patch-update-style')) return;
      const style = document.createElement('style');
      style.id = 'ag-ko-patch-update-style';
      style.textContent = `
        [data-ag-ko-hidden-native-update="1"] { display: none !important; }
        .ag-ko-pu-wrap {
          -webkit-app-region: no-drag !important;
          flex-shrink: 0 !important;
        }
        .ag-ko-pu-wrap.ag-ko-pu-inflow {
          position: static !important;
          display: inline-flex !important;
          align-items: center !important;
          margin-left: 6px !important;
          z-index: auto !important;
        }
        .ag-ko-pu-wrap.ag-ko-pu-fallback {
          position: fixed !important;
          top: 6px !important;
          left: 72px !important;
          right: auto !important;
          z-index: 99999 !important;
        }
        .ag-ko-pu-btn {
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          height: 26px; padding: 0 9px; border-radius: 999px;
          border: 1px solid rgba(63, 185, 80, .45);
          background: color-mix(in srgb, var(--sidebar-secondary, #1e2026) 92%, #3fb950 18%);
          color: #3fb950; font: inherit; font-size: 11px; font-weight: 600;
          cursor: pointer; user-select: none; white-space: nowrap;
          -webkit-app-region: no-drag;
          transition: background-color 120ms ease, opacity 120ms ease;
        }
        .ag-ko-pu-wrap.ag-ko-pu-fallback .ag-ko-pu-btn {
          box-shadow: 0 2px 8px rgba(0,0,0,.22);
        }
        .ag-ko-pu-btn:hover { background: rgba(63, 185, 80, .24); }
        .ag-ko-pu-btn:disabled { opacity: .6; cursor: wait; }

        /* Electron GPU 합성 시 뒤쪽 앱과 겹쳐 깜빡이는 backdrop-filter를 제거하고 독립 합성 레이어에 고정 */
        .ag-ko-pu-modal-bg {
          position: fixed !important; inset: 0 !important; z-index: 2147483100 !important;
          background: rgba(8, 10, 16, 0.78) !important;
          display: flex !important; align-items: center !important; justify-content: center !important;
          padding: 20px !important;
          pointer-events: auto !important;
          isolation: isolate !important; contain: layout paint !important;
          transform: translateZ(0) !important; backface-visibility: hidden !important;
          -webkit-app-region: no-drag !important;
        }
        .ag-ko-pu-modal {
          width: min(520px, 92vw) !important; max-height: min(76vh, 620px) !important;
          background: #111622 !important; color: #f1f5f9 !important;
          border: 1px solid rgba(63, 185, 80, 0.36) !important; border-radius: 14px !important;
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.68) !important;
          display: flex !important; flex-direction: column !important; overflow: hidden !important;
          isolation: isolate !important; contain: layout paint !important;
          transform: translateZ(0) !important; backface-visibility: hidden !important;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        }
        .ag-ko-pu-mhdr {
          display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 10px !important;
          padding: 14px 18px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.16) !important;
          background: #0d121c !important; flex-shrink: 0 !important;
        }
        .ag-ko-pu-mtitle { font-size: 15px !important; font-weight: 700 !important; color: #e2e8f0 !important; }
        .ag-ko-pu-mbadge {
          font-size: 11px !important; font-weight: 600 !important; padding: 2px 8px !important; border-radius: 999px !important;
          background: rgba(63, 185, 80, 0.16) !important; color: #4ade80 !important;
          border: 1px solid rgba(63, 185, 80, 0.35) !important; white-space: nowrap !important;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
        }
        .ag-ko-pu-mbody {
          flex: 1 1 auto !important; min-height: 0 !important; overflow-y: auto !important; overscroll-behavior: contain !important;
          padding: 14px 18px !important; display: flex !important; flex-direction: column !important; gap: 8px !important;
        }
        .ag-ko-pu-note-item {
          padding: 9px 11px !important; border-radius: 8px !important;
          background: rgba(30, 41, 59, 0.55) !important; border: 1px solid rgba(148, 163, 184, 0.14) !important;
          display: flex !important; flex-direction: column !important; gap: 4px !important;
        }
        .ag-ko-pu-note-top {
          display: flex !important; align-items: baseline !important; justify-content: space-between !important; gap: 8px !important;
        }
        .ag-ko-pu-note-title { font-size: 12.5px !important; font-weight: 600 !important; color: #f1f5f9 !important; line-height: 1.4 !important; word-break: keep-all !important; }
        .ag-ko-pu-note-cat {
          display: inline-block !important; margin-right: 6px !important; padding: 1px 6px !important;
          border-radius: 5px !important; font-size: 10.5px !important; font-weight: 700 !important;
          vertical-align: 1px !important;
        }
        .ag-ko-pu-note-cat.cat-feat { background: rgba(63, 185, 80, 0.18) !important; color: #4ade80 !important; }
        .ag-ko-pu-note-cat.cat-fix { background: rgba(56, 189, 248, 0.18) !important; color: #38bdf8 !important; }
        .ag-ko-pu-note-cat.cat-improve { background: rgba(168, 85, 247, 0.20) !important; color: #c084fc !important; }
        .ag-ko-pu-note-cat.cat-chore { background: rgba(148, 163, 184, 0.20) !important; color: #cbd5e1 !important; }
        .ag-ko-pu-note-meta {
          font-size: 10.5px !important; color: #94a3b8 !important; white-space: nowrap !important; flex-shrink: 0 !important;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important;
        }
        .ag-ko-pu-note-body { font-size: 11.5px !important; color: #94a3b8 !important; white-space: pre-line !important; line-height: 1.45 !important; }
        .ag-ko-pu-state { padding: 24px 10px !important; text-align: center !important; font-size: 12.5px !important; color: #94a3b8 !important; line-height: 1.6 !important; }
        .ag-ko-pu-mftr {
          padding: 12px 18px !important; border-top: 1px solid rgba(148, 163, 184, 0.16) !important;
          background: #0d121c !important; display: flex !important; flex-direction: column !important; gap: 10px !important; flex-shrink: 0 !important;
        }
        .ag-ko-pu-notice { font-size: 11.5px !important; color: #94a3b8 !important; line-height: 1.45 !important; }
        .ag-ko-pu-macts { display: flex !important; align-items: center !important; justify-content: flex-end !important; gap: 8px !important; }
        .ag-ko-pu-mbtn {
          height: 32px !important; padding: 0 14px !important; border-radius: 8px !important;
          font: inherit !important; font-size: 12.5px !important; font-weight: 600 !important; cursor: pointer !important;
        }
        .ag-ko-pu-mbtn.cancel {
          border: 1px solid rgba(148, 163, 184, 0.28) !important; background: transparent !important; color: #cbd5e1 !important;
        }
        .ag-ko-pu-mbtn.cancel:hover { background: rgba(255, 255, 255, 0.06) !important; }
        .ag-ko-pu-mbtn.confirm {
          border: none !important; background: #2ea043 !important; color: #ffffff !important;
        }
        .ag-ko-pu-mbtn.confirm:hover { background: #3fb950 !important; }
        .ag-ko-pu-mbtn:disabled { opacity: 0.6 !important; cursor: wait !important; }
      `;
      (document.head || document.documentElement).append(style);
    }

    function formatShortDate(iso) {
      if (!iso) return '';
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        return `${mm}/${dd} ${hh}:${mi}`;
      } catch { return ''; }
    }

    function notifyModalVisibility(open) {
      try { window.dispatchEvent(new CustomEvent('ag-ko-modal-visibility', { detail: { open: Boolean(open) } })); } catch {}
      if (open) {
        ipc.invoke('ag-ko-remote-view-sync', { visible: false }).catch(() => {});
        ipc.invoke('ag-ko-proj-thread-view-sync', { visible: false }).catch(() => {});
      } else {
        try { window.dispatchEvent(new Event('resize')); } catch {}
      }
    }

    function closePatchNotesModal() {
      if (!modalBackdrop) return;
      const el = modalBackdrop;
      modalBackdrop = null;
      el.remove();
      document.removeEventListener('keydown', onModalKeydown, true);
      notifyModalVisibility(false);
    }

    function onModalKeydown(ev) {
      if (ev.key === 'Escape' && modalBackdrop && !status.updating) {
        ev.preventDefault();
        ev.stopPropagation();
        closePatchNotesModal();
      }
    }

    function isNativeAppUpdateButton(btn) {
      if (!btn || !btn.isConnected) return false;
      if (btn.closest && btn.closest(NATIVE_EXCLUDE_SEL)) return false;
      const txt = String(btn.textContent || '').replace(/\s+/g, ' ').trim();
      const aria = String(btn.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const title = String(btn.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      const cands = [txt, aria, title].filter(Boolean);
      if (!cands.length) return false;

      if (cands.some(c => NATIVE_UPDATE_SPECIFIC_RE.test(c))) return true;
      if (cands.some(c => NATIVE_UPDATE_GENERIC_RE.test(c))) {
        if (btn.closest && btn.closest('form')) return false;
        if (btn.closest && btn.closest('header, aside, nav, [role="navigation"], [data-testid="conversation-list-sidebar"], [role="status"], [role="alert"], [data-testid*="update"], [data-main-content-header="true"], [data-testid="title-menu-bar"]')) {
          return true;
        }
        // Antigravity 상단 바가 시맨틱 <header>가 아닌 일반 <div>인 경우 화면 최상단(top <= 64px) 비-모달 영역을 허용한다.
        const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
        if (rect && rect.height > 0 && rect.top >= -2 && rect.top <= 64) {
          return true;
        }
        return false;
      }
      return false;
    }

    function findNativeAppUpdateButton() {
      if (!document.body) return null;
      const buttons = document.body.querySelectorAll('button, [role="button"]');
      let primary = null;
      const matched = new Set();
      for (const btn of buttons) {
        if (isNativeAppUpdateButton(btn)) {
          matched.add(btn);
          if (btn.getAttribute('data-ag-ko-hidden-native-update') !== '1') {
            btn.setAttribute('data-ag-ko-hidden-native-update', '1');
          }
          if (!primary) primary = btn;
        }
      }
      const prevHidden = document.body.querySelectorAll('[data-ag-ko-hidden-native-update="1"]');
      for (const el of prevHidden) {
        if (!matched.has(el)) {
          el.removeAttribute('data-ag-ko-hidden-native-update');
        }
      }
      return primary;
    }

    async function openPatchNotesModal(triggerBtn) {
      if (modalBackdrop || status.updating || !document.body) return;
      injectStyles();

      const hasNative = Boolean(findNativeAppUpdateButton());

      const bg = document.createElement('div');
      bg.className = 'ag-ko-pu-modal-bg';
      bg.setAttribute('data-ag-ko-skip', '1');
      bg.setAttribute('data-ag-ko-patch-update', '1');
      bg.setAttribute('data-ag-ko-modal-open', '1');

      const modal = document.createElement('div');
      modal.className = 'ag-ko-pu-modal';

      const hdr = document.createElement('div');
      hdr.className = 'ag-ko-pu-mhdr';
      const titleEl = document.createElement('div');
      titleEl.className = 'ag-ko-pu-mtitle';
      titleEl.textContent = '업데이트 & 패치';
      const badgeEl = document.createElement('span');
      badgeEl.className = 'ag-ko-pu-mbadge';
      const curShort = (status.currentCommit || '').slice(0, 7);
      const latShort = (status.latestCommit || '').slice(0, 7);
      if (hasNative && status.available) {
        badgeEl.textContent = '앱 업데이트 + 최신 패치';
      } else if (hasNative) {
        badgeEl.textContent = '앱 업데이트 + 패치 유지';
      } else {
        badgeEl.textContent = curShort && latShort ? `${curShort} → ${latShort}` : '새 버전';
      }
      hdr.append(titleEl, badgeEl);

      const body = document.createElement('div');
      body.className = 'ag-ko-pu-mbody';
      const loadingEl = document.createElement('div');
      loadingEl.className = 'ag-ko-pu-state';
      loadingEl.textContent = status.available ? '패치노트를 불러오는 중…' : 'Antigravity 새 버전이 준비되었습니다.\n아래 [업데이트 & 패치]를 누르면 앱 업데이트 후 한글·컨트롤 타워 패치까지 자동으로 재적용됩니다.';
      loadingEl.style.whiteSpace = 'pre-line';
      body.appendChild(loadingEl);

      const ftr = document.createElement('div');
      ftr.className = 'ag-ko-pu-mftr';
      const noticeEl = document.createElement('div');
      noticeEl.className = 'ag-ko-pu-notice';
      noticeEl.textContent = hasNative
        ? 'Antigravity 앱 업데이트와 최신 한글·컨트롤 타워 패치를 함께 적용한 뒤 자동으로 다시 열립니다.'
        : '업데이트를 진행하면 설치를 위해 Antigravity가 잠깐 종료되었다가 자동으로 다시 열립니다.';
      const acts = document.createElement('div');
      acts.className = 'ag-ko-pu-macts';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ag-ko-pu-mbtn cancel';
      cancelBtn.textContent = '취소';
      cancelBtn.addEventListener('click', () => {
        if (!status.updating) closePatchNotesModal();
      });

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'ag-ko-pu-mbtn confirm';
      confirmBtn.textContent = '업데이트 & 패치';
      confirmBtn.addEventListener('click', async () => {
        if (status.updating) return;
        const cand = (nativeUpdateBtn && nativeUpdateBtn.isConnected) ? nativeUpdateBtn : findNativeAppUpdateButton();
        const canClickNative = Boolean(cand && cand.isConnected && !cand.disabled && isNativeAppUpdateButton(cand));
        if (canClickNative) {
          try {
            closePatchNotesModal();
            cand.click();
            return;
          } catch {}
        } else if (hasNative && !status.available) {
          noticeEl.style.color = '#fca5a5';
          noticeEl.textContent = '앱 업데이트 버튼을 찾을 수 없습니다. 앱 메뉴에서 업데이트를 다시 확인해 주세요.';
          return;
        }
        if (!status.available) {
          noticeEl.style.color = '#fca5a5';
          noticeEl.textContent = '진행할 업데이트가 없습니다.';
          return;
        }
        status.updating = true;
        cancelBtn.disabled = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = '설치 시작 중…';
        if (triggerBtn) updateButtonText(triggerBtn);
        const res = await ipc.invoke('ag-ko-patch-update-install').catch(() => ({ ok: false }));
        if (!res?.ok) {
          status.updating = false;
          cancelBtn.disabled = false;
          confirmBtn.disabled = false;
          confirmBtn.textContent = '업데이트 & 패치';
          noticeEl.style.color = '#fca5a5';
          noticeEl.textContent = res?.error || '업데이트 & 패치를 시작하지 못했습니다. 다시 시도해 주세요.';
          if (triggerBtn) updateButtonText(triggerBtn);
        }
      });

      acts.append(cancelBtn, confirmBtn);
      ftr.append(noticeEl, acts);
      modal.append(hdr, body, ftr);
      bg.appendChild(modal);

      bg.addEventListener('click', ev => {
        if (ev.target === bg && !status.updating) closePatchNotesModal();
      });
      // 오버레이 위 마우스 이동/호버가 뒤쪽 앱으로 전파되어 hover 재합성(깜빡임)을 일으키는 것을 차단
      for (const evtName of ['mousemove', 'pointermove', 'mouseover', 'mouseenter']) {
        bg.addEventListener(evtName, ev => { ev.stopPropagation(); });
      }

      modalBackdrop = bg;
      document.body.appendChild(bg);
      document.addEventListener('keydown', onModalKeydown, true);
      notifyModalVisibility(true);

      if (!status.available) return;

      const notesRes = await ipc.invoke('ag-ko-patch-update-notes').catch(() => null);
      if (modalBackdrop !== bg) return;
      while (body.firstChild) body.removeChild(body.firstChild);

      const commits = Array.isArray(notesRes?.commits) ? notesRes.commits : [];
      if (notesRes?.ok && commits.length > 0) {
        const cntLabel = notesRes.source === 'compare'
          ? `총 ${notesRes.aheadBy || commits.length}건 변경`
          : `최근 ${commits.length}건`;
        badgeEl.textContent = curShort && latShort ? `${curShort} → ${latShort} · ${cntLabel}` : cntLabel;
        for (const item of commits) {
          const card = document.createElement('div');
          card.className = 'ag-ko-pu-note-item';
          const top = document.createElement('div');
          top.className = 'ag-ko-pu-note-top';
          const t = document.createElement('div');
          t.className = 'ag-ko-pu-note-title';
          const rawTitle = String(item.title || '(제목 없음)');
          const catMatch = /^\[(기능|수정|개선|정리)\]\s*(.*)$/.exec(rawTitle);
          if (catMatch) {
            const catBadge = document.createElement('span');
            const catClassMap = { '기능': 'cat-feat', '수정': 'cat-fix', '개선': 'cat-improve', '정리': 'cat-chore' };
            catBadge.className = `ag-ko-pu-note-cat ${catClassMap[catMatch[1]] || 'cat-chore'}`;
            catBadge.textContent = `[${catMatch[1]}]`;
            t.append(catBadge, document.createTextNode(catMatch[2] || '(제목 없음)'));
          } else {
            t.textContent = rawTitle;
          }
          const meta = document.createElement('div');
          meta.className = 'ag-ko-pu-note-meta';
          const dt = formatShortDate(item.date);
          meta.textContent = [item.sha, dt].filter(Boolean).join(' · ');
          top.append(t, meta);
          card.appendChild(top);
          if (item.body) {
            const b = document.createElement('div');
            b.className = 'ag-ko-pu-note-body';
            b.textContent = item.body.slice(0, 260);
            card.appendChild(b);
          }
          body.appendChild(card);
        }
      } else if (notesRes?.ok && notesRes?.upToDate) {
        const empty = document.createElement('div');
        empty.className = 'ag-ko-pu-state';
        empty.textContent = '이미 최신 버전입니다.';
        body.appendChild(empty);
      } else {
        const empty = document.createElement('div');
        empty.className = 'ag-ko-pu-state';
        empty.textContent = (notesRes?.error || '패치노트를 불러오지 못했습니다.') + '\n그래도 아래 [업데이트] 버튼으로 최신 버전을 설치할 수 있습니다.';
        empty.style.whiteSpace = 'pre-line';
        body.appendChild(empty);
      }
    }

    const SETTINGS_BTN_LABEL_RE = /^(?:⚙\s*)?(?:설정|Settings)$/i;

    function isElementVisible(el) {
      if (!el || !el.isConnected) return false;
      try {
        let cur = el;
        for (let depth = 0; depth < 6 && cur && cur !== document.body && cur !== document.documentElement; depth += 1) {
          const st = typeof getComputedStyle === 'function' ? getComputedStyle(cur) : null;
          if (st && (st.display === 'none' || st.visibility === 'hidden')) return false;
          cur = cur.parentElement;
        }
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        if (r && (r.width <= 0 || r.height <= 0)) return false;
      } catch {}
      return true;
    }

    function findSidebarSettingsFooter() {
      const convList = document.querySelector('[data-testid="conversation-list-sidebar"]');
      const sidebarRoot = (convList && convList.closest && convList.closest('aside, [role="navigation"], nav'))
        || document.querySelector('aside, [role="navigation"]');
      if (!sidebarRoot || !isElementVisible(sidebarRoot)) return null;
      const sr = typeof sidebarRoot.getBoundingClientRect === 'function' ? sidebarRoot.getBoundingClientRect() : null;
      if (sr && sr.width < 120) return null;

      const candidates = sidebarRoot.querySelectorAll('button, a, [role="button"]');
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        const el = candidates[i];
        if (!el || (el.closest && el.closest('[data-ag-ko-patch-update], [role="dialog"], [data-testid="conversation-list-sidebar"]'))) {
          continue;
        }
        const label = String(el.textContent || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
        if (!SETTINGS_BTN_LABEL_RE.test(label)) continue;
        if (!isElementVisible(el)) continue;
        const footer = el.parentElement;
        if (footer && footer !== document.body && footer !== document.documentElement) {
          return { settingsBtn: el, footer };
        }
      }
      return null;
    }

    function render() {
      frame = 0;
      if (!document.body) return;
      injectStyles();
      nativeUpdateBtn = findNativeAppUpdateButton();
      const shouldShow = Boolean(nativeUpdateBtn || status.available);
      if (!shouldShow) {
        if (banner) { banner.remove(); banner = null; }
        return;
      }

      if (!banner) {
        banner = document.createElement('div');
        banner.className = 'ag-ko-pu-wrap';
        banner.setAttribute('data-ag-ko-skip', '1');
        banner.setAttribute('data-ag-ko-patch-update', '1');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-ko-pu-btn';
        btn.addEventListener('click', () => {
          if (status.updating) return;
          void openPatchNotesModal(btn);
        });
        banner.append(btn);
      }

      // 1순위: 좌측 사이드바 하단 ⚙ 설정 버튼 옆 인플로우 배치 (겹침 원천 차단)
      // 2순위: 사이드바가 접혔거나 footer가 안 보일 때 상단 좌측 빈 영역 안전 폴백
      const target = findSidebarSettingsFooter();
      if (target && target.footer && target.settingsBtn) {
        const nextCls = 'ag-ko-pu-wrap ag-ko-pu-inflow';
        if (banner.className !== nextCls) banner.className = nextCls;
        if (banner.parentNode !== target.footer || banner.previousSibling !== target.settingsBtn) {
          target.footer.insertBefore(banner, target.settingsBtn.nextSibling);
        }
      } else {
        const nextCls = 'ag-ko-pu-wrap ag-ko-pu-fallback';
        if (banner.className !== nextCls) banner.className = nextCls;
        if (banner.parentNode !== document.body) {
          document.body.appendChild(banner);
        }
      }

      const btn = banner.querySelector('.ag-ko-pu-btn');
      if (btn) updateButtonText(btn);
    }

    function updateButtonText(btn) {
      btn.disabled = Boolean(status.updating);
      const hasNative = Boolean(nativeUpdateBtn && nativeUpdateBtn.isConnected);
      if (status.updating) {
        btn.textContent = '업데이트 & 패치 설치 중…';
      } else if (hasNative && status.available) {
        btn.textContent = '↓ 업데이트 & 패치 (앱 + 패치)';
      } else {
        btn.textContent = '↓ 업데이트 & 패치';
      }
      const cur = (status.currentCommit || '').slice(0, 7);
      const lat = (status.latestCommit || '').slice(0, 7);
      if (hasNative) {
        btn.title = 'Antigravity 앱 업데이트 및 최신 한글·컨트롤 타워 패치 자동 적용';
      } else {
        btn.title = cur && lat ? `한글화 패치 새 버전 (${cur} → ${lat})` : 'GitHub 최신 한글화 패치 설치';
      }
    }

    async function poll(force) {
      try {
        const next = await ipc.invoke('ag-ko-patch-update-status', Boolean(force));
        if (next && typeof next === 'object') {
          status = next;
          schedule();
        }
      } catch {}
    }

    const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };
    let lastFocusPoll = 0;
    function start() {
      if (!document.body) return setTimeout(start, 20);
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      schedule();
      setTimeout(() => poll(true), 4000);
      setInterval(() => poll(true), 60 * 1000);
      window.addEventListener('focus', () => {
        if (Date.now() - lastFocusPoll < 30 * 1000) return;
        lastFocusPoll = Date.now();
        poll(true);
      });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] patch_self_update failed', e); } catch {}
  }
})();
