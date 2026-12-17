;/* ==== Antigravity 한글화 패치: 상단 로컬/원격 전환 UI 정리 ==== */
// Antigravity 네이티브 사이드바에서 로컬 + 원격 기기 세션을 함께 표시하므로
// 상단 로컬/원격 전환 바(.ag-ko-st-bar)와 얇은 핸들 바(.ag-ko-st-handle)는 더 이상 마운트하지 않는다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window !== window.top || !/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin)) return;
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) return;

    // 기존 __agKoSidebarTabs 가드가 이미 설정된 재주입 환경에서도 잔여 UI와 inert 상태를 확실히 정리한다.
    if (window.__agKoSidebarTabsCleanupV1) return;
    window.__agKoSidebarTabsCleanupV1 = true;
    window.__agKoSidebarTabs = true;

    try { sessionStorage.removeItem('ag_ko_sidebar_tab'); } catch {}
    try { document.documentElement.classList.remove('ag-ko-remote-active'); } catch {}
    try {
      const inertEls = document.querySelectorAll('[data-ag-ko-remote-inert="1"]');
      for (let i = 0; i < inertEls.length; i++) {
        inertEls[i].inert = false;
        inertEls[i].removeAttribute('inert');
        inertEls[i].removeAttribute('data-ag-ko-remote-inert');
      }
    } catch {}
    try {
      const leftovers = document.querySelectorAll('.ag-ko-st-bar, .ag-ko-st-handle, [data-ag-ko-sidebar-tabs]');
      for (let i = 0; i < leftovers.length; i++) {
        leftovers[i].remove();
      }
    } catch {}
    try {
      const ipc = typeof require === 'function' ? require('electron').ipcRenderer : null;
      if (ipc && typeof ipc.invoke === 'function') {
        ipc.invoke('ag-ko-remote-view-sync', { visible: false }).catch(() => {});
      }
    } catch {}
  } catch (e) {
    try { console.warn('[ag-ko] sidebar_tabs cleanup failed', e); } catch {}
  }
})();
