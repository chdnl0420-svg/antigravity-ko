;/* ==== Antigravity 한글화 패치: 대화 기반 후속 프롬프트 (즉석 맥락 추천 + LLM 업그레이드) ==== */
(function () {
  try {
    const isRemoteWeb = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
    if ((window !== window.top && !isRemoteWeb) || (!/^https:\/\/127\.0\.0\.1:\d+$/.test(location.origin) && !isRemoteWeb)) return;
    if (window.__agKoPromptPrediction) return;
    window.__agKoPromptPrediction = true;

    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch { ipc = null; }

    const VIEW = '[data-testid="conversation-view"][data-cascade-id]';
    const EDITOR = '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], [data-testid="agent-input-box"] textarea';
    const USER = '[data-testid="user-message-content"]';
    const ANSWER = '[data-testid="agent-response"] [data-markdown-root], [data-markdown-root]';
    const RUNNING = '[data-testid="input-cancel-button"]';
    const BUSY = `${RUNNING}, [data-testid="send-button-pending"], [data-testid="send-button-loading"]`;
    const ZW_RE = /[\u200B-\u200D\uFEFF\u00A0]/g;
    let current = null, overlay = null, frame = 0, composing = false;

    function detectIsEn() {
      try {
        const lang = String(document.documentElement?.lang || '').toLowerCase();
        if (lang.startsWith('en')) return true;
        if (lang.startsWith('ko')) return false;
      } catch {}
      try { if (window.__agKoApplied) return false; } catch {}
      return false;
    }

    function buildHeuristicSuggestions(answerText, isEn) {
      const tail = String(answerText || '').replace(/\s+/g, ' ').trim().slice(-600);
      if (!tail) return [];
      if (/(?:커밋|푸시|commit|push)/i.test(tail) && /(?:보류|여부|할까요|진행|원하시|shall|want|ready)/i.test(tail)) {
        return isEn ? ['Commit and push', 'Show changes first'] : ['커밋하고 푸시해줘', '변경 내용 먼저 보여줘'];
      }
      if (/(?:할까요|진행할까요|적용할까요|알려주세요|선택해|어떻게 할까|would you like|shall i|should i|let me know)/i.test(tail) || /\?\s*$/.test(tail)) {
        return isEn ? ['Yes, go ahead', 'Try another approach'] : ['응, 진행해줘', '다른 방법으로 해줘'];
      }
      if (/(?:오류|에러|실패|버그|원인|안 ?됨|안 ?돼|error|failed|exception|root cause)/i.test(tail)) {
        return isEn ? ['Fix and test it now', 'Explain the root cause'] : ['바로 수정하고 테스트해줘', '원인 더 자세히 알려줘'];
      }
      if (/(?:빌드|배포|릴리스|패치|v\d+\.\d+|apk|release|deployed|built)/i.test(tail)) {
        return isEn ? ["I'll check it now", 'Run a final verification'] : ['확인해볼게', '빠진 부분 없는지 점검해줘'];
      }
      if (/(?:수정|구현|적용|완료|통과|추가했|반영했|updated|implemented|completed|passed)/i.test(tail)) {
        return isEn ? ['Double-check everything', 'Summarize before and after'] : ['점검 더 해줘', '변경 전후 요약해줘'];
      }
      return isEn ? ['Proceed to next step', 'Summarize briefly'] : ['다음 단계 진행해줘', '핵심만 짧게 요약해줘'];
    }

    function empty(editor) {
      if (!editor) return false;
      const raw = editor.tagName === 'TEXTAREA' ? (editor.value || '') : (editor.textContent || '');
      if (raw.replace(ZW_RE, '').trim()) return false;
      if (editor.querySelector && editor.querySelector('img, [contenteditable="false"]')) return false;
      return true;
    }

    const ready = editor => empty(editor) && !composing && editor.getAttribute('aria-expanded') !== 'true';

    function insertSuggestion(editor, text) {
      if (!editor || !text) return false;
      editor.focus();
      if (editor.tagName === 'TEXTAREA') {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(editor, text); else editor.value = text;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        hide();
        return true;
      }
      const ok = document.execCommand && document.execCommand('insertText', false, text);
      if (!ok) {
        editor.textContent = text;
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
      hide();
      return true;
    }

    function hide() {
      if (!overlay) return;
      overlay.parentElement?.removeAttribute('data-ag-ko-prediction');
      overlay.remove();
      overlay = null;
    }

    function show(editor, text) {
      if (!text || !editor?.parentElement) { hide(); return; }
      if (overlay && overlay.parentElement === editor.parentElement && overlay.dataset.text === text) return;
      hide();
      const parent = editor.parentElement;
      try {
        if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      } catch {}

      overlay = document.createElement('span');
      overlay.className = 'ag-ko-prompt-preview';
      overlay.dataset.text = text;
      overlay.setAttribute('data-ag-ko-skip', '1');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-ko-prompt-btn';
      btn.title = detectIsEn() ? 'Click or press Tab to insert' : '클릭하거나 Tab 키로 입력';
      const label = document.createElement('span');
      label.textContent = text;
      const hint = document.createElement('kbd');
      hint.textContent = detectIsEn() ? 'Tab / Click' : 'Tab · 클릭';
      btn.append(label, hint);
      btn.addEventListener('mousedown', ev => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        insertSuggestion(editor, text);
      });

      overlay.append(btn);
      parent.setAttribute('data-ag-ko-prediction', '1');
      parent.append(overlay);
    }

    function findLatestAnswerAndUser(view) {
      const latest = view.querySelector('[data-turn-content="latest"]') || view;
      const answers = [...latest.querySelectorAll(ANSWER)].filter(el => (el.innerText || el.textContent || '').trim().length > 0);
      let answer = answers.at(-1) || null;
      if (!answer && latest !== view) {
        answer = [...view.querySelectorAll(ANSWER)].filter(el => (el.innerText || el.textContent || '').trim().length > 0).at(-1) || null;
      }
      const user = [...latest.querySelectorAll(USER)].at(-1) || [...view.querySelectorAll(USER)].at(-1) || null;
      return { answer, user };
    }

    function predict(state) {
      if (performance.now() < state.retryAt) return;
      const { answer, user } = findLatestAnswerAndUser(state.view);
      const answerText = (answer?.innerText || answer?.textContent || '').trim();
      if (!answerText) return;
      const userText = (user?.innerText || user?.textContent || '').trim();
      const step = answer?.closest('[data-step-index]')?.dataset.stepIndex ?? '';

      const turn = JSON.stringify([step, userText.slice(-900), answerText.slice(-900)]);
      if (state.waitNewTurn && turn === state.previousTurn) return;
      state.waitNewTurn = false;
      if (state.candidate !== turn) {
        state.candidate = turn;
        state.candidateAt = performance.now() + 200;
        setTimeout(schedule, 220);
        return;
      }
      if (performance.now() < state.candidateAt) return;
      state.turn = turn;

      // 1단계: 0ms 즉석 맥락 추천을 바로 표시 (원격 서브프레임/오프라인/대기 시간에도 즉시 노출)
      const instant = buildHeuristicSuggestions(answerText, detectIsEn());
      if (instant.length) {
        state.suggestion = instant[0];
        schedule();
      }

      // 2단계: Electron IPC가 있으면 백그라운드에서 LLM 예측으로 업그레이드
      if (!ipc || !/^[a-f0-9-]{36}$/i.test(String(state.id || ''))) return;
      const transcript = [...state.view.querySelectorAll(`${USER}, ${ANSWER}`)]
        .filter(element => !state.view.matches || !state.view.matches(VIEW) || element.closest(VIEW) === state.view)
        .slice(-6)
        .map(element => `${element.matches(USER) ? '사용자' : '응답'}: ${(element.innerText || element.textContent || '').trim().slice(0, 900)}`)
        .join('\n\n');
      const sequence = state.sequence;
      ipc.invoke('ag-ko-predict-prompt', state.id, state.turn, transcript).then(text => {
        if (current !== state || state.sequence !== sequence || state.busy) return;
        if (text) {
          state.suggestion = text;
          schedule();
          return;
        }
        if (!state.suggestion && state.retryCount < 2) {
          state.retryCount++;
          state.turn = null;
          state.candidate = null;
          const backoff = 2000 * state.retryCount;
          state.retryAt = performance.now() + backoff;
          setTimeout(schedule, backoff + 50);
        }
      }).catch(() => {});
    }

    function matchesChatUrl(id) {
      if (!id) return false;
      if (location.pathname === `/c/${id}` || location.pathname.endsWith(`/c/${id}`)) return true;
      try {
        const p = new URLSearchParams(location.search).get('p') || '';
        if (p === `c/${id}` || p === `/c/${id}`) return true;
      } catch {}
      return isRemoteWeb;
    }

    function scan() {
      frame = 0;
      const view = [...document.querySelectorAll(VIEW)].find(element =>
        matchesChatUrl(element.dataset.cascadeId) && (!element.checkVisibility || element.checkVisibility()))
        || (isRemoteWeb ? document.body : null);
      const editor = view?.querySelector(EDITOR);
      if (!editor || (view !== document.body && editor.closest(VIEW) !== view)) { current = null; hide(); return; }
      const cid = (view && view.dataset && view.dataset.cascadeId) || location.pathname || 'remote';
      if (current?.view !== view || current.editor !== editor || current.id !== cid) {
        hide();
        current = {
          view, editor, id: cid, busy: false, busySince: 0, sequence: 0,
          suggestion: null, turn: null, candidate: null, candidateAt: 0,
          previousTurn: null, waitNewTurn: false, canceled: false, retryCount: 0, retryAt: 0,
        };
      }

      const state = current;
      const busyNow = Boolean(view.querySelector(BUSY));
      if (busyNow) {
        if (!state.busySince) state.busySince = performance.now();
        if (performance.now() - state.busySince < 300) {
          setTimeout(schedule, 320);
          return;
        }
        if (!state.busy) {
          state.sequence++;
          if (state.turn) state.previousTurn = state.turn;
          state.turn = null;
          state.candidate = null;
          state.canceled = false;
          state.waitNewTurn = false;
          state.retryCount = 0;
          state.retryAt = 0;
        }
        if (view.querySelector(RUNNING)) state.waitNewTurn = true;
        state.busy = true;
        state.suggestion = null;
        hide();
        return;
      }
      state.busySince = 0;
      state.busy = false;
      if (!state.turn && !state.canceled && ready(editor)) predict(state);
      if (state.suggestion && ready(editor)) show(editor, state.suggestion);
      else hide();
    }

    function schedule() { if (!frame) frame = requestAnimationFrame(scan); }

    document.addEventListener('click', event => {
      if (current?.view?.contains(event.target) && event.target.closest('[data-testid="input-cancel-button"]')) current.canceled = true;
    }, true);
    document.addEventListener('input', event => {
      if (!current?.editor?.contains(event.target)) return;
      if (!ready(current.editor)) hide();
      schedule();
    }, true);
    document.addEventListener('compositionstart', event => {
      if (current?.editor?.contains(event.target)) { composing = true; hide(); }
    }, true);
    document.addEventListener('compositionend', () => {
      if (composing) { composing = false; schedule(); }
    }, true);
    document.addEventListener('focusout', event => {
      if (composing && current?.editor?.contains(event.target)) { composing = false; schedule(); }
    }, true);
    document.addEventListener('keydown', event => {
      if (composing && !event.isComposing && event.keyCode !== 229) composing = false;
      if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
          event.repeat || event.isComposing || event.keyCode === 229 || !overlay || !current?.editor?.contains(event.target) ||
          !ready(current.editor)) return;
      const text = current.suggestion;
      if (!insertSuggestion(current.editor, text)) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);

    function start() {
      if (!document.head || !document.body) { setTimeout(start, 30); return; }
      const style = document.createElement('style');
      style.textContent = `
        [data-ag-ko-prediction] > p.pointer-events-none { visibility: hidden; }
        .ag-ko-prompt-preview { position: absolute; inset: .45rem .5rem auto; display: flex; align-items: center;
          max-width: calc(100% - 1rem); pointer-events: none; z-index: 5; animation: ag-ko-prompt-fade 120ms ease-out; }
        .ag-ko-prompt-btn { display: inline-flex; align-items: center; gap: .45rem; max-width: 100%; padding: 1px 6px;
          border: none; border-radius: 6px; background: transparent; color: inherit; opacity: .66; font: inherit;
          line-height: 1.45rem; cursor: pointer; pointer-events: auto; text-align: left; }
        .ag-ko-prompt-btn:hover { opacity: .95; background: rgba(148, 163, 184, 0.14); }
        .ag-ko-prompt-btn > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ag-ko-prompt-btn > kbd { flex: none; font: inherit; font-size: .72rem; opacity: .78; padding: 0 4px;
          border-radius: 4px; border: 1px solid currentColor; line-height: 1.2; }
        @keyframes ag-ko-prompt-fade { from { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { .ag-ko-prompt-preview { animation: none; } }
      `;
      document.head.append(style);
      new MutationObserver(schedule).observe(document.body, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['aria-expanded', 'contenteditable', 'data-cascade-id', 'data-testid', 'data-turn-content', 'data-step-index'],
      });
      schedule();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] prompt_prediction failed', e); } catch {}
  }
})();
