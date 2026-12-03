
;/* ==== Antigravity 한글화 패치: 입력창 남은 사용량 게이지 ==== */
// 모델 선택 버튼 옆에 남은 사용량을 동그라미 게이지로 보여 주고, 누르면 사용량 글자와 가로 게이지가 담긴 툴팁을 띄운다.
// 데이터: 앱이 설정 화면에서 쓰는 로컬 언어 서버 RPC(RetrieveUserQuotaSummary)를 같은 방식으로 호출한다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemoteWeb = /^https:\/\/([a-z0-9-]+\.)*antigravity\.google(\.com)?$/i.test(location.origin);
    if (!/^https:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin) && !isRemoteWeb) return;
    if (window.__agKoUsage) return;
    window.__agKoUsage = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}
    if (isRemoteWeb && ipc) {
      document.addEventListener('pointerdown', () => { try { ipc.send('ag-ko-remote-view-focus'); } catch {} }, true);
    }

    const RPC = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';
    let csrf = null, groups = null, fetchedAt = 0, inflight = null;

    // 앱과 같은 방식: 페이지 HTML 에 들어 있는 csrfToken 을 쓰고, 없으면 저장된 값을 쓴다.
    async function token(fresh) {
      if (csrf && !fresh) return csrf;
      try {
        const html = await (await fetch(location.href, { cache: 'no-store', credentials: 'include' })).text();
        const m = html.match(/"?csrfToken"?\s*:\s*"([^"]+)"/);
        if (m) return (csrf = m[1]);
      } catch { }
      try { const t = localStorage.getItem('agy_session_csrf_token'); if (t) return (csrf = t); } catch { }
      return (csrf = null);
    }
    const call = (t, force) => fetch(RPC, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', ...(t ? { 'x-codeium-csrf-token': t } : {}) },
      body: JSON.stringify({ forceRefresh: !!force }),
    });
    async function load(force) {
      if (inflight) return inflight;
      inflight = (async () => {
        try {
          let j;
          if (isRemoteWeb && ipc) {
            j = await ipc.invoke('ag-ko-get-quota', !!force);
            if (!j) throw new Error('no quota');
          } else {
            let res = await call(await token(false), force);
            if (res.status === 401 || res.status === 403) res = await call(await token(true), force); // 토큰이 바뀌었으면 새로 받아 한 번 더
            if (!res.ok) throw new Error('HTTP ' + res.status);
            j = await res.json();
          }
          const root = j.response || j;
          groups = (root.groups || []).map(g => ({
            name: g.displayName || '',
            desc: g.description || '',
            buckets: (g.buckets || []).filter(b => !b.disabled).map(b => ({
              id: b.bucketId || '',
              name: b.displayName || '',
              desc: b.description || '',
              window: b.window,
              remaining: typeof b.remainingFraction === 'number' ? b.remainingFraction : (b.remaining && typeof b.remaining.value === 'number' ? b.remaining.value : null),
              reset: b.resetTime || b.refreshTime || null,
            })),
          })).filter(g => g.buckets.length);
          fetchedAt = Date.now();
        } catch (e) { /* 다음 주기에 다시 시도 */ }
        finally { inflight = null; if (btn) btn.__agHtml = null; render(); if (pop) fillPop(); }
      })();
      return inflight;
    }

    // ---- 현재 선택한 모델이 속한 그룹 ----
    function currentGroup() {
      if (!groups || !groups.length) return null;
      const trig = document.querySelector('[data-testid="model-selector-trigger"]');
      const label = (trig && (trig.getAttribute('data-model-label') || trig.textContent)) || '';
      const isGemini = /gemini|orchestrator|오케스트레이터/i.test(label);
      return groups.find(g => isGemini ? /gemini/i.test(g.name) : !/gemini/i.test(g.name)) || groups[0];
    }
    const minRemain = g => { const v = g.buckets.map(b => b.remaining).filter(x => typeof x === 'number'); return v.length ? Math.min(...v) : null; };
    const color = f => f == null ? 'currentColor' : f > 0.5 ? '#3fb950' : f > 0.2 ? '#d29922' : '#f85149';
    function resetText(r) {
      if (!r) return '';
      const t = typeof r === 'string' ? Date.parse(r) : (r.seconds ? Number(r.seconds) * 1000 : NaN);
      if (!isFinite(t)) return '';
      let s = Math.max(0, Math.round((t - Date.now()) / 1000));
      const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60);
      return (d ? d + '일 ' : '') + (d || h ? h + '시간 ' : '') + (d ? '' : m + '분 ') + '후 초기화';
    }

    // ---- 동그라미 게이지 ----
    let btn = null;
    function ring(f) {
      const r = 8, c = 2 * Math.PI * r, v = f == null ? 0 : Math.max(0, Math.min(1, f));
      return `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
        <circle cx="11" cy="11" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-width="3"/>
        <circle cx="11" cy="11" r="${r}" fill="none" stroke="${color(f)}" stroke-width="3" stroke-linecap="round"
          stroke-dasharray="${(c * v).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 11 11)"/></svg>`;
    }
    function ensureButton() {
      const trig = document.querySelector('[data-testid="model-selector-trigger"]');
      if (!trig || !trig.parentElement) return null;
      if (btn && btn.isConnected && btn.previousElementSibling === trig) return btn;
      if (btn) btn.remove();
      btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-ag-usage', '1');
      btn.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:2px 4px;margin-left:4px;border:none;background:transparent;color:inherit;opacity:.85;cursor:pointer;border-radius:6px;font-size:12px;flex:none';
      btn.addEventListener('mouseenter', () => { btn.style.background = 'rgba(127,127,127,.15)'; });
      btn.addEventListener('mouseleave', () => { btn.style.background = 'transparent'; });
      btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); togglePop(); });
      // 모델 버튼과 같은 줄에 놓이도록 부모 상자를 가로 배치로 만든다.
      const host = trig.parentElement;
      host.style.display = 'flex';
      host.style.alignItems = 'center';
      trig.insertAdjacentElement('afterend', btn);
      render();
      return btn;
    }
    function render() {
      if (!btn || !btn.isConnected) return;
      const g = currentGroup();
      const f = g ? minRemain(g) : null;
      const html = ring(f) + `<span style="font-variant-numeric:tabular-nums">${f == null ? '' : Math.round(f * 100) + '%'}</span>`;
      if (btn.__agHtml === html) return; // 바뀐 게 없으면 DOM 을 건드리지 않는다(관찰자 무한 반복 방지)
      btn.__agHtml = html;
      btn.innerHTML = html;
      btn.setAttribute('aria-label', g ? `남은 사용량 ${f == null ? '알 수 없음' : Math.round(f * 100) + '%'}` : '남은 사용량');
      if (pop) fillPop();
    }

    // ---- 툴팁(누르면 열림) ----
    let pop = null;
    function bar(f) {
      const v = f == null ? 0 : Math.max(0, Math.min(1, f));
      return `<div style="height:8px;border-radius:2px;background:rgba(127,127,127,.25);overflow:hidden;margin:3px 0 2px">
        <div style="height:100%;width:${(v * 100).toFixed(1)}%;background:${color(f)}"></div></div>`;
    }
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    function fillPop() {
      if (!pop) return;
      if (!groups) { pop.innerHTML = '<div>사용량을 불러오는 중…</div>'; return; }
      if (!groups.length) { pop.innerHTML = '<div>사용량 정보를 가져오지 못했어요.</div>'; return; }
      const cur = currentGroup();
      pop.innerHTML = groups.map(g => `
        <div style="margin-bottom:8px">
          <div style="font-weight:600;margin-bottom:2px">${esc(g.name)}${g === cur ? ' <span style="opacity:.6;font-weight:400">· 현재 모델</span>' : ''}</div>
          ${g.buckets.map(b => `
            <div style="margin:4px 0">
              <div style="display:flex;justify-content:space-between;gap:12px"><span>${esc(b.name)}</span>
                <span style="font-variant-numeric:tabular-nums;font-weight:600">${b.remaining == null ? '-' : Math.round(b.remaining * 100) + '%'}</span></div>
              ${bar(b.remaining)}
              <div style="opacity:.65;font-size:11px">${esc(resetText(b.reset) || b.desc)}</div>
            </div>`).join('')}
        </div>`).join('') +
        `<div style="opacity:.5;font-size:11px">${new Date(fetchedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준</div>`;
    }
    function place() {
      if (!pop || !btn) return;
      const r = btn.getBoundingClientRect(), t = pop.getBoundingClientRect();
      let top = r.top - t.height - 8; if (top < 4) top = r.bottom + 8;
      pop.style.left = Math.max(4, Math.min(innerWidth - t.width - 4, r.left + r.width / 2 - t.width / 2)) + 'px';
      pop.style.top = top + 'px';
    }
    function closePop() { if (pop) { pop.remove(); pop = null; } }
    function togglePop() {
      if (pop) return closePop();
      pop = document.createElement('div');
      pop.setAttribute('role', 'tooltip');
      pop.setAttribute('data-ag-usage-pop', '1');
      pop.className = 'compact-tooltip surface-glass bg-card text-secondary-foreground border border-border rounded-md text-sm';
      pop.style.cssText += ';position:fixed;z-index:9000;width:280px;padding:10px 12px;line-height:1.45';
      document.body.appendChild(pop);
      fillPop(); place();
      load(true).then(() => place());
    }
    document.addEventListener('mousedown', e => { if (pop && !pop.contains(e.target) && !(btn && btn.contains(e.target))) closePop(); }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); }, true);
    window.addEventListener('resize', place);

    // ---- 붙이기·갱신 ----
    let scheduled = false;
    new MutationObserver(() => {
      if (scheduled) return; scheduled = true;
      requestAnimationFrame(() => { scheduled = false; if (ensureButton()) render(); });
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-model-label'] });
    setInterval(() => { if (document.visibilityState === 'visible') load(false); }, 60000);
    const init = () => { ensureButton(); load(false); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
  } catch (e) {
    try { console.warn('[ag-ko] usage gauge failed', e); } catch { }
  }
})();
