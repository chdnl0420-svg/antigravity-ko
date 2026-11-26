;/* ==== Antigravity 한글화 패치: 터보 모드에서 한 번만 허용 ==== */
(function () {
  if (window !== window.top || !/^https:\/\/127\.0\.0\.1(:\d+)?$/.test(location.origin)) return;
  if (window.__agKoTurboApprove) return;
  window.__agKoTurboApprove = true;

  const VIEW = '[data-testid="conversation-view"]';
  const PRESET = 'button[data-testid="permissions-selector-trigger"]';
  const INLINE = '[data-testid="inline-permission-card"]';
  const TAKEOVER = '[data-testid="interaction-takeover-card"]';
  const ONCE = 'button[data-testid="inline-permission-scope-1"][aria-checked="true"]:enabled';
  const OTHER_SCOPE = 'button:is([data-testid="inline-permission-scope-2"], [data-testid="inline-permission-scope-3"], [data-testid="inline-permission-scope-4"], [data-testid="inline-permission-scope-5"])';
  const clicked = new WeakSet();
  let frame = 0;

  function approveButton(card) {
    if (card.matches(INLINE)) {
      const action = card.getAttribute('data-permission-action');
      if (!action || action === 'escalate_admin' || action === 'unsandboxed') return null;
      if (card.querySelector('[data-testid="inline-permission-deny-note"], [data-testid="inline-permission-error"]')) return null;
      if (!card.querySelector(ONCE)) return null;

      // 수동 확인을 강제하는 요청은 계속 허용하는 범위가 없거나 해당 선택지가 비활성화된다.
      const otherScopes = [...card.querySelectorAll(OTHER_SCOPE)];
      if (!otherScopes.length || otherScopes.some(scope => scope.disabled)) return null;
      return card.querySelector('button[data-testid="inline-permission-allow"]:enabled');
    }

    // 입력창 위 승인창은 일반 질문과 버튼을 공유하므로 권한 대상 편집기와 실제 1회 허용 선택지를 확인한다.
    if (!card.querySelector('[data-testid="permission-target-editor"]')) return null;
    const options = [...card.querySelectorAll('[data-testid="ask-question-option"] input[type="radio"]')];
    if (options.length < 2 || options.some(option => option.disabled)) return null;
    const once = options.find(option => option.checked && option.value === '1');
    const label = once?.closest('label')?.querySelector('[data-testid="ask-question-option-text"]')?.textContent.trim();
    if (label !== 'Yes, allow this time' && label !== '예, 이번만 허용') return null;
    if (card.querySelector('.text-amber-500')) return null; // 샌드박스 밖 실행 경고
    return card.querySelector('button[data-testid="interaction-continue-button"]:enabled');
  }

  function scan() {
    frame = 0;
    for (const card of document.querySelectorAll(`${INLINE}, ${TAKEOVER}:not(:has(${INLINE}))`)) {
      if (clicked.has(card) || !card.checkVisibility({ visibilityProperty: true })) continue;

      // 메뉴의 항목이나 다른 대화의 설정 대신 이 대화 입력창의 현재 권한을 읽는다.
      const view = card.closest(VIEW);
      const presets = view ? [...view.querySelectorAll(PRESET)].filter(el => el.closest(VIEW) === view) : [];
      if (presets.length !== 1) continue;
      const label = presets[0].getAttribute('aria-label') || '';
      if (!/^(?:Agent permissions preset selector, current: |에이전트 권한 사전 설정 선택기, 현재: )(?:Turbo|터보)$|^(?:Agent permissions preset: |에이전트 권한 사전 설정: )(?:Turbo|터보), /u.test(label)) continue;

      if ((card.closest(TAKEOVER) || card).querySelector('[data-testid="subagent-permission-source"]')) continue;
      const button = approveButton(card);
      if (!button || !button.checkVisibility({ visibilityProperty: true })) continue;
      clicked.add(card);
      button.click();
    }
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(scan); };
  new MutationObserver(schedule).observe(document, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-label', 'aria-checked', 'disabled', 'hidden', 'data-cascade-id'],
  });
  schedule();
})();
