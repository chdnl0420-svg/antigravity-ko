;/* ==== Antigravity 한글화 패치: GitHub 새 버전 자동 알림 및 설치 버튼 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window !== window.top || !/^https:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin)) return;
    if (location.search.includes('ag_thread_pane=1') || window.__agKoThreadPane) return;
    if (window.__agKoPatchSelfUpdate) return;
    window.__agKoPatchSelfUpdate = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch { return; }

    let status = { available: false, currentCommit: '', latestCommit: '', updating: false };
    let banner = null;
    let frame = 0;

    function injectStyles() {
      if (document.getElementById('ag-ko-patch-update-style')) return;
      const style = document.createElement('style');
      style.id = 'ag-ko-patch-update-style';
      style.textContent = `
        .ag-ko-pu-wrap {
          position: fixed; top: 5px; left: calc(50% + 96px);
          z-index: 99999; -webkit-app-region: no-drag;
        }
        .ag-ko-pu-btn {
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          height: 28px; padding: 0 10px; border-radius: 8px;
          border: 1px solid rgba(63, 185, 80, .45);
          background: color-mix(in srgb, var(--sidebar-secondary, #1e2026) 92%, #3fb950 18%);
          color: #3fb950; font: inherit; font-size: 11.5px; font-weight: 600;
          cursor: pointer; user-select: none; white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,.22);
          backdrop-filter: blur(8px);
          transition: background-color 120ms ease, opacity 120ms ease;
        }
        .ag-ko-pu-btn:hover { background: rgba(63, 185, 80, .24); }
        .ag-ko-pu-btn:disabled { opacity: .6; cursor: wait; }
      `;
      (document.head || document.documentElement).append(style);
    }

    function render() {
      frame = 0;
      if (!status.available) {
        if (banner) { banner.remove(); banner = null; }
        return;
      }
      if (!document.body) return;
      injectStyles();

      if (!banner || !banner.isConnected) {
        if (banner) banner.remove();
        banner = document.createElement('div');
        banner.className = 'ag-ko-pu-wrap';
        banner.setAttribute('data-ag-ko-skip', '1');
        banner.setAttribute('data-ag-ko-patch-update', '1');

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ag-ko-pu-btn';
        btn.addEventListener('click', async () => {
          if (status.updating) return;
          const ok = window.confirm('GitHub에서 한글화 패치 최신 버전을 받아 설치할까요?\n설치를 위해 Antigravity가 잠깐 종료되었다가 다시 열립니다.');
          if (!ok) return;
          status.updating = true;
          updateButtonText(btn);
          const res = await ipc.invoke('ag-ko-patch-update-install').catch(() => ({ ok: false }));
          if (!res?.ok) {
            status.updating = false;
            updateButtonText(btn);
          }
        });
        banner.append(btn);
        document.body.appendChild(banner);
      }

      const btn = banner.querySelector('.ag-ko-pu-btn');
      if (btn) updateButtonText(btn);
    }

    function updateButtonText(btn) {
      btn.disabled = Boolean(status.updating);
      btn.textContent = status.updating ? '패치 업데이트 설치 중…' : '⬇ 패치 업데이트 (새 버전)';
      const cur = (status.currentCommit || '').slice(0, 7);
      const lat = (status.latestCommit || '').slice(0, 7);
      btn.title = cur && lat ? `한글화 패치 새 버전 (${cur} → ${lat})` : 'GitHub 최신 한글화 패치 설치';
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
