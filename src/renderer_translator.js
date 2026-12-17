
;/* ==== Antigravity 한글화 (renderer) ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const isRemotePreload = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    if (!/^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin) && !/^https?:\/\/localhost(:\d+)?$/.test(location.origin) && !isRemotePreload) return;
    if (window.__agKoInstalled) return;
    window.__agKoInstalled = true;

    const DICT = new Map(Object.entries(/*__DICT__*/{}));
    const TPL_SRC = /*__TPL__*/[];

    // 템플릿: {0} 자리 앞뒤 고정 문구로 빠르게 거른 뒤 정규식으로 맞춘다.
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const TPLS = [];
    for (const [en, ko] of TPL_SRC) {
      const parts = en.split(/\{(\d+)\}/);
      let re = '^', order = [];
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 0) re += esc(parts[i]);
        else { re += '(.+?)'; order.push(Number(parts[i])); }
      }
      re += '$';
      const prefix = parts[0], suffix = parts.length > 1 ? parts[parts.length - 1] : '';
      // 너무 일반적인 패턴은 건너뜀. 단, 가운데 고정 문구가 길고 뚜렷하면(예: " · Exited with code ") 허용
      const longestLit = Math.max(...parts.filter((_, i) => i % 2 === 0).map(x => x.trim().length));
      if (prefix.length + suffix.length < 3 && longestLit < 8) continue;
      TPLS.push({ re: new RegExp(re), order, ko, prefix, suffix });
    }

    const cache = new Map();
    const MONTHS = 'January February March April May June July August September October November December'.split(' ');
    function formatDate(value) {
      const date = /^([A-Za-z]+) (0?[1-9]|[12]\d|3[01]), (\d{4})$/.exec(value);
      const month = date && MONTHS.indexOf(date[1]) + 1;
      return month ? `${date[3]}년 ${month}월 ${Number(date[2])}일` : null;
    }
    function translateCore(s) {
      const isCt = typeof window !== 'undefined' && Boolean(window.__agCtActive);
      if (isCt && s.includes('서브에이전트')) {
        return s.replace(/서브에이전트/g, '스레드');
      }
      const hit = DICT.get(s);
      if (hit !== undefined) return isCt && hit.includes('서브에이전트') ? hit.replace(/서브에이전트/g, '스레드') : hit;
      if (s.length > 400 || !/[A-Za-z]/.test(s)) return null;
      // 경과 시간 "1h 2m 3s" / "4m 23s" (2개 이상 단위 조합만 한국어 변환; 단독 "10h"/"10m"/"10s"는 그대로 유지)
      const dur = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(s);
      const durParts = dur ? [dur[1] && dur[1] + '시간', dur[2] && dur[2] + '분', dur[3] && dur[3] + '초'].filter(Boolean) : [];
      if (durParts.length >= 2) return durParts.join(' ');
      // 컴퓨터 사용 스크린샷 읽기 문구 → 자연스러운 한국어 ("화면 확인 중" / "화면 확인 완료")
      if (/(?:screen|screenshot)_/i.test(s)) {
        const scrProgEn = /^(?:Reading|Viewing|Analyzing|Inspecting|Opening|Loading)\s+(?:[^\s"'<>|]*[\\/])?(?:screen|screenshot)_[A-Za-z0-9_-]+(?:\.(?:png|jpe?g|webp|bmp|gif))?(\s*(?:\.{2,}|…))?$/i.exec(s);
        if (scrProgEn) return '화면 확인 중' + (scrProgEn[1] || '');
        const scrProgKo = /^(?:[^\s"'<>|]*[\\/])?(?:screen|screenshot)_[A-Za-z0-9_-]+(?:\.(?:png|jpe?g|webp|bmp|gif))?\s*(?:파일을\s*)?(?:읽는\s*중|확인\s*중|분석\s*중|보는\s*중)(\s*(?:\.{2,}|…))?$/i.exec(s);
        if (scrProgKo) return '화면 확인 중' + (scrProgKo[1] || '');
        const scrDoneEn = /^(?:Read|Viewed|Analyzed|Inspected|Opened|Loaded)\s+(?:[^\s"'<>|]*[\\/])?(?:screen|screenshot)_[A-Za-z0-9_-]+(?:\.(?:png|jpe?g|webp|bmp|gif))?$/i.exec(s);
        if (scrDoneEn) return '화면 확인 완료';
        const scrDoneKo = /^(?:[^\s"'<>|]*[\\/])?(?:screen|screenshot)_[A-Za-z0-9_-]+(?:\.(?:png|jpe?g|webp|bmp|gif))?\s*(?:파일을\s*)?(?:읽음|읽기\s*완료|읽었습니다|확인함|확인\s*완료|분석함|분석\s*완료|봄)$/i.exec(s);
        if (scrDoneKo) return '화면 확인 완료';
      }
      // CT 안에서만 subagent / 서브에이전트 문구를 스레드로 통일
      if (isCt) {
        const timerSub = /^(?:Waiting\s+for\s+)?(?:(?:(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?\s+)?(timer))?(?:\s*,\s*)?(?:(\d+)\s+subagents?\s+running)?(?:\s+(대기\s*중))?(\s*(?:\.{2,}|…))?$/i.exec(s);
        if (timerSub && (timerSub[4] || timerSub[5])) {
          const parts = [];
          if (timerSub[4]) {
            const tStr = [timerSub[1] && timerSub[1] + '시간', timerSub[2] && timerSub[2] + '분', timerSub[3] && timerSub[3] + '초'].filter(Boolean).join(' ');
            parts.push(tStr ? `${tStr} 타이머` : '타이머');
          }
          if (timerSub[5]) parts.push(`${timerSub[5]}개 스레드 실행 중`);
          if (parts.length) {
            const hasWait = /^Waiting\s+for\s+/i.test(s) || Boolean(timerSub[6]);
            return parts.join(', ') + (hasWait ? ' 대기 중' : '') + (timerSub[7] || '');
          }
        }
        if (/^Waiting\s+for\s+subagents?(\s*(?:\.{2,}|…))?$/i.test(s)) {
          return s.replace(/^Waiting\s+for\s+subagents?/i, '스레드 대기 중');
        }
        if (/^Started\s+subagent\b/i.test(s)) {
          return s.replace(/^Started\s+subagent\b/i, '스레드 시작됨');
        }
        if (/^Subagent\s+completed\b/i.test(s)) {
          return s.replace(/^Subagent\s+completed\b/i, '스레드 완료됨');
        }
      }
      const cacheKey = (isCt ? 'ct:' : 'n:') + s;
      if (cache.has(cacheKey)) return cache.get(cacheKey);
      let out = null;
      for (const t of TPLS) {
        if (!s.startsWith(t.prefix) || !s.endsWith(t.suffix)) continue;
        const m = t.re.exec(s);
        if (!m) continue;
        const vals = {};
        t.order.forEach((n, i) => { vals[n] = m[i + 1]; });
        out = t.ko.replace(/\{(\d+)\}/g, (_, n) => (vals[n] !== undefined ? formatDate(vals[n]) || translateCore(vals[n]) || vals[n] : ''));
        break;
      }
      if (isCt) {
        if (out && out.includes('서브에이전트')) out = out.replace(/서브에이전트/g, '스레드');
        if (!out && /\bsubagents?\b/i.test(s)) out = s.replace(/\bsubagents?\b/gi, '스레드');
      }
      if (cache.size > 5000) cache.clear();
      cache.set(cacheKey, out);
      return out;
    }
    function translate(raw) {
      if (!raw) return null;
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
      const core = m[2];
      if (!core) return null;
      const t = translateCore(core);
      return t == null ? null : m[1] + t + m[3];
    }

    // 코드·입력창, 그리고 에이전트 답변·사용자 메시지 본문(내용물)은 번역하지 않는다.
    const CONTENT_SEL = '[data-markdown-root],[data-testid="user-message-content"],[data-testid="user-message-bubble"],[data-testid="browser-subagent-thinking"],[data-testid="side-question-followup-thinking"],[data-testid="vcs-commit-message"],[data-testid="automation-instructions-markdown"],[data-testid="pending-user-messages"],[data-testid="queued-messages-card"]';
    const SKIP_SEL = 'script,style,code,pre,textarea,input,kbd,samp,[contenteditable=""],[contenteditable="true"],.monaco-editor,.cm-editor,.xterm,[data-ag-ko-skip],' + CONTENT_SEL;
    function skipped(el) {
      try { return !!(el && el.closest && el.closest(SKIP_SEL)); } catch { return false; }
    }

    const done = new WeakMap(); // 텍스트 노드 → 우리가 넣은 값
    const orig = new WeakMap(); // 텍스트 노드 → 원래 영어 값
    const srcOf = n => (done.has(n) && done.get(n) === n.nodeValue ? (orig.has(n) ? orig.get(n) : n.nodeValue) : n.nodeValue);
    function setNode(n, en, v) { orig.set(n, en); done.set(n, v); if (n.nodeValue !== v) n.nodeValue = v; }

    // ---- 미번역 문구 수집: 메인 프로세스가 %APPDATA%\Antigravity\ko-missing.json 에 모은다 ----
    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch { }
    const missing = new Map();
    let missTimer = null;
    function noteMissing(text, el) {
      if (!ipc) return;
      const t = text.trim();
      if (t.length < 2 || t.length > 160 || missing.has(t) || missing.size > 3000) return;
      if (!/[A-Za-z]{2,}/.test(t) || /[가-힣]/.test(t)) return;
      if (/^[\w.-]+\.[a-z0-9]{1,5}$|^https?:|^[\w./\\:-]+$|[{}<>=\\]|^[A-Z0-9_]+$/.test(t)) return; // 파일명·경로·코드·상수
      if (/^(Gemini|Claude|GPT|Antigravity|GitHub|Google)\b[\w .-]*$/.test(t) && !/\s[a-z]/.test(t)) return; // 고유명
      let ctx = '';
      try { const c = el && el.closest('[data-testid]'); ctx = c ? c.getAttribute('data-testid') : ''; } catch { }
      missing.set(t, ctx);
      if (!missTimer) missTimer = setTimeout(() => {
        missTimer = null;
        try { ipc.send('ag-ko-missing', [...missing.entries()]); } catch { }
      }, 3000);
    }

    function doText(node) {
      const v = node.nodeValue;
      if (!v || done.get(node) === v) return;
      if (skipped(node.parentElement)) return;
      let t = translate(v);
      if (v === 'Update' && DICT.get('Update Available') === '업데이트 및 패치' &&
          node.parentElement?.closest('button[data-autofocus="true"]')) {
        const title = node.parentElement.closest('[role="dialog"]')?.querySelector('h1, h2, [role="heading"]');
        if (title && ['Update Available', '업데이트 및 패치'].includes(title.textContent.trim())) t = '업데이트 및 패치';
      }
      if (t != null && t !== v) setNode(node, v, t);
      else if (t == null) noteMissing(v, node.parentElement);
    }

    // 여러 텍스트 노드로 쪼개진 문구(예: "Turn ", n, " of ", m)를 요소 단위로 맞춘다.
    const joinedEls = new WeakSet();
    function doJoined(el) {
      if (!el || !el.childNodes || el.childNodes.length < 2 || el.childNodes.length > 12) return;
      for (const c of el.childNodes) if (c.nodeType !== 3) return;
      if (skipped(el)) return;
      const nodes = [...el.childNodes];
      const srcs = nodes.map(srcOf);
      const joined = srcs.join('');
      const t = translate(joined);
      if (t == null || t === joined) {
        // 예전에 합쳐 번역했는데 이제 맞지 않으면 원문으로 되돌린 뒤 개별 번역
        if (joinedEls.has(el)) {
          joinedEls.delete(el);
          nodes.forEach((n, i) => { done.delete(n); if (n.nodeValue !== srcs[i]) n.nodeValue = srcs[i]; doText(n); });
        }
        return;
      }
      joinedEls.add(el);
      nodes.forEach((n, i) => setNode(n, srcs[i], i === 0 ? t : ''));
    }

    // 문구가 <span> 등 여러 인라인 요소에 나뉘어 있는 경우(예: <span>No</span> <b>automations</b> yet)
    const INLINE = /^(SPAN|B|STRONG|EM|I|SMALL|MARK|U|A|LABEL)$/;
    const UPDATE_BUTTON = '[data-testid="app-update-button"],[data-testid="manual-update-button"]';
    const deepDone = new WeakMap();
    function doDeep(el) {
      if (!el || el.nodeType !== 1 || el.childElementCount === 0 || el.childElementCount > 6) return;
      if (skipped(el)) return;
      // The update label and the native icon/arrow are separate targets even when both are spans.
      if (el.matches(UPDATE_BUTTON)) return;
      const texts = [];
      const ok = (function collect(e) {
        for (const c of e.childNodes) {
          if (c.nodeType === 3) texts.push(c);
          else if (c.nodeType === 1) { if (!INLINE.test(c.tagName) || c.childElementCount > 0 || c.hasAttribute('data-ag-price-icon')) return false; if (!collect(c)) return false; }
        }
        return true;
      })(el);
      if (!ok || texts.length < 2 || texts.length > 12) return;
      const srcs = texts.map(srcOf);
      const joined = srcs.join('').replace(/\s+/g, ' ').trim();
      if (!joined || joined.length > 300) return;
      const t = translateCore(joined);
      if (t == null || t === joined) return;
      // 이미 맞게 바뀌어 있으면(첫 노드=번역, 나머지=빈칸) 건드리지 않는다. React 가 일부를 다시 그렸으면 다시 맞춘다.
      if (deepDone.get(el) === joined && texts.every((n, i) => n.nodeValue === (i === 0 ? t : ''))) return;
      deepDone.set(el, joined);
      texts.forEach((n, i) => setNode(n, srcs[i], i === 0 ? t : ''));
    }

    const ATTRS = ['placeholder', 'data-placeholder', 'aria-placeholder', 'title', 'aria-label', 'data-tooltip', 'data-title', 'alt'];
    function doAttrs(el) {
      try { if (el.closest && el.closest('code,pre,.monaco-editor,.cm-content,.xterm')) return; } catch {}
      for (const a of ATTRS) {
        const v = el.getAttribute && el.getAttribute(a);
        if (!v) continue;
        const t = translate(v);
        if (t != null && t !== v) el.setAttribute(a, t);
      }
    }

    function walk(root) {
      if (!root) return;
      if (root.nodeType === 3) { doText(root); const p = root.parentElement; doJoined(p); doDeep(p); if (p) doDeep(p.parentElement); return; }
      if (root.nodeType !== 1 && root.nodeType !== 11) return;
      if (root.nodeType === 1) { if (skipped(root)) return; doAttrs(root); }
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      let n;
      const parents = new Set();
      while ((n = tw.nextNode())) {
        if (n.nodeType === 3) { doText(n); if (n.parentElement) parents.add(n.parentElement); }
        else { doAttrs(n); if (n.shadowRoot) { walk(n.shadowRoot); observe(n.shadowRoot); } }
      }
      parents.forEach(p => { doJoined(p); doDeep(p); doDeep(p.parentElement); });
    }

    let queue = new Set(), scheduled = false;
    function flush() {
      scheduled = false;
      const q = queue; queue = new Set();
      for (const n of q) { try { walk(n); } catch (e) { /* 무시 */ } }
      try { const tt = translate(document.title); if (tt && tt !== document.title) document.title = tt; } catch {}
    }
    function enqueue(n) {
      queue.add(n);
      if (!scheduled) { scheduled = true; (window.requestAnimationFrame || setTimeout)(flush); }
    }

    const observed = new WeakSet();
    function observe(root) {
      if (observed.has(root)) return;
      observed.add(root);
      new MutationObserver(muts => {
        for (const m of muts) {
          if (m.type === 'characterData') enqueue(m.target);
          else if (m.type === 'attributes') { if (m.target.nodeType === 1) doAttrs(m.target); }
          else { m.addedNodes.forEach(enqueue); if (m.target.nodeType === 1) doJoined(m.target); }
        }
      }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    }

    function start() {
      if (!document.documentElement) return setTimeout(start, 10);
      if (!document.getElementById('ag-ko-ui-style')) {
        const style = document.createElement('style');
        style.id = 'ag-ko-ui-style';
        // 대화 목록 호버 시 실수로 누르기 쉬운 보관 아이콘 버튼을 숨긴다(더보기/우클릭 메뉴에서는 계속 보관 가능).
        style.textContent = '[data-testid="conversation-archive-button"] { display: none !important; }';
        (document.head || document.documentElement).append(style);
      }
      observe(document.documentElement);
      enqueue(document.documentElement);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] translator failed', e); } catch {}
  }
})();
