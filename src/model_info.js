
;/* ==== Antigravity 한글화: 모델 메뉴에 가격·성능 점수 표시 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemotePreload = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    if (!/^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin) && !/^https?:\/\/localhost(:\d+)?$/.test(location.origin) && !isRemotePreload) return;
    if (window.__agKoModelInfo) return;
    window.__agKoModelInfo = true;

    const MODELS = /*__MODELS__*/{ families: [] };
    const FAM = MODELS.families;
    const EFFORT_KO = { low: '낮음', medium: '중간', high: '높음', xhigh: '매우 높음', max: '최대' };
    const ORCH = { Neon: 'Gemini 4 Neon', Carbon: 'Gemini 4 Carbon', Argon: 'Gemini 4 Argon', Helium: 'Gemini 4 Helium' };

    const money = v => '$' + (v >= 1000 ? Math.round(v).toLocaleString('en-US') : v < 1 ? v.toFixed(2) : String(Math.round(v * 100) / 100));
    function priceNow(f) {
      const p = f.price;
      if (p.until && Date.now() >= Date.parse(p.until + 'T00:00:00')) return { in: p.next.in, out: p.next.out, changed: null };
      return { in: p.in, out: p.out, changed: p.until ? { date: p.until, in: p.next.in, out: p.next.out } : null };
    }
    // 비쌈 점수: 지수 측정에 쓴 출력 토큰 × 현재 출력 단가 → 앱에서 고를 수 있는 선택지 중 최댓값을 100 으로.
    function runCost(f, e) { const d = f.efforts[e]; return d && d.tok ? d.tok * priceNow(f).out : null; }
    function maxCost() {
      let m = 0;
      for (const f of FAM) for (const e of f.offered) { const c = runCost(f, e); if (c && c > m) m = c; }
      return m || 1;
    }
    const costScore = (f, e) => { const c = runCost(f, e); return c == null ? null : Math.max(1, Math.round(100 * c / maxCost())); };
    const bar = s => s == null ? '' : '■'.repeat(Math.round(s / 10)) + '□'.repeat(10 - Math.round(s / 10));

    function findFamily(label, row) {
      if (!label) return null;
      const clean = String(label).replace(/^[\s✦•●·○◉]+/, '').trim();
      if (!clean) return null;
      if (/Orchestrator|오케스트레이터/.test(clean)) {
        const txt = (row && row.textContent) || clean;
        const k = Object.keys(ORCH).find(n => txt.includes(n));
        const f = k && FAM.find(x => x.key === ORCH[k]);
        return f ? { f, orch: k } : null;
      }
      const cleanLow = clean.toLowerCase();
      let best = null;
      let bestLen = 0;
      for (const x of FAM) {
        const names = [x.key, ...(Array.isArray(x.aliases) ? x.aliases : [])];
        for (const n of names) {
          if (typeof n !== 'string' || !n) continue;
          if (cleanLow.startsWith(n.toLowerCase()) && n.length > bestLen) {
            best = x;
            bestLen = n.length;
          }
        }
      }
      return best ? { f: best } : null;
    }
    function rowLabel(row) {
      if (!row) return null;
      const b = row.querySelector('[data-model-base]');
      return (b && b.getAttribute('data-model-base')) || row.getAttribute('data-model-label') || null;
    }

    // ---- 내용 만들기: [{t, s}] (s: 'b' 굵게, 'd' 흐리게, 'h' 머리말) ----
    function priceRows(f) {
      const p = priceNow(f);
      const rows = [{ t: `입력 ${money(p.in)} · 출력 ${money(p.out)} / 100만 토큰`, s: 'b' }];
      if (p.changed) {
        const d = new Date(p.changed.date + 'T00:00:00');
        rows.push({ t: `${d.getMonth() + 1}/${d.getDate()}부터 입력 ${money(p.changed.in)} · 출력 ${money(p.changed.out)}`, s: 'd' });
      }
      return rows;
    }
    function familyRows(info) {
      const { f } = info;
      const rows = [...priceRows(f), { t: '생각 강도: 성능 · 비쌈', s: 'h' }];
      for (const e of f.offered) {
        const d = f.efforts[e];
        const cs = costScore(f, e);
        rows.push({ t: `${EFFORT_KO[e]}: ${d && d.score != null ? d.score : '-'} · ${cs != null ? cs : '-'}` });
      }
      return rows;
    }
    function effortRows(info, e) {
      const { f, orch } = info;
      const d = f.efforts[e];
      const cs = costScore(f, e);
      return [
        { t: `${orch ? '오케스트레이터(' + orch + ')' : f.key} · ${EFFORT_KO[e] || e}`, s: 'h' },
        { t: `성능 ${d && d.score != null ? d.score + '  ' + bar(d.score) : '-'}`, s: 'b' },
        { t: `비쌈 ${cs != null ? cs + '  ' + bar(cs) : '-'}`, s: 'b' },
        ...priceRows(f).map(r => ({ t: r.t, s: 'd' })),
      ];
    }

    function buildBox(rows, divider) {
      const box = document.createElement('div');
      box.setAttribute('data-ag-price', '1');
      box.setAttribute('data-ag-ko-skip', '1');
      box.style.cssText = 'font-size:12px;line-height:1.55;max-width:300px;white-space:normal;text-align:left' +
        (divider ? ';margin-top:6px;padding-top:6px;border-top:1px solid rgba(127,127,127,.3)' : '');
      for (const r of rows) {
        const d = document.createElement('div');
        d.textContent = r.t;
        if (r.s === 'b') d.style.fontWeight = '600';
        if (r.s === 'h') { d.style.fontWeight = '600'; d.style.marginTop = '4px'; }
        if (r.s === 'd') { d.style.opacity = '0.7'; d.style.fontSize = '11px'; }
        box.appendChild(d);
      }
      return box;
    }

    // ---- 직접 띄우는 툴팁 ----
    let ownTip = null, ownAnchor = null;
    function showOwnTip(anchor, rows, side) {
      hideOwnTip();
      ownTip = document.createElement('div');
      ownTip.setAttribute('role', 'tooltip');
      ownTip.setAttribute('data-ag-ko-skip', '1');
      ownTip.className = 'compact-tooltip surface-glass bg-card text-secondary-foreground border border-border rounded-md px-2 py-1 text-sm';
      ownTip.style.cssText += ';position:fixed;z-index:9000;pointer-events:none;max-width:320px;padding:6px 8px';
      ownTip.appendChild(buildBox(rows, false));
      document.body.appendChild(ownTip);
      ownAnchor = anchor;
      const r = anchor.getBoundingClientRect(), t = ownTip.getBoundingClientRect();
      let left, top;
      if (side === 'right') {
        left = r.right + 8; if (left + t.width > innerWidth - 4) left = r.left - t.width - 8;
        top = Math.min(Math.max(4, r.top - 4), innerHeight - t.height - 4);
      } else {
        left = Math.max(4, Math.min(innerWidth - t.width - 4, r.left + r.width / 2 - t.width / 2));
        top = r.top - t.height - 6; if (top < 4) top = r.bottom + 6;
      }
      ownTip.style.left = left + 'px';
      ownTip.style.top = top + 'px';
    }
    function hideOwnTip() { if (ownTip) { ownTip.remove(); ownTip = null; ownAnchor = null; } }

    // ---- 마우스 추적: 모델 행 / 생각 강도 항목 ----
    let hoverRow = null, lastModelRow = null;
    document.addEventListener('mouseover', ev => {
      const tg = ev.target;
      if (!tg || !tg.closest) return;
      try {
        const item = tg.closest('[role="menuitemradio"], [role="menuitem"]');
        const opt = item && item.querySelector('[data-testid="model-selector-effort-option"], [data-effort]');
        if (opt) {
          if (ownAnchor === item) return;
          const menu = item.closest('[role="menu"]');
          const parentRow = (menu && document.getElementById(menu.getAttribute('aria-labelledby') || '')) || lastModelRow;
          const info = findFamily(rowLabel(parentRow), parentRow);
          let ef = String(opt.getAttribute('data-effort') || '').toLowerCase().replace(/[^a-z]/g, '');
          if (ef === 'extrahigh' || ef === 'veryhigh') ef = 'xhigh';
          if (info) showOwnTip(item, effortRows(info, ef), 'right');
          return;
        }
        const row = tg.closest('[role="menuitem"]');
        hoverRow = row && rowLabel(row) ? row : null;
        if (hoverRow && findFamily(rowLabel(hoverRow), hoverRow)) lastModelRow = hoverRow;
        if (ownAnchor && !ownAnchor.contains(tg) && !(tg.closest('[data-ag-price-icon]'))) hideOwnTip();
      } catch { }
    }, true);

    // 원래 ⓘ 툴팁에 덧붙이기
    function augmentTooltip(tip) {
      if (tip === ownTip || !hoverRow || tip.querySelector('[data-ag-price]')) return;
      const info = findFamily(rowLabel(hoverRow), hoverRow);
      if (!info) return;
      const inner = tip.firstElementChild || tip;
      inner.style.maxWidth = '300px';
      tip.style.maxWidth = '320px';
      inner.appendChild(buildBox(familyRows(info), true));
    }
    // ⓘ 가 없는 행(Claude 등)에 ⓘ 추가 (Trusted Types 호환을 위해 innerHTML 대신 SVG DOM 생성)
    const ICON_PATH = 'M450-290h60v-230h-60v230Zm30-290q13 0 21.5-8.5T510-610q0-13-8.5-21.5T480-640q-13 0-21.5 8.5T450-610q0 13 8.5 21.5T480-580Zm0 500q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Z';
    function makeIconSvg() {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('width', '12');
      svg.setAttribute('height', '12');
      svg.setAttribute('viewBox', '0 -960 960 960');
      svg.setAttribute('fill', 'currentColor');
      svg.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', ICON_PATH);
      svg.appendChild(p);
      return svg;
    }
    function decorateRow(row) {
      if (row.querySelector('[data-ag-price-icon]') || row.querySelector('[data-tooltip-id]')) return;
      if (!findFamily(rowLabel(row), row)) return;
      const host = row.firstElementChild;
      if (!host) return;
      const ic = document.createElement('span');
      ic.setAttribute('data-ag-price-icon', '1');
      ic.style.cssText = 'display:inline-flex;align-items:center;opacity:.7;flex:none;cursor:help';
      ic.appendChild(makeIconSvg());
      ic.addEventListener('mouseenter', () => { const info = findFamily(rowLabel(row), row); if (info) showOwnTip(ic, familyRows(info), 'top'); });
      ic.addEventListener('mouseleave', hideOwnTip);
      host.appendChild(ic);
    }
    function scan(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.matches('[role="tooltip"]')) augmentTooltip(root);
      root.querySelectorAll('[role="tooltip"]').forEach(augmentTooltip);
      const rows = root.matches('[role="menuitem"]') ? [root] : [...root.querySelectorAll('[role="menuitem"]')];
      rows.forEach(r => { if (rowLabel(r)) decorateRow(r); });
    }
    new MutationObserver(muts => {
      for (const m of muts) m.addedNodes.forEach(n => { try { scan(n); } catch { } });
      if (ownAnchor && !ownAnchor.isConnected) hideOwnTip();
    }).observe(document, { childList: true, subtree: true });
    const init = () => { try { if (document.body) scan(document.body); } catch { } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
  } catch (e) {
    try { console.warn('[ag-ko] model info failed', e); } catch { }
  }
})();
