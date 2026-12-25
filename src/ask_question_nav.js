;/* ==== Antigravity KO: ask_question Multi-Question Prev/Jump Navigation Bar ==== */
(function () {
  'use strict';

  const STYLE_ID = 'ag-ko-ask-nav-style';
  const BAR_TESTID = 'ag-ko-ask-nav-bar';
  const FORBIDDEN_NAV_TESTID_RE = /^(?:interaction-continue-button|interaction-skip-button|ask-question-collapse-button|ask-question-dismiss-button|ag-ko-ask-nav-bar)$/i;
  const SAFE_ICON_TEXT_RE = /^(?:arrow_back|arrow_forward|chevron_left|chevron_right|navigate_before|navigate_next|[‹›←→<>])?$/i;
  const cardStateMap = new WeakMap();

  function parseAskQuestionProgress(rawText) {
    const txt = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!txt) return null;
    // 한국어 "3개 중 2", "총 4개 중 1"
    let m = /(\d+)\s*개\s*중\s*(\d+)/.exec(txt);
    if (m) {
      const total = Number(m[1]);
      const current = Number(m[2]);
      if (Number.isInteger(total) && Number.isInteger(current) && total >= 2 && current >= 1 && current <= total) {
        return { current, total };
      }
      return null;
    }
    // 영어/슬래시 "1 of 3", "2 / 3", "3/4"
    m = /(\d+)\s*(?:\/|of)\s*(\d+)/i.exec(txt);
    if (m) {
      const current = Number(m[1]);
      const total = Number(m[2]);
      if (Number.isInteger(total) && Number.isInteger(current) && total >= 2 && current >= 1 && current <= total) {
        return { current, total };
      }
    }
    return null;
  }

  function isSafeNativeNavButton(el) {
    if (!el || String(el.tagName || '').toUpperCase() !== 'BUTTON') return false;
    const tid = String(el.getAttribute?.('data-testid') || '').trim();
    if (tid && FORBIDDEN_NAV_TESTID_RE.test(tid)) return false;
    if (el.getAttribute?.('data-ag-ask-action') || el.getAttribute?.('data-ag-ask-idx')) return false;
    const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    return SAFE_ICON_TEXT_RE.test(txt);
  }

  function findNativePrevNextButtons(progressEl) {
    if (!progressEl || !progressEl.parentElement) return { prevBtn: null, nextBtn: null };
    const parent = progressEl.parentElement;
    const kids = Array.from(parent.children || []);
    const pIdx = kids.indexOf(progressEl);
    if (pIdx < 0) return { prevBtn: null, nextBtn: null };

    // pyd 원본 구조: <div class="flex items-center gap-1 shrink-0"><button(arrow_back) /><span data-testid="ask-question-progress" /><button(arrow_forward) /></div>
    // 광역 부모의 임의 첫/끝 버튼 fallback 금지 — 오직 인접 직계 형제 아이콘 버튼만 인정
    const prevCand = pIdx > 0 ? kids[pIdx - 1] : null;
    const nextCand = pIdx < kids.length - 1 ? kids[pIdx + 1] : null;
    return {
      prevBtn: isSafeNativeNavButton(prevCand) ? prevCand : null,
      nextBtn: isSafeNativeNavButton(nextCand) ? nextCand : null,
    };
  }

  function detectCurrentQuestionAnswered(cardEl) {
    if (!cardEl || !cardEl.querySelector) return false;
    try {
      const checked = cardEl.querySelector('[data-testid="ask-question-option"] input:checked');
      if (checked) return true;
      const writeIn = cardEl.querySelector('[data-testid="ask-question-writein"]');
      if (writeIn && String(writeIn.value || '').trim().length > 0) return true;
    } catch {}
    return false;
  }

  function isAllInsideOwnNavBar(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (!m || !m.target) return false;
      const el = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      if (!el || typeof el.closest !== 'function') return false;
      if (!el.closest(`[data-testid="${BAR_TESTID}"]`)) return false;
    }
    return true;
  }

  function detectLang(overrideLang) {
    if (overrideLang === 'en' || overrideLang === 'ko') return overrideLang;
    try {
      const saved = typeof localStorage !== 'undefined' ? String(localStorage.getItem('ag_ko_lang') || '').toLowerCase() : '';
      if (saved === 'en' || saved.startsWith('en-')) return 'en';
      if (saved === 'ko' || saved.startsWith('ko-')) return 'ko';
    } catch {}
    try {
      const docLang = typeof document !== 'undefined' ? String(document.documentElement?.lang || '').toLowerCase() : '';
      if (docLang.startsWith('ko')) return 'ko';
      if (docLang.startsWith('en')) return 'en';
    } catch {}
    try {
      const navLang = typeof navigator !== 'undefined' ? String(navigator.language || '').toLowerCase() : '';
      if (navLang.startsWith('en')) return 'en';
    } catch {}
    return 'ko';
  }

  function ensureStyle(doc) {
    if (!doc || !doc.head || (doc.getElementById && doc.getElementById(STYLE_ID))) return;
    try {
      const st = doc.createElement('style');
      st.id = STYLE_ID;
      st.textContent = `
        [data-testid="${BAR_TESTID}"] {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          padding: 6px 8px;
          margin-top: 6px;
          border-top: 1px solid rgba(148, 163, 184, 0.18);
          font-size: 12px;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-nav-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 4px 10px;
          border-radius: 8px;
          border: 1px solid rgba(148, 163, 184, 0.28);
          background: rgba(148, 163, 184, 0.08);
          color: inherit;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-nav-btn:hover:not(:disabled) {
          background: rgba(96, 165, 250, 0.18);
          border-color: rgba(96, 165, 250, 0.45);
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-nav-btn:disabled {
          opacity: 0.35;
          cursor: default;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-pills {
          display: inline-flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: center;
          gap: 4px;
          flex: 1 1 auto;
          min-width: 0;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-pill {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 2px;
          min-width: 26px;
          height: 24px;
          padding: 0 7px;
          border-radius: 999px;
          border: 1px solid rgba(148, 163, 184, 0.25);
          background: transparent;
          color: inherit;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          opacity: 0.78;
          transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-pill:hover {
          opacity: 1;
          border-color: rgba(96, 165, 250, 0.5);
          background: rgba(96, 165, 250, 0.12);
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-pill[data-active="1"] {
          opacity: 1;
          font-weight: 700;
          background: rgba(59, 130, 246, 0.24);
          border-color: rgba(96, 165, 250, 0.72);
          color: #93c5fd;
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-pill[data-answered="1"]:not([data-active="1"]) {
          opacity: 0.92;
          border-color: rgba(52, 211, 153, 0.45);
          background: rgba(16, 185, 129, 0.12);
        }
        [data-testid="${BAR_TESTID}"] .ag-ask-hint {
          width: 100%;
          text-align: center;
          font-size: 11px;
          opacity: 0.65;
          margin-top: 2px;
        }
      `;
      doc.head.appendChild(st);
    } catch {}
  }

  function getCardState(cardEl) {
    let st = cardStateMap.get(cardEl);
    if (!st) {
      st = { answeredSet: new Set(), jumpToken: 0, bound: false, lastRenderSig: '' };
      cardStateMap.set(cardEl, st);
    }
    return st;
  }

  function isCardCollapsed(cardEl) {
    if (!cardEl || !cardEl.querySelector) return false;
    const collapseBtn = cardEl.querySelector('[data-testid="ask-question-collapse-button"]');
    return Boolean(collapseBtn && collapseBtn.getAttribute('aria-expanded') === 'false');
  }

  function jumpToQuestion(cardEl, targetIdx, opts) {
    const pollMs = (opts && Number.isFinite(opts.pollMs)) ? Number(opts.pollMs) : 20;
    const stepTimeoutMs = (opts && Number.isFinite(opts.stepTimeoutMs)) ? Number(opts.stepTimeoutMs) : 300;
    const st = getCardState(cardEl);
    const startBar = cardEl.querySelector ? cardEl.querySelector(`[data-testid="${BAR_TESTID}"]`) : null;
    const myToken = ++st.jumpToken;
    let stepsDone = 0;

    const isJumpAlive = () => (
      st.jumpToken === myToken
      && cardEl.isConnected
      && !isCardCollapsed(cardEl)
      && (!startBar || startBar.isConnected)
    );

    function runStep() {
      if (!isJumpAlive()) return;
      const progEl = cardEl.querySelector('[data-testid="ask-question-progress"]');
      const parsed = parseAskQuestionProgress(progEl?.textContent || '');
      if (!parsed || parsed.current === targetIdx) return;
      if (stepsDone >= parsed.total + 1) return;

      const { prevBtn, nextBtn } = findNativePrevNextButtons(progEl);
      const dir = targetIdx < parsed.current ? -1 : 1;
      const btn = dir < 0 ? prevBtn : nextBtn;
      if (!btn || btn.disabled) return;

      const beforeCurrent = parsed.current;
      stepsDone++;
      try { btn.click(); } catch { return; }

      if (beforeCurrent + dir === targetIdx) return;

      // 실제 progress.current가 예상 방향으로 변경됐음을 확인한 뒤에만 다음 칸 클릭 (미변경 시 타임아웃 안전 중단)
      const waitStart = Date.now();
      function waitForAdvance() {
        if (!isJumpAlive()) return;
        const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
        if (!liveProg) return;
        if (liveProg.current === targetIdx) return;
        const movedTowardTarget = dir < 0 ? (liveProg.current < beforeCurrent) : (liveProg.current > beforeCurrent);
        if (movedTowardTarget) {
          runStep();
          return;
        }
        if ((Date.now() - waitStart) >= stepTimeoutMs) {
          return;
        }
        setTimeout(waitForAdvance, pollMs);
      }

      setTimeout(waitForAdvance, pollMs);
    }

    runStep();
  }

  function syncAskQuestionCard(cardEl, opts = {}) {
    if (!cardEl || !cardEl.querySelector) return false;
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    const lang = detectLang(opts.lang);
    const jumpOpts = {
      pollMs: Number.isFinite(opts.pollMs) ? Number(opts.pollMs) : 20,
      stepTimeoutMs: Number.isFinite(opts.stepTimeoutMs) ? Number(opts.stepTimeoutMs) : 300,
    };

    const st = getCardState(cardEl);
    const progEl = cardEl.querySelector('[data-testid="ask-question-progress"]');
    const parsed = parseAskQuestionProgress(progEl?.textContent || '');
    const collapsed = isCardCollapsed(cardEl);

    const existingBar = cardEl.querySelector(`[data-testid="${BAR_TESTID}"]`);
    if (!parsed || parsed.total < 2 || collapsed) {
      if (existingBar) existingBar.remove();
      st.jumpToken++;
      st.lastRenderSig = '';
      return false;
    }

    const { prevBtn, nextBtn } = findNativePrevNextButtons(progEl);
    if (!prevBtn && !nextBtn) {
      if (existingBar) existingBar.remove();
      st.jumpToken++;
      st.lastRenderSig = '';
      return false;
    }

    ensureStyle(doc);
    if (detectCurrentQuestionAnswered(cardEl)) {
      st.answeredSet.add(parsed.current);
    } else {
      st.answeredSet.delete(parsed.current);
    }

    if (!st.bound && typeof cardEl.addEventListener === 'function') {
      st.bound = true;
      const onAnswerChange = () => {
        setTimeout(() => { syncAskQuestionCard(cardEl, opts); }, 20);
      };
      cardEl.addEventListener('change', onAnswerChange, true);
      cardEl.addEventListener('input', onAnswerChange, true);
    }

    const prevDisabled = parsed.current <= 1 || !prevBtn || Boolean(prevBtn.disabled);
    const nextDisabled = parsed.current >= parsed.total || !nextBtn || Boolean(nextBtn.disabled);
    const answeredMask = Array.from(st.answeredSet).sort((a, b) => a - b).join(',');
    const renderSig = `${parsed.current}|${parsed.total}|${prevDisabled ? 1 : 0}|${nextDisabled ? 1 : 0}|${answeredMask}|${lang}`;

    // 상태가 직전과 동일하면 기존 DOM을 파괴·재생성하지 않아 클릭·포커스를 유지하고 무한 MutationObserver 루프를 원천 차단
    if (existingBar && st.lastRenderSig === renderSig) {
      return true;
    }

    const host = cardEl.children && cardEl.children.length === 1 ? cardEl.children[0] : cardEl;
    let bar = existingBar;
    if (!bar) {
      bar = doc.createElement('div');
      bar.setAttribute('data-testid', BAR_TESTID);
      bar.setAttribute('data-ag-ko-skip', '1');
      host.appendChild(bar);
    }

    // 순수 DOM API로 안전하게 재구성 (Trusted Types 준수, .innerHTML 미사용)
    while (bar.children && bar.children.length > 0) {
      bar.children[0].remove();
    }

    const isEn = lang === 'en';
    const customPrev = doc.createElement('button');
    customPrev.type = 'button';
    customPrev.className = 'ag-ask-nav-btn';
    customPrev.setAttribute('data-ag-ask-action', 'prev');
    customPrev.textContent = isEn ? '← Prev' : '← 이전 질문';
    customPrev.disabled = prevDisabled;
    customPrev.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
      if (liveProg && liveProg.current > 1) jumpToQuestion(cardEl, liveProg.current - 1, jumpOpts);
    });

    const pillsWrap = doc.createElement('div');
    pillsWrap.className = 'ag-ask-pills';
    for (let idx = 1; idx <= parsed.total; idx++) {
      const pill = doc.createElement('button');
      pill.type = 'button';
      pill.className = 'ag-ask-pill';
      pill.setAttribute('data-ag-ask-idx', String(idx));
      const isCurrent = idx === parsed.current;
      const isAnswered = st.answeredSet.has(idx);
      if (isCurrent) {
        pill.setAttribute('data-active', '1');
        pill.setAttribute('aria-current', 'step');
      }
      if (isAnswered) {
        pill.setAttribute('data-answered', '1');
      }
      pill.setAttribute('aria-label', isEn ? `Question ${idx}` : `${idx}번 질문으로 이동`);
      pill.textContent = isAnswered && !isCurrent ? `${idx} ✓` : String(idx);
      pill.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
        if (!liveProg || idx !== liveProg.current) jumpToQuestion(cardEl, idx, jumpOpts);
      });
      pillsWrap.appendChild(pill);
    }

    const customNext = doc.createElement('button');
    customNext.type = 'button';
    customNext.className = 'ag-ask-nav-btn';
    customNext.setAttribute('data-ag-ask-action', 'next');
    customNext.textContent = isEn ? 'Next →' : '다음 질문 →';
    customNext.disabled = nextDisabled;
    customNext.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
      if (liveProg && liveProg.current < liveProg.total) jumpToQuestion(cardEl, liveProg.current + 1, jumpOpts);
    });

    bar.append(customPrev, pillsWrap, customNext);

    if (parsed.current === parsed.total) {
      const hint = doc.createElement('div');
      hint.className = 'ag-ask-hint';
      hint.textContent = isEn
        ? 'Click any previous number to edit your answer before submitting'
        : '제출 전에 이전 번호를 눌러 답변을 다시 고칠 수 있어요';
      bar.appendChild(hint);
    }

    st.lastRenderSig = renderSig;
    return true;
  }

  function scanAllAskQuestionCards() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    try {
      const cards = document.querySelectorAll('[data-testid="interaction-takeover-card"]');
      for (let i = 0; i < cards.length; i++) {
        syncAskQuestionCard(cards[i]);
      }
    } catch {}
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      parseAskQuestionProgress,
      isSafeNativeNavButton,
      findNativePrevNextButtons,
      detectCurrentQuestionAnswered,
      isAllInsideOwnNavBar,
      syncAskQuestionCard,
      jumpToQuestion,
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__agKoAskQuestionNavInstalled) {
    window.__agKoAskQuestionNavInstalled = true;
    let rafTimer = null;
    const scheduleScan = () => {
      if (rafTimer) return;
      rafTimer = setTimeout(() => {
        rafTimer = null;
        scanAllAskQuestionCards();
      }, 60);
    };
    const start = () => {
      scanAllAskQuestionCards();
      try {
        new MutationObserver((mutations) => {
          if (isAllInsideOwnNavBar(mutations)) return;
          scheduleScan();
        }).observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['aria-expanded', 'disabled', 'checked'],
        });
      } catch {}
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }
})();
