;/* ==== Antigravity KO: ask_question Multi-Question Prev/Jump Navigation Bar ==== */
(function () {
  'use strict';

  const STYLE_ID = 'ag-ko-ask-nav-style';
  const BAR_TESTID = 'ag-ko-ask-nav-bar';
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

  function findNativePrevNextButtons(progressEl) {
    if (!progressEl || !progressEl.parentElement) return { prevBtn: null, nextBtn: null };
    const parent = progressEl.parentElement;
    const kids = Array.from(parent.children || []);
    const pIdx = kids.indexOf(progressEl);
    let prevBtn = null;
    let nextBtn = null;

    if (pIdx > 0) {
      for (let i = pIdx - 1; i >= 0; i--) {
        if (kids[i] && String(kids[i].tagName || '').toUpperCase() === 'BUTTON') {
          prevBtn = kids[i];
          break;
        }
      }
    }
    if (pIdx >= 0 && pIdx < kids.length - 1) {
      for (let i = pIdx + 1; i < kids.length; i++) {
        if (kids[i] && String(kids[i].tagName || '').toUpperCase() === 'BUTTON') {
          nextBtn = kids[i];
          break;
        }
      }
    }
    if (!prevBtn || !nextBtn) {
      const btns = parent.querySelectorAll ? Array.from(parent.querySelectorAll('button')) : [];
      if (!prevBtn && btns.length >= 1) prevBtn = btns[0];
      if (!nextBtn && btns.length >= 2) nextBtn = btns[btns.length - 1];
    }
    return { prevBtn, nextBtn };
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
      st = { answeredSet: new Set(), jumpToken: 0, bound: false };
      cardStateMap.set(cardEl, st);
    }
    return st;
  }

  function jumpToQuestion(cardEl, targetIdx, stepDelayMs = 35) {
    const st = getCardState(cardEl);
    const myToken = ++st.jumpToken;
    let guard = 0;

    function step() {
      if (st.jumpToken !== myToken || !cardEl.isConnected) return;
      const progEl = cardEl.querySelector('[data-testid="ask-question-progress"]');
      const parsed = parseAskQuestionProgress(progEl?.textContent || '');
      if (!parsed || parsed.current === targetIdx) return;
      if (guard >= parsed.total + 2) return;
      guard++;

      const { prevBtn, nextBtn } = findNativePrevNextButtons(progEl);
      const btn = targetIdx < parsed.current ? prevBtn : nextBtn;
      if (!btn || btn.disabled) return;
      try { btn.click(); } catch { return; }

      if (Math.abs(targetIdx - parsed.current) > 1) {
        setTimeout(step, stepDelayMs);
      }
    }

    step();
  }

  function syncAskQuestionCard(cardEl, opts = {}) {
    if (!cardEl || !cardEl.querySelector) return false;
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    const lang = detectLang(opts.lang);
    const stepDelayMs = Number.isFinite(opts.stepDelayMs) ? Number(opts.stepDelayMs) : 35;

    const progEl = cardEl.querySelector('[data-testid="ask-question-progress"]');
    const parsed = parseAskQuestionProgress(progEl?.textContent || '');
    const collapseBtn = cardEl.querySelector('[data-testid="ask-question-collapse-button"]');
    const isCollapsed = Boolean(collapseBtn && collapseBtn.getAttribute('aria-expanded') === 'false');

    const existingBar = cardEl.querySelector(`[data-testid="${BAR_TESTID}"]`);
    if (!parsed || parsed.total < 2 || isCollapsed) {
      if (existingBar) existingBar.remove();
      return false;
    }

    const { prevBtn, nextBtn } = findNativePrevNextButtons(progEl);
    if (!prevBtn && !nextBtn) {
      if (existingBar) existingBar.remove();
      return false;
    }

    ensureStyle(doc);
    const st = getCardState(cardEl);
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

    const host = cardEl.children && cardEl.children.length === 1 ? cardEl.children[0] : cardEl;
    let bar = existingBar;
    if (!bar) {
      bar = doc.createElement('div');
      bar.setAttribute('data-testid', BAR_TESTID);
      bar.setAttribute('data-ag-ko-skip', '1');
      host.appendChild(bar);
    }

    // 기존 자식 정리 후 순수 DOM API로 안전하게 재구성 (Trusted Types 준수, .innerHTML 미사용)
    while (bar.children && bar.children.length > 0) {
      bar.children[0].remove();
    }

    const isEn = lang === 'en';
    const customPrev = doc.createElement('button');
    customPrev.type = 'button';
    customPrev.className = 'ag-ask-nav-btn';
    customPrev.setAttribute('data-ag-ask-action', 'prev');
    customPrev.textContent = isEn ? '← Prev' : '← 이전 질문';
    customPrev.disabled = parsed.current <= 1 || Boolean(prevBtn && prevBtn.disabled);
    customPrev.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
      if (liveProg && liveProg.current > 1) jumpToQuestion(cardEl, liveProg.current - 1, stepDelayMs);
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
        if (!liveProg || idx !== liveProg.current) jumpToQuestion(cardEl, idx, stepDelayMs);
      });
      pillsWrap.appendChild(pill);
    }

    const customNext = doc.createElement('button');
    customNext.type = 'button';
    customNext.className = 'ag-ask-nav-btn';
    customNext.setAttribute('data-ag-ask-action', 'next');
    customNext.textContent = isEn ? 'Next →' : '다음 질문 →';
    customNext.disabled = parsed.current >= parsed.total || Boolean(nextBtn && nextBtn.disabled);
    customNext.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const liveProg = parseAskQuestionProgress(cardEl.querySelector('[data-testid="ask-question-progress"]')?.textContent || '');
      if (liveProg && liveProg.current < liveProg.total) jumpToQuestion(cardEl, liveProg.current + 1, stepDelayMs);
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
      findNativePrevNextButtons,
      detectCurrentQuestionAnswered,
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
        new MutationObserver(scheduleScan).observe(document.documentElement || document.body, {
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
