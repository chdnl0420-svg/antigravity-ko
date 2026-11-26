;/* ==== Antigravity 한글화 패치: 대화 기반 후속 프롬프트 ==== */
(function () {
  if (window !== window.top || !/^https:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) return;
  if (window.__agKoPromptPrediction) return;
  window.__agKoPromptPrediction = true;

  let ipc;
  try { ipc = require('electron').ipcRenderer; } catch { return; }

  const VIEW = '[data-testid="conversation-view"][data-cascade-id]';
  const EDITOR = '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"]';
  const USER = '[data-testid="user-message-content"]';
  const ANSWER = '[data-testid="agent-response"] :is([data-step-index], [data-testid="planner-response-text"]) > [data-markdown-root]';
  const RUNNING = '[data-testid="input-cancel-button"]';
  const BUSY = `${RUNNING}, [data-testid="send-button-pending"], [data-testid="send-button-loading"]`;
  let current = null, overlay = null, frame = 0, composing = false;

  const empty = editor => !editor.textContent.trim() && !editor.querySelector('img, [contenteditable="false"]');
  const ready = editor => empty(editor) && !composing && editor.getAttribute('aria-expanded') !== 'true';

  function hide() {
    if (!overlay) return;
    overlay.parentElement?.removeAttribute('data-ag-ko-prediction');
    overlay.remove();
    overlay = null;
  }

  function show(editor, text) {
    if (overlay?.parentElement === editor.parentElement) return;
    hide();
    overlay = document.createElement('span');
    overlay.className = 'ag-ko-prompt-preview';
    overlay.setAttribute('data-ag-ko-skip', '1');
    const label = document.createElement('span');
    label.textContent = text;
    const hint = document.createElement('kbd');
    hint.textContent = 'Tab으로 입력';
    overlay.append(label, hint);
    editor.parentElement.setAttribute('data-ag-ko-prediction', '1');
    editor.parentElement.append(overlay);
  }

  function predict(state, generate) {
    const latest = state.view.querySelector('[data-turn-content="latest"]');
    const answer = latest && [...latest.querySelectorAll(ANSWER)].at(-1);
    const step = answer?.closest('[data-step-index]')?.dataset.stepIndex;
    const user = latest?.querySelector(USER);
    if (step == null || !answer.innerText.trim() || !user) return;
    const turn = JSON.stringify([step, user.innerText.trim().slice(-900), answer.innerText.trim().slice(-900)]);
    if (generate && turn === state.previousTurn) return;
    // The last response can briefly remain on screen while the composer changes from running to idle.
    if (state.candidate !== turn) {
      state.candidate = turn;
      state.candidateAt = performance.now() + 250;
      setTimeout(schedule, 260);
      return;
    }
    if (performance.now() < state.candidateAt) return;
    state.turn = turn;
    // 대화를 다시 열면 이미 계산한 결과만 조회하고 새 요청은 완료를 직접 본 경우에만 보낸다.
    const transcript = generate ? [...state.view.querySelectorAll(`${USER}, ${ANSWER}`)]
      .filter(element => element.closest(VIEW) === state.view)
      .slice(-6)
      .map(element => `${element.matches(USER) ? '사용자' : '응답'}: ${element.innerText.trim().slice(0, 900)}`)
      .join('\n\n') : null;
    const sequence = state.sequence;
    ipc.invoke('ag-ko-predict-prompt', state.id, state.turn, transcript).then(text => {
      if (!text || current !== state || state.sequence !== sequence || state.busy) return;
      state.suggestion = text;
      schedule();
    }).catch(() => {});
  }

  function scan() {
    frame = 0;
    const view = [...document.querySelectorAll(VIEW)].find(element =>
      location.pathname === `/c/${element.dataset.cascadeId}` && element.checkVisibility());
    const editor = view?.querySelector(EDITOR);
    if (!editor || editor.closest(VIEW) !== view) { current = null; hide(); return; }
    if (current?.view !== view || current.editor !== editor || current.id !== view.dataset.cascadeId) {
      hide();
      current = { view, editor, id: view.dataset.cascadeId, busy: false, sequence: 0, suggestion: null, turn: null };
    }

    const state = current;
    const busy = Boolean(view.querySelector(BUSY));
    if (busy) {
      if (!state.busy) {
        state.sequence++;
        state.previousTurn = state.turn ?? state.candidate ?? state.previousTurn;
        state.turn = null;
        state.candidate = null;
        state.canceled = false;
        state.generate = false;
        state.ran = false;
      }
      state.ran ||= Boolean(view.querySelector(RUNNING));
      state.busy = true;
      state.suggestion = null;
      hide();
      return;
    }
    if (state.busy) state.generate = state.ran && !state.canceled && ready(editor);
    state.busy = false;
    if (!state.turn && ready(editor)) predict(state, state.generate);
    if (state.suggestion && ready(editor)) show(editor, state.suggestion);
    else hide();
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(scan); }

  document.addEventListener('click', event => {
    if (current?.view.contains(event.target) && event.target.closest('[data-testid="input-cancel-button"]')) current.canceled = true;
  }, true);
  document.addEventListener('input', event => {
    if (event.target !== current?.editor) return;
    current.generate = false;
    if (!ready(current.editor)) hide();
    schedule();
  }, true);
  document.addEventListener('compositionstart', () => { composing = true; hide(); }, true);
  document.addEventListener('compositionend', () => { composing = false; schedule(); }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        event.repeat || event.isComposing || event.keyCode === 229 || !overlay || event.target !== current?.editor ||
        location.pathname !== `/c/${current.id}` || !ready(current.editor)) return;
    const text = current.suggestion;
    // 브라우저의 입력 명령을 사용하면 Lexical의 초안 상태에도 반영되고 실행 취소가 된다.
    if (!document.execCommand('insertText', false, text)) return;
    event.preventDefault();
    event.stopPropagation();
    hide();
  }, true);

  function start() {
    const style = document.createElement('style');
    style.textContent = `
      [data-ag-ko-prediction] > p.pointer-events-none { visibility: hidden; }
      .ag-ko-prompt-preview { position: absolute; inset: .5rem .5rem auto; display: flex; align-items: center; gap: .5rem;
        line-height: 1.5rem; pointer-events: none; color: inherit; opacity: .6; animation: ag-ko-prompt-fade 120ms ease-out; }
      .ag-ko-prompt-preview > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ag-ko-prompt-preview > kbd { flex: none; font: inherit; font-size: .75rem; }
      @keyframes ag-ko-prompt-fade { from { opacity: 0; } }
      @media (prefers-reduced-motion: reduce) { .ag-ko-prompt-preview { animation: none; } }
    `;
    document.head.append(style);
    new MutationObserver(schedule).observe(document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['aria-expanded', 'contenteditable', 'data-cascade-id'],
    });
    schedule();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
