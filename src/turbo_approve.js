;/* ==== Antigravity 한글화 패치: 터보 모드에서 한 번만 허용 ==== */
(function () {
  try {
  const isRemoteWeb = Boolean(window.__agKoRemotePreload) && !/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname);
  if ((window !== window.top && !isRemoteWeb) || (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/.test(location.origin) && !isRemoteWeb)) return;
  if (window.__agKoTurboApprove) return;
  window.__agKoTurboApprove = true;

  const VIEW = '[data-testid="conversation-view"]';
  const PRESET = 'button[data-testid="permissions-selector-trigger"]';
  const INLINE = '[data-testid="inline-permission-card"]';
  const TAKEOVER = '[data-testid="interaction-takeover-card"]';
  const ONCE = 'button[data-testid="inline-permission-scope-1"]:enabled';
  const OTHER_SCOPE = 'button:is([data-testid="inline-permission-scope-2"], [data-testid="inline-permission-scope-3"], [data-testid="inline-permission-scope-4"], [data-testid="inline-permission-scope-5"])';
  const argv = (typeof process !== 'undefined' && Array.isArray(process.argv)) ? process.argv : [];
  const backgroundId = argv.find(arg => typeof arg === 'string' && arg.startsWith('--ag-ko-background-approval='))?.split('=')[1];
  const clicked = new WeakSet();
  let summaries = {};
  let frame = 0;

  function manuallyRequired(permission) {
    const source = permission.triggerSource;
    return /FORCE_ASK_HOOK|CROSS_PROJECT_ISOLATION|SECURE_MODE/.test(source?.type || '') ||
      (/EFFECTIVE_GRANT/.test(source?.type || '') && Boolean(source.detail)) ||
      ['escalate_admin', 'unsandboxed'].includes(permission.resource?.action);
  }

  function flowUpload(card) {
    const heading = card.querySelector('[data-testid="ask-question-header-text"]');
    const title = heading?.textContent.trim() || '';
    return /^upload\s+"[^"\r\n]+"/i.test(title) && /https:\/\/flow\.google\.com(?=[\s/]|$)/i.test(title) &&
      /\bFile:\s+[^\r\n]+\s+To:\s+https:\/\/flow\.google\.com\//i.test(card.innerText);
  }

  function waitingPermissions(view) {
    const id = view?.dataset.cascadeId;
    if (!id) return [];
    return Object.entries(summaries)
      .filter(([key, summary]) => key === id || summary.trajectoryMetadata?.parentConversationId === id)
      .flatMap(([, summary]) => summary.waitingSteps || [])
      .map(({ step }) => step?.requestedInteraction?.permission)
      .filter(Boolean);
  }

  function confirmPermission(card, matching) {
    if (matching.length !== 1 || manuallyRequired(matching[0])) return false;
    if (flowUpload(card)) return true;

    const { resource, actionDescription } = matching[0];
    if (card.matches(INLINE)) return card.dataset.permissionAction === resource?.action;
    const title = card.querySelector('[data-testid="ask-question-header-text"]')?.textContent || '';
    const target = card.querySelector('[data-testid="permission-target-editor"]')?.value;
    return Boolean((target && target === resource?.target) ||
      [resource?.target, actionDescription].some(value => value?.length >= 5 && title.toLowerCase().includes(value.toLowerCase())));
  }

  function approveButton(card, confirmed) {
    if (card.matches(INLINE)) {
      const action = card.getAttribute('data-permission-action');
      if (!action || action === 'escalate_admin' || action === 'unsandboxed') return null;
      if (card.querySelector('[data-testid="inline-permission-deny-note"], [data-testid="inline-permission-error"]')) return null;
      const once = card.querySelector(ONCE);
      if (!once) return null;

      // 수동 확인을 강제하는 요청은 계속 허용하는 범위가 없거나 해당 선택지가 비활성화된다.
      const otherScopes = [...card.querySelectorAll(OTHER_SCOPE)];
      if ((!confirmed && !otherScopes.length) || otherScopes.some(scope => scope.disabled)) return null;
      const submit = card.querySelector('button[data-testid="inline-permission-allow"]');
      if (submit) return once.getAttribute('aria-checked') === 'true' && !submit.disabled ? submit : null;
      return once;
    }

    // 입력창 위 승인창은 일반 질문과 버튼을 공유하므로 권한 대상 편집기와 실제 1회 허용 선택지를 확인한다.
    if (!confirmed && !card.querySelector('[data-testid="permission-target-editor"]')) return null;
    const options = [...card.querySelectorAll('[data-testid="ask-question-option"] input[type="radio"]')]
      .filter(option => /^\d+$/.test(option.value));
    if ((!confirmed && options.length < 2) || options.some(option => option.disabled)) return null;
    const once = options.find(option => option.checked && option.value === '1');
    const label = once?.closest('label')?.querySelector('[data-testid="ask-question-option-text"]')?.textContent.trim();
    if (!['Yes, allow this time', '예, 이번만 허용'].includes(label) &&
        !(confirmed && ['Yes, allow this download', '예, 이 다운로드 허용', 'Yes, allow for this task', '예, 이 작업에 허용'].includes(label))) return null;
    if (card.querySelector('.text-amber-500')) return null; // 샌드박스 밖 실행 경고
    return card.querySelector('button[data-testid="interaction-continue-button"]:enabled');
  }

  function scan() {
    frame = 0;
    for (const card of document.querySelectorAll(`${INLINE}, ${TAKEOVER}:not(:has(${INLINE}))`)) {
      if (!card.checkVisibility({ visibilityProperty: true })) continue;

      // 메뉴의 항목이나 다른 대화의 설정 대신 이 대화 입력창의 현재 권한을 읽는다.
      const view = card.closest(VIEW);
      if (backgroundId && (view?.dataset.cascadeId !== backgroundId || location.pathname !== `/c/${backgroundId}`)) continue;
      const presets = view ? [...view.querySelectorAll(PRESET)].filter(el => el.closest(VIEW) === view) : [];
      if (presets.length !== 1) continue;
      const label = presets[0].getAttribute('aria-label') || '';
      if (!/^(?:Agent permissions preset selector, current: |에이전트 권한 사전 설정 선택기, 현재: )(?:Turbo|터보)$|^(?:Agent permissions preset: |에이전트 권한 사전 설정: )(?:Turbo|터보), /u.test(label)) continue;

      const pending = waitingPermissions(view);
      if (pending.length === 1 && manuallyRequired(pending[0])) continue;
      const confirmed = confirmPermission(card, pending);
      if (!confirmed && (card.closest(TAKEOVER) || card).querySelector('[data-testid="subagent-permission-source"]')) continue;
      const button = approveButton(card, confirmed);
      if (!button || clicked.has(button) || !button.checkVisibility({ visibilityProperty: true })) continue;
      clicked.add(button);
      button.click();
    }
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(scan); };
  new MutationObserver(schedule).observe(document, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-label', 'aria-checked', 'disabled', 'hidden', 'data-cascade-id'],
  });
  schedule();

  if (typeof process === 'undefined' || isRemoteWeb) return;
  let ipc;
  try { ipc = require('electron').ipcRenderer; } catch { return; }
  const checked = new Map();
  let checking = false;

  async function checkOtherConversations() {
    if (checking) return;
    checking = true;
    try {
      const token = localStorage.getItem('agy_session_csrf_token');
      if (!token) return;
      // The RPC is read-only. Authorization still passes through the target conversation's own UI.
      const response = await fetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
        method: 'POST', credentials: 'include', signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': token },
        body: '{}',
      });
      if (!response.ok) return;
      const { trajectorySummaries } = await response.json();
      summaries = trajectorySummaries || {};
      schedule();
      if (backgroundId) return;
      const now = Date.now();
      for (const [key, time] of checked) if (time < now - 60000) checked.delete(key);
      for (const [id, summary] of Object.entries(trajectorySummaries || {})) {
        const target = summary.trajectoryMetadata?.parentConversationId || id;
        if (location.pathname === `/c/${target}`) continue;
        const ownPreset = trajectorySummaries[target]?.annotations?.permissionPreset;
        if (ownPreset && !/(?:UNSPECIFIED|_TURBO)$/.test(ownPreset)) continue;
        const waiting = summary.waitingSteps?.find(item => item.step?.requestedInteraction?.permission);
        if (!waiting || !summary.trajectoryId) continue;
        const permission = waiting.step.requestedInteraction.permission;
        if (manuallyRequired(permission)) continue;
        const key = `${summary.trajectoryId}:${waiting.stepIndex}`;
        if (checked.has(key)) continue;
        if (await ipc.invoke('ag-ko-check-background-approval', target)) checked.set(key, now);
        break;
      }
    } catch { /* An unavailable conversation leaves its approval pending. */ }
    finally { checking = false; }
  }

  checkOtherConversations();
  setInterval(checkOtherConversations, backgroundId ? 2000 : 6000);
  } catch (e) {
    try { console.warn('[ag-ko] turbo_approve failed', e); } catch {}
  }
})();
