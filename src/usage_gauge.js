
;/* ==== Antigravity 한글화 패치: 입력창 남은 사용량 게이지 ==== */
// 모델 선택 버튼 옆에 남은 사용량을 동그라미 게이지로 보여 주고, 누르면 사용량 글자와 가로 게이지가 담긴 툴팁을 띄운다.
// 데이터: 앱이 설정 화면에서 쓰는 로컬 언어 서버 RPC(RetrieveUserQuotaSummary)를 같은 방식으로 호출한다.
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemoteWeb = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin) && !isRemoteWeb) return;
    if (window.__agKoUsage) return;
    window.__agKoUsage = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}
    if (isRemoteWeb && ipc) {
      document.addEventListener('pointerdown', () => { try { ipc.send('ag-ko-remote-view-focus'); } catch {} }, true);
      // 서브프레임(iframe)에서 요청하는 사용량 조회를 최상위 프레임의 IPC로 중계한다.
      if (window === window.top) {
        window.addEventListener('message', async (ev) => {
          if (ev.data?.type === 'ag-ko-subframe-quota-req' && ev.source) {
            const data = await ipc.invoke('ag-ko-get-quota', Boolean(ev.data.force)).catch(() => null);
            try { ev.source.postMessage({ type: 'ag-ko-subframe-quota-res', id: ev.data.id, data }, '*'); } catch {}
          } else if (ev.data?.type === 'ag-ko-subframe-focus') {
            try { ipc.send('ag-ko-remote-view-focus'); } catch {}
          }
        });
      }
    } else if (isRemoteWeb && window !== window.top) {
      document.addEventListener('pointerdown', () => { try { window.top.postMessage({ type: 'ag-ko-subframe-focus' }, '*'); } catch {} }, true);
    }

    function requestQuotaFromTop(force) {
      return new Promise(resolve => {
        const id = Math.random().toString(36).slice(2);
        const timer = setTimeout(() => { window.removeEventListener('message', onMsg); resolve(null); }, 4000);
        const onMsg = ev => {
          if (ev.data?.type === 'ag-ko-subframe-quota-res' && ev.data.id === id) {
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve(ev.data.data || null);
          }
        };
        window.addEventListener('message', onMsg);
        try { window.top.postMessage({ type: 'ag-ko-subframe-quota-req', id, force: Boolean(force) }, '*'); }
        catch { clearTimeout(timer); window.removeEventListener('message', onMsg); resolve(null); }
      });
    }

    const RPC = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';
    const UUID_RE = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i;
    const MEDIA_CFG_KEY = 'ag_ko_remote_media_cfg';
    let csrf = null, groups = null, fetchedAt = 0, inflight = null;
    const ctUsageCache = new Map(); // convId -> usage result
    let ctUsage = null, ctUsageConvId = '', ctUsageLoading = false, ctUsageError = '', cachedRemoteMediaCfg = null;

    function ensureSpinnerStyle() {
      if (document.getElementById('ag-ko-usage-spin-style')) return;
      const st = document.createElement('style');
      st.id = 'ag-ko-usage-spin-style';
      st.textContent = '@keyframes ag-ko-usage-spin{to{transform:rotate(360deg)}}.ag-ko-usage-spin{display:inline-block;width:12px;height:12px;border:2px solid rgba(129,140,248,.28);border-top-color:#818cf8;border-radius:50%;animation:ag-ko-usage-spin .75s linear infinite;flex-shrink:0}';
      (document.head || document.documentElement).appendChild(st);
    }

    if (isRemoteWeb) {
      window.addEventListener('message', ev => {
        if (ev && ev.data && ev.data.type === 'AG_KO_REMOTE_MEDIA_CFG' && ev.data.cfg) {
          const c = ev.data.cfg;
          cachedRemoteMediaCfg = {
            ...c,
            url: String(c.url || '').trim().replace(/\/+$/, ''),
            token: String(c.token || '').trim(),
          };
        }
      });
    }

    function getCurrentConvId() {
      const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
      if (view) {
        const cid = view.getAttribute('data-cascade-id') || '';
        if (UUID_RE.test(cid)) return cid;
      }
      const m = UUID_RE.exec((location.pathname || '') + ' ' + (location.search || '') + ' ' + (location.hash || ''));
      return m ? m[1] : '';
    }

    function getRemoteMediaCfg() {
      let base = cachedRemoteMediaCfg || window.__agKoRemoteMediaCfg || null;
      if (!base) {
        try {
          const raw = localStorage.getItem(MEDIA_CFG_KEY);
          if (raw) base = JSON.parse(raw);
        } catch {}
      }
      if (!base) return null;
      if (typeof window.__agKoResolveMediaCfg === 'function') {
        const resolved = window.__agKoResolveMediaCfg(base);
        if (resolved && resolved.url) return resolved;
      }
      const url = String(base.url || '').trim().replace(/\/+$/, '');
      const token = String(base.token || '').trim();
      return url ? { url, token } : null;
    }

    async function loadCtUsage() {
      const convId = getCurrentConvId();
      ctUsageConvId = convId;
      ctUsageError = '';
      if (!convId || isRemoteWeb || !ipc) {
        ctUsage = null;
        ctUsageLoading = false;
        return null;
      }
      // 직전 캐시가 있으면 0ms 즉시 표시하고 백그라운드에서 최신값 갱신
      const cached = ctUsageCache.get(convId) || null;
      ctUsage = cached;
      ctUsageLoading = true;
      if (pop) { fillPop(); place(); }
      try {
        const res = await ipc.invoke('ag-ko-proj-usage', { conversationId: convId, windowDays: 7 });
        if (ctUsageConvId === convId) {
          if (res && res.isControlTower) {
            ctUsage = res;
            ctUsageCache.set(convId, res);
            if (ctUsageCache.size > 30) {
              const firstKey = ctUsageCache.keys().next().value;
              ctUsageCache.delete(firstKey);
            }
          } else {
            ctUsage = null;
            ctUsageCache.delete(convId);
          }
          ctUsageError = '';
        }
      } catch {
        if (ctUsageConvId === convId) {
          if (!ctUsage) ctUsageError = '최근 7일 토큰 사용량을 불러오지 못했어요.';
        }
      } finally {
        if (ctUsageConvId === convId) ctUsageLoading = false;
      }
      if (pop) { fillPop(); place(); }
      return ctUsage;
    }

    function makeCtLoadingSection() {
      ensureSpinnerStyle();
      const sec = document.createElement('div');
      sec.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid rgba(127,127,127,.22)';
      const head = document.createElement('div');
      head.style.cssText = 'font-weight:600;font-size:12px;color:#c7d2fe;margin-bottom:4px';
      head.textContent = '컨트롤 타워 · 최근 7일 토큰 사용량';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:11.5px;opacity:.8';
      if (ctUsageError) {
        row.style.color = '#fca5a5';
        row.textContent = ctUsageError;
      } else {
        const sp = document.createElement('span');
        sp.className = 'ag-ko-usage-spin';
        const txt = document.createElement('span');
        txt.textContent = '최근 7일 토큰 사용량 불러오는 중…';
        row.append(sp, txt);
      }
      sec.append(head, row);
      return sec;
    }

    function appendCtSectionIfNeeded() {
      if (!pop) return;
      if (ctUsage && ctUsage.isControlTower) {
        pop.appendChild(makeCtSection(ctUsage));
      } else if (!isRemoteWeb && ipc && ctUsageConvId && (ctUsageLoading || ctUsageError)) {
        pop.appendChild(makeCtLoadingSection());
      }
    }

    function fmtTok(n) {
      const v = Number(n || 0);
      const isEn = Boolean(window.__AG_KO_DISABLED__ || (window.__AG_REMOTE_CONFIG__ && window.__AG_REMOTE_CONFIG__.enableKoTranslator === false));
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
    function fmtExact(n) {
      return Number(n || 0).toLocaleString('ko-KR');
    }
    function makeCtSection(u) {
      const sec = document.createElement('div');
      sec.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid rgba(127,127,127,.22)';

      const head = document.createElement('div');
      head.style.cssText = 'display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:6px';
      const titleWrap = document.createElement('div');
      titleWrap.style.cssText = 'font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      titleWrap.textContent = '컨트롤 타워 사용량';
      const winTag = document.createElement('span');
      winTag.style.cssText = 'opacity:.6;font-weight:400;font-size:11px';
      winTag.textContent = ` (스레드 포함 · ${u.windowDays || 7}일)`;
      titleWrap.appendChild(winTag);

      const totNum = Number(u.totalTokens || 0);
      const tot = document.createElement('span');
      tot.style.cssText = 'font-variant-numeric:tabular-nums;font-weight:700;color:#93c5fd;flex:none';
      tot.textContent = `${fmtTok(totNum)} (${totNum > 0 ? '100%' : '0%'})`;
      tot.title = `전체 ${fmtExact(totNum)} (입력 ${fmtExact(u.inputTokens)} · 캐시 ${fmtExact(u.cacheReadTokens)} · 출력 ${fmtExact(u.outputTokens)})`;
      head.append(titleWrap, tot);
      sec.appendChild(head);

      const list = document.createElement('div');
      list.style.cssText = 'display:flex;flex-direction:column;gap:5px;max-height:170px;overflow-y:auto;padding-right:2px';

      const baseTotal = Math.max(1, totNum);
      const rows = [
        { label: `본체 · ${u.controlTower?.title || u.title || '컨트롤 타워'}`, data: u.controlTower || {}, accent: '#60a5fa' },
        ...((u.threads || []).map(t => ({ label: t.title || '스레드', data: t, accent: '#a78bfa' }))),
      ];

      for (const item of rows) {
        const d = item.data || {};
        const tok = Number(d.totalTokens || 0);
        const pct = totNum > 0 ? Math.min(100, (tok / baseTotal) * 100) : 0;
        const pctLabel = totNum > 0 ? `${pct.toFixed(1)}%` : '0%';

        const rowWrap = document.createElement('div');
        rowWrap.title = `${item.label}\n합계 ${fmtExact(tok)} (${pctLabel}) · 입력 ${fmtExact(d.inputTokens)} · 캐시 ${fmtExact(d.cacheReadTokens)} · 출력 ${fmtExact(d.outputTokens)}`;

        const rTop = document.createElement('div');
        rTop.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px';
        const rName = document.createElement('span');
        rName.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.9';
        rName.textContent = item.label;
        const rVal = document.createElement('span');
        rVal.style.cssText = 'font-variant-numeric:tabular-nums;font-size:11px;opacity:.85;flex:none';
        rVal.textContent = `${fmtTok(tok)} (${pctLabel})`;
        rTop.append(rName, rVal);

        const track = document.createElement('div');
        track.style.cssText = 'height:5px;border-radius:2px;background:rgba(127,127,127,.22);overflow:hidden;margin-top:2px';
        const fill = document.createElement('div');
        fill.style.cssText = `height:100%;width:${tok > 0 ? Math.max(2, pct).toFixed(1) : '0'}%;background:${item.accent}`;
        track.appendChild(fill);

        rowWrap.append(rTop, track);
        list.appendChild(rowWrap);
      }

      sec.appendChild(list);
      return sec;
    }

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
          } else if (isRemoteWeb && window !== window.top) {
            j = await requestQuotaFromTop(!!force);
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

    // ---- 동그라미 게이지 (Trusted Types 호환: innerHTML 대신 DOM 생성) ----
    let btn = null;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    function ringEl(f) {
      const r = 8, c = 2 * Math.PI * r, v = f == null ? 0 : Math.max(0, Math.min(1, f));
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('width', '22');
      svg.setAttribute('height', '22');
      svg.setAttribute('viewBox', '0 0 22 22');
      svg.setAttribute('aria-hidden', 'true');
      const bg = document.createElementNS(SVG_NS, 'circle');
      bg.setAttribute('cx', '11'); bg.setAttribute('cy', '11'); bg.setAttribute('r', String(r));
      bg.setAttribute('fill', 'none'); bg.setAttribute('stroke', 'currentColor');
      bg.setAttribute('stroke-opacity', '.2'); bg.setAttribute('stroke-width', '3');
      const fg = document.createElementNS(SVG_NS, 'circle');
      fg.setAttribute('cx', '11'); fg.setAttribute('cy', '11'); fg.setAttribute('r', String(r));
      fg.setAttribute('fill', 'none'); fg.setAttribute('stroke', color(f));
      fg.setAttribute('stroke-width', '3'); fg.setAttribute('stroke-linecap', 'round');
      fg.setAttribute('stroke-dasharray', `${(c * v).toFixed(2)} ${c.toFixed(2)}`);
      fg.setAttribute('transform', 'rotate(-90 11 11)');
      svg.append(bg, fg);
      return svg;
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
      const pct = f == null ? '' : `${Math.round(f * 100)}%`;
      const sig = `${color(f)}|${pct}`;
      if (btn.__agHtml === sig) return; // 바뀐 게 없으면 DOM 을 건드리지 않는다(관찰자 무한 반복 방지)
      btn.__agHtml = sig;
      const sp = document.createElement('span');
      sp.style.fontVariantNumeric = 'tabular-nums';
      sp.textContent = pct;
      btn.replaceChildren(ringEl(f), sp);
      btn.setAttribute('aria-label', g ? `남은 사용량 ${pct || '알 수 없음'}` : '남은 사용량');
      if (pop) fillPop();
    }

    // ---- 툴팁(누르면 열림) ----
    let pop = null;
    function barEl(f) {
      const v = f == null ? 0 : Math.max(0, Math.min(1, f));
      const outer = document.createElement('div');
      outer.style.cssText = 'height:8px;border-radius:2px;background:rgba(127,127,127,.25);overflow:hidden;margin:3px 0 2px';
      const inner = document.createElement('div');
      inner.style.cssText = `height:100%;width:${(v * 100).toFixed(1)}%;background:${color(f)}`;
      outer.appendChild(inner);
      return outer;
    }
    function fillPop() {
      if (!pop) return;
      pop.textContent = '';
      if (!groups) {
        const d = document.createElement('div');
        d.textContent = '사용량을 불러오는 중…';
        pop.appendChild(d);
        appendCtSectionIfNeeded();
        return;
      }
      if (!groups.length) {
        const d = document.createElement('div');
        d.textContent = '사용량 정보를 가져오지 못했어요.';
        pop.appendChild(d);
        appendCtSectionIfNeeded();
        return;
      }
      const HIDE_USAGE_GROUP_RE = /claude|gpt|chatgpt|클로드|챗지피티/i;
      const visibleGroups = groups.filter(g => !HIDE_USAGE_GROUP_RE.test(String(g?.name || '')));
      const cur = currentGroup();
      for (const g of visibleGroups) {
        const visibleBuckets = (g.buckets || []).filter(b => !HIDE_USAGE_GROUP_RE.test(String(b?.name || '')));
        if (!visibleBuckets.length) continue;
        const gWrap = document.createElement('div');
        gWrap.style.marginBottom = '8px';
        const gTitle = document.createElement('div');
        gTitle.style.cssText = 'font-weight:600;margin-bottom:2px';
        gTitle.textContent = g.name;
        if (g === cur) {
          const curTag = document.createElement('span');
          curTag.style.cssText = 'opacity:.6;font-weight:400';
          curTag.textContent = ' · 현재 모델';
          gTitle.appendChild(curTag);
        }
        gWrap.appendChild(gTitle);
        for (const b of visibleBuckets) {
          const bWrap = document.createElement('div');
          bWrap.style.margin = '4px 0';
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;justify-content:space-between;gap:12px';
          const bName = document.createElement('span');
          bName.textContent = b.name;
          const bVal = document.createElement('span');
          bVal.style.cssText = 'font-variant-numeric:tabular-nums;font-weight:600';
          bVal.textContent = b.remaining == null ? '-' : `${Math.round(b.remaining * 100)}%`;
          row.append(bName, bVal);
          const sub = document.createElement('div');
          sub.style.cssText = 'opacity:.65;font-size:11px';
          sub.textContent = resetText(b.reset) || b.desc || '';
          bWrap.append(row, barEl(b.remaining), sub);
          gWrap.appendChild(bWrap);
        }
        pop.appendChild(gWrap);
      }
      appendCtSectionIfNeeded();
      const foot = document.createElement('div');
      foot.style.cssText = 'opacity:.5;font-size:11px;margin-top:6px';
      foot.textContent = `${new Date(fetchedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} 기준`;
      pop.appendChild(foot);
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
      pop.style.cssText += ';position:fixed;z-index:9000;width:300px;max-height:calc(100vh - 24px);overflow-y:auto;padding:10px 12px;line-height:1.45';
      document.body.appendChild(pop);
      const cid = getCurrentConvId();
      ctUsageConvId = cid;
      ctUsageError = '';
      ctUsage = cid ? (ctUsageCache.get(cid) || null) : null;
      ctUsageLoading = Boolean(cid && !isRemoteWeb && ipc);
      fillPop(); place();
      load(true).then(() => place());
      loadCtUsage();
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
