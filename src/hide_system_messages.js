;/* ==== Antigravity KO: Hide Internal <SYSTEM_MESSAGE> & Auto-Reinject Bubbles ==== */
(function () {
  'use strict';

  const STYLE_ID = 'ag-ko-hide-sysmsg-style';
  const HIDE_ATTR = 'data-ag-ko-hidden-sysmsg';
  const ROLE_PREFIX_RE = /^(?:User|사용자|ユーザー)\s+/i;
  const ADDITIONAL_META_TAIL_RE = /\s*<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>\s*$/i;
  const USER_REQUEST_WRAP_RE = /^<USER_REQUEST>([\s\S]*)<\/USER_REQUEST>$/i;
  const SYS_MSG_PREAMBLE_RE = /The following is a\s*<SYSTEM_MESSAGE>\s*not actually sent by the user\.[\s\S]*?pay attention to\.\s*/gi;
  const SYS_MSG_BLOCK_RE = /<SYSTEM_MESSAGE>([\s\S]*?)<\/SYSTEM_MESSAGE>/gi;
  const INTERNAL_PAYLOAD_SIGNAL_RE = /(?:\[Message\]\s+timestamp=\d{4}-\d{2}-\d{2}T|sender=[^\s]+|priority=MESSAGE_PRIORITY_[A-Z]+|\[Notice\]\s+All your subagents|Task id\s+"[^"]+"\s+finished with result:)/i;
  const CT_REINJECT_HEADER_RE = /^(?:\[컨트롤 타워 기본 지침 재적용\]|\[Control Tower Default Instructions Re-applied\])/;
  const CT_REINJECT_MARKER_TAIL_RE = /\[CT-REINJECT-MARKER:[^\]]+\]\s*$/;

  function isPureInternalSystemMessage(rawText) {
    let txt = String(rawText || '').trim();
    if (!txt) return false;

    // 접근성 숨김 라벨(User / 사용자 / ユーザー)이 앞에 붙은 경우 제거
    txt = txt.replace(ROLE_PREFIX_RE, '').trim();
    if (!txt) return false;

    // 말미 <ADDITIONAL_METADATA>...</ADDITIONAL_METADATA> 제거
    txt = txt.replace(ADDITIONAL_META_TAIL_RE, '').trim();

    // 전체 문자열이 <USER_REQUEST>...</USER_REQUEST>로만 감싸진 경우만 언래핑
    // (바깥에 사용자가 직접 쓴 텍스트가 있으면 언래핑하지 않아 오탐 원천 차단)
    const urM = USER_REQUEST_WRAP_RE.exec(txt);
    if (urM) {
      txt = urM[1].trim();
    }
    if (!txt) return false;

    // 1) CT 컴팩션 자동 재주입 메시지 (헤더로 시작하고 [CT-REINJECT-MARKER:...]로 끝나며 뒤에 사용자 질문이 덧붙지 않은 순수 자동 메시지)
    if (CT_REINJECT_HEADER_RE.test(txt) && CT_REINJECT_MARKER_TAIL_RE.test(txt)) {
      return true;
    }

    // 2) 순수 <SYSTEM_MESSAGE>...</SYSTEM_MESSAGE> 블록(1개 이상)만으로 구성되고, 모든 블록이 내부 시스템 헤더를 만족하는 경우
    let blockCount = 0;
    let allBlocksInternal = true;
    let remainder = txt.replace(SYS_MSG_PREAMBLE_RE, '');
    remainder = remainder.replace(SYS_MSG_BLOCK_RE, (_full, inner) => {
      blockCount++;
      if (!INTERNAL_PAYLOAD_SIGNAL_RE.test(String(inner || ''))) {
        allBlocksInternal = false;
      }
      return '';
    });

    if (blockCount > 0 && allBlocksInternal && remainder.trim() === '') {
      return true;
    }

    return false;
  }

  function extractMessageTextForClassification(target) {
    if (!target) return '';
    if (typeof target.querySelector === 'function') {
      const contentEl = target.querySelector('[data-testid="user-message-content"]');
      if (contentEl && String(contentEl.textContent || '').trim()) {
        return String(contentEl.textContent || '');
      }
      const bubbleEl = target.querySelector('[data-testid="user-message-bubble"]');
      if (bubbleEl && String(bubbleEl.textContent || '').trim()) {
        return String(bubbleEl.textContent || '');
      }
    }
    return String(target.textContent || '');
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
    return 'ko';
  }

  function ensureStyle(doc) {
    if (!doc || !doc.head || (doc.getElementById && doc.getElementById(STYLE_ID))) return;
    try {
      const st = doc.createElement('style');
      st.id = STYLE_ID;
      st.textContent = `
        [${HIDE_ATTR}="1"] {
          display: none !important;
          height: 0 !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: hidden !important;
        }
      `;
      doc.head.appendChild(st);
    } catch {}
  }

  function scanAndHideSystemMessages(doc, overrideLang) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || typeof d.querySelectorAll !== 'function') return 0;
    ensureStyle(d);
    const lang = detectLang(overrideLang);

    const nodes = d.querySelectorAll('[data-testid="user-message"], [data-testid="user-message-bubble"]');
    const seen = new Set();
    let hiddenCount = 0;

    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!el) continue;
      const target = (typeof el.closest === 'function' && (el.closest('[data-testid="user-message"]') || el.closest('[data-testid="user-message-bubble"]'))) || el;
      if (seen.has(target)) continue;
      seen.add(target);

      // 접근성 sr-only 라벨에 일본어 'ユーザー'가 남아 있으면 한국어 '사용자'로 보정
      if (lang === 'ko' && typeof target.querySelector === 'function') {
        try {
          const srH5 = target.querySelector('h5.sr-only');
          if (srH5 && String(srH5.textContent || '').trim() === 'ユーザー') {
            srH5.textContent = '사용자';
          }
        } catch {}
      }

      const txt = extractMessageTextForClassification(target);
      const shouldHide = isPureInternalSystemMessage(txt);
      if (shouldHide) {
        if (target.getAttribute(HIDE_ATTR) !== '1') {
          target.setAttribute(HIDE_ATTR, '1');
        }
        hiddenCount++;
      } else if (target.hasAttribute(HIDE_ATTR)) {
        // 가상 스크롤에서 동일 DOM 노드가 실제 사용자 메시지로 재사용될 때 즉시 숨김 해제
        target.removeAttribute(HIDE_ATTR);
      }
    }

    // Antigravity v2.43+에서는 타이머/서브에이전트 <USER_REQUEST><SYSTEM_MESSAGE>가 대화 영역 내 일반 <p>로도 렌더링됨
    const bareParagraphs = d.querySelectorAll('[data-testid="conversation-view"] p, [data-markdown-root] p, [data-testid="agent-response"] p');
    for (let i = 0; i < bareParagraphs.length; i++) {
      const p = bareParagraphs[i];
      if (!p || seen.has(p)) continue;
      seen.add(p);
      // 코드 블록/인용문/자체 토글 UI나 이미 user-message 단위로 처리된 내부 문단은 건드리지 않음
      if (typeof p.closest === 'function' && p.closest('pre, code, blockquote, [data-ag-ko-thought-leak-ui="1"], [data-testid="user-message"], [data-testid="user-message-bubble"]')) {
        continue;
      }
      const txt = String(p.textContent || '');
      const trimmed = txt.trim();
      // 순수 <p><code>&lt;SYSTEM_MESSAGE&gt;...</code></p> 코드 예시 문단은 오탐 방지를 위해 숨기지 않음
      let isPureCodeParagraph = false;
      if (trimmed && typeof p.querySelectorAll === 'function') {
        const codes = p.querySelectorAll('code');
        if (codes && codes.length > 0) {
          let codeLen = 0;
          for (let c = 0; c < codes.length; c++) {
            codeLen += String(codes[c].textContent || '').trim().length;
          }
          const hasOuterUserWrapper = /^(?:User|사용자|ユーザー)\s+<USER_REQUEST>/i.test(trimmed);
          if (!hasOuterUserWrapper && codeLen >= trimmed.length * 0.8) {
            isPureCodeParagraph = true;
          }
        }
      }
      const maybeSys = !isPureCodeParagraph && (txt.includes('<SYSTEM_MESSAGE>') || txt.includes('[CT-REINJECT-MARKER:'));
      const shouldHide = maybeSys && isPureInternalSystemMessage(txt);
      if (shouldHide) {
        if (p.getAttribute(HIDE_ATTR) !== '1') {
          p.setAttribute(HIDE_ATTR, '1');
        }
        hiddenCount++;
      } else if (p.hasAttribute(HIDE_ATTR)) {
        p.removeAttribute(HIDE_ATTR);
      }
    }
    return hiddenCount;
  }

  function isOnlyOwnHideAttrMutation(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (!m || m.type !== 'attributes' || m.attributeName !== HIDE_ATTR) return false;
    }
    return true;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      isPureInternalSystemMessage,
      scanAndHideSystemMessages,
      isOnlyOwnHideAttrMutation,
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__agKoHideSysMsgInstalled) {
    window.__agKoHideSysMsgInstalled = true;
    let timer = null;
    const scheduleScan = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        try { scanAndHideSystemMessages(document); } catch {}
      }, 150);
    };
    const start = () => {
      try { scanAndHideSystemMessages(document); } catch {}
      try {
        new MutationObserver((mutations) => {
          if (isOnlyOwnHideAttrMutation(mutations)) return;
          scheduleScan();
        }).observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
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
