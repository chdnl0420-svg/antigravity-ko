
;/* ==== Antigravity 한글화 패치: 접이식 단계 목록 자동 스크롤 ==== */
// 동작: 펼친 단계 목록(도구 그룹, 생각, 진행 상황 등)이 맨 아래에 있으면 새 단계가 붙을 때 따라 내려간다.
//       사용자가 위로 스크롤하면 따라가기를 멈추고, 다시 맨 아래로 내리면 이어서 따라간다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemotePreload = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    if (!/^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin) && !/^https?:\/\/localhost(:\d+)?$/.test(location.origin) && !isRemotePreload) return;
    if (window.__agKoAutoScroll) return;
    window.__agKoAutoScroll = true;

    const NEAR = 12; // 맨 아래로 보는 여유(px)
    const TRIGGER = 'button[data-testid$="-collapsible"],button[data-testid="thinking-collapsible-trigger"]';
    const state = new WeakMap(); // 스크롤 상자 → { stick, lastTop }

    const distance = el => el.scrollHeight - el.scrollTop - el.clientHeight;
    const toBottom = el => { el.scrollTop = el.scrollHeight; };

    // 트리거 버튼에서 그 아래 펼쳐진 스크롤 상자를 찾는다.
    function boxOf(btn) {
      const host = btn.closest('div.relative');
      if (!host) return null;
      for (const c of host.children) {
        if (c.nodeType === 1 && c !== btn && !c.contains(btn) && /\boverflow-y-auto\b/.test(c.className || '')) return c;
      }
      return null;
    }

    function attach(btn) {
      if (btn.getAttribute('aria-expanded') !== 'true') return;
      const box = boxOf(btn);
      if (!box || state.has(box)) return;
      // 진행 중인 그룹(경과 시간이 보이는 그룹)은 처음부터 따라가고, 나머지는 맨 아래에 있을 때만 따라간다.
      const running = !!btn.querySelector('[data-testid="tool-group-elapsed"]');
      const st = { stick: running || distance(box) <= NEAR, lastTop: box.scrollTop };
      state.set(box, st);
      if (st.stick) requestAnimationFrame(() => toBottom(box));

      box.addEventListener('wheel', e => { if (e.deltaY < 0) st.stick = false; }, { passive: true });
      box.addEventListener('scroll', () => {
        const d = distance(box);
        const down = box.scrollTop >= st.lastTop;
        // 맨 아래로 내려오면 다시 따라가기 (내려오는 사이 새 단계가 붙어도 아래쪽 근처면 인정)
        if (d <= NEAR || (down && d <= 80)) st.stick = true;
        else if (!down && box.scrollTop < st.lastTop - 2) st.stick = false; // 위로 올리면 멈춤
        st.lastTop = box.scrollTop;
      }, { passive: true });

      const follow = () => { if (st.stick && box.isConnected) { toBottom(box); st.lastTop = box.scrollTop; } };
      const content = box.firstElementChild || box;
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(follow).observe(content);
      new MutationObserver(follow).observe(content, { childList: true, subtree: true, characterData: true });
    }

    function scan(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.matches(TRIGGER)) attach(root);
      root.querySelectorAll(TRIGGER).forEach(attach);
      // 버튼 아래 상자가 새로 생긴 경우(펼치기)
      if (/\boverflow-y-auto\b/.test(root.className || '')) {
        const host = root.parentElement;
        const btn = host && host.querySelector(TRIGGER);
        if (btn) attach(btn);
      }
    }
    new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === 'attributes') { if (m.target.matches && m.target.matches(TRIGGER)) requestAnimationFrame(() => attach(m.target)); continue; }
        m.addedNodes.forEach(n => { try { scan(n); } catch { } });
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
    const init = () => { try { if (document.body) scan(document.body); } catch { } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
  } catch (e) {
    try { console.warn('[ag-ko] autoscroll failed', e); } catch { }
  }
})();
