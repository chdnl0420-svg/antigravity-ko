;/* ==== Antigravity KO: Fold Leaked English Thought Monologues (Zero Data Loss) ==== */
(function () {
  'use strict';

  const STYLE_ID = 'ag-ko-thought-leak-style';
  const FOLD_ATTR = 'data-ag-ko-thought-leak-folded';
  const UI_ATTR = 'data-ag-ko-thought-leak-ui';

  // 명백한 Thought-Leak 메타 전환구 (영문 내부 추론 직후 한국어 사용자 답변이 붙는 경계)
  const LEAK_BOUNDARY_RE = /(?:First\s+inform\s+the\s+user(?:\s+briefly)?\s+in\s+Korean|Let's\s+(?:inform|update|tell|report\s+to)\s+the\s+user(?:\s+briefly)?\s+in\s+Korean|Now\s+(?:respond|reply|report|inform\s+the\s+user)(?:\s+briefly)?\s+in\s+Korean|Respond\s+(?:to\s+the\s+user\s+)?in\s+Korean)[\s.:!\-–—]*/i;

  // 순수 영문 내부 추론 독백 시그니처 (일반 영어 안내 문장 오탐 방지를 위해 명백한 메타 독백 또는 2개 이상 내부 시그널 조합만 허용)
  const UNMISTAKABLE_MONOLOGUE_RE = /\b(?:First inform the user|Let's inform the user|Let's re-arm\b|OR even simpler:\s*let's\b|Let's check manage_subagents|Let's call invoke_subagent|Let's call send_message)\b/i;
  const THINKING_CUE_RE = /\b(?:LOOK AT\b|Why did .{2,60} not\b|Let's inspect|Let's verify|Let's check|Wait\s*[—:-]|WAIT A SECOND|remember .{2,60} earlier\?!)/;
  const AGENT_TECH_CUE_RE = /\b(?:tabId|schedule\(|invoke_subagent|send_message|manage_subagents|input\[type=|network endpoint|credentials:\s*'include'|window\.__[a-zA-Z0-9_]+|earlier\?!)\b/i;

  const rootLastTextMap = new WeakMap();
  const activeUiPairs = new Set(); // { root, ui } — 고아 형제 UI 정리용

  function countKoreanChars(str) {
    const m = String(str || '').match(/[가-힣]/g);
    return m ? m.length : 0;
  }

  function countLatinChars(str) {
    const m = String(str || '').match(/[A-Za-z]/g);
    return m ? m.length : 0;
  }

  // <pre> 및 <blockquote> 내부 텍스트는 코드/인용 오탐 방지를 위해 판정 텍스트에서 제외
  function extractProseTextWithoutCodeBlocks(root) {
    if (!root) return '';
    if (!root.childNodes || !root.childNodes.length) {
      return String(root.textContent || '');
    }
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        parts.push(String(node.nodeValue || ''));
        return;
      }
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'PRE' || tag === 'BLOCKQUOTE' || tag === 'SCRIPT' || tag === 'STYLE') return;
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i++) walk(kids[i]);
    };
    walk(root);
    return parts.join('');
  }

  function splitThoughtLeakMixedText(rawText) {
    const txt = String(rawText || '');
    if (!txt) return null;
    const m = LEAK_BOUNDARY_RE.exec(txt);
    if (!m) return null;
    const prefix = txt.slice(0, m.index + m[0].length).trim();
    const suffix = txt.slice(m.index + m[0].length).trim();
    if (!prefix || !suffix) return null;
    if (countLatinChars(prefix) < 20) return null;
    if (countKoreanChars(suffix) < 5) return null;
    return { leakedPrefix: prefix, koreanBody: suffix };
  }

  function isPureEnglishThoughtLeak(rawText) {
    const txt = String(rawText || '').trim();
    if (txt.length < 40) return false;
    const latin = countLatinChars(txt);
    const korean = countKoreanChars(txt);
    if (latin < 30) return false;
    // 한국어 비율이 25% 이상이면 정상 한국어 기술 설명으로 간주 (오탐 방지)
    if (korean > 0 && korean / (korean + latin) >= 0.25) return false;

    if (UNMISTAKABLE_MONOLOGUE_RE.test(txt)) return true;
    if (THINKING_CUE_RE.test(txt) && AGENT_TECH_CUE_RE.test(txt)) return true;
    return false;
  }

  function ensureStyle(doc) {
    if (!doc || !doc.head || (doc.getElementById && doc.getElementById(STYLE_ID))) return;
    try {
      const st = doc.createElement('style');
      st.id = STYLE_ID;
      st.textContent = `
        [${FOLD_ATTR}="1"] {
          display: none !important;
        }
        [${UI_ATTR}="1"] {
          display: flex;
          flex-direction: column;
          gap: 6px;
          margin: 4px 0;
        }
        [${UI_ATTR}="1"] .ag-tl-toggle {
          align-self: flex-start;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 9px;
          border-radius: 999px;
          border: 1px solid rgba(148, 163, 184, 0.28);
          background: rgba(148, 163, 184, 0.08);
          color: inherit;
          opacity: 0.72;
          font-size: 11.5px;
          cursor: pointer;
          transition: opacity 120ms ease, background 120ms ease;
        }
        [${UI_ATTR}="1"] .ag-tl-toggle:hover {
          opacity: 1;
          background: rgba(148, 163, 184, 0.16);
        }
        [${UI_ATTR}="1"] .ag-tl-clean-body {
          margin: 0;
          white-space: pre-wrap;
          line-height: inherit;
        }
      `;
      doc.head.appendChild(st);
    } catch {}
  }

  function findOwnSiblingUi(el) {
    const next = el && el.nextElementSibling;
    if (next && next.getAttribute && next.getAttribute(UI_ATTR) === '1') return next;
    return null;
  }

  function cleanupOwnSiblingUi(el) {
    const ui = findOwnSiblingUi(el);
    if (ui && typeof ui.remove === 'function') ui.remove();
    for (const pair of activeUiPairs) {
      if (pair.root === el || pair.ui === ui) {
        if (pair.ui && pair.ui !== ui && typeof pair.ui.remove === 'function') pair.ui.remove();
        activeUiPairs.delete(pair);
      }
    }
    if (el && el.hasAttribute && el.hasAttribute(FOLD_ATTR)) {
      el.removeAttribute(FOLD_ATTR);
    }
    if (el && el.dataset) {
      delete el.dataset.agTlExpanded;
    }
  }

  function cleanupOrphanFoldUis() {
    let removed = 0;
    for (const pair of activeUiPairs) {
      if (!pair.root || !pair.root.isConnected || !pair.ui || !pair.ui.isConnected) {
        if (pair.ui && pair.ui.isConnected && typeof pair.ui.remove === 'function') {
          pair.ui.remove();
          removed++;
        }
        activeUiPairs.delete(pair);
      }
    }
    return removed;
  }

  function mountFoldUi(doc, targetEl, koreanBody) {
    let ui = findOwnSiblingUi(targetEl);
    if (!ui) {
      ui = doc.createElement('div');
      ui.setAttribute(UI_ATTR, '1');
      ui.setAttribute('data-ag-ko-skip', '1');
      ui.setAttribute('data-testid', koreanBody ? 'ag-ko-thought-leak-clean' : 'ag-ko-thought-leak-toggle');
      if (targetEl.parentElement && typeof targetEl.parentElement.insertBefore === 'function') {
        targetEl.parentElement.insertBefore(ui, targetEl.nextElementSibling || null);
      } else {
        return;
      }
      activeUiPairs.add({ root: targetEl, ui });
    }

    while (ui.children && ui.children.length > 0) {
      ui.children[0].remove();
    }

    const isExpanded = Boolean(targetEl.dataset && targetEl.dataset.agTlExpanded === '1');
    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'ag-tl-toggle';
    toggleBtn.textContent = isExpanded
      ? '💭 내부 추론 접기'
      : (koreanBody ? '💭 내부 추론 보기' : '💭 내부 추론 과정 (눌러서 보기)');

    let cleanP = null;
    if (koreanBody) {
      cleanP = doc.createElement('p');
      cleanP.className = 'ag-tl-clean-body';
      cleanP.textContent = koreanBody;
      cleanP.style.display = isExpanded ? 'none' : '';
    }

    toggleBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const nowExp = !(targetEl.dataset && targetEl.dataset.agTlExpanded === '1');
      if (targetEl.dataset) targetEl.dataset.agTlExpanded = nowExp ? '1' : '0';
      if (nowExp) {
        targetEl.removeAttribute(FOLD_ATTR);
        toggleBtn.textContent = '💭 내부 추론 접기';
        if (cleanP) cleanP.style.display = 'none';
      } else {
        targetEl.setAttribute(FOLD_ATTR, '1');
        toggleBtn.textContent = koreanBody ? '💭 내부 추론 보기' : '💭 내부 추론 과정 (눌러서 보기)';
        if (cleanP) cleanP.style.display = '';
      }
    });

    ui.appendChild(toggleBtn);
    if (cleanP) ui.appendChild(cleanP);

    if (isExpanded) {
      targetEl.removeAttribute(FOLD_ATTR);
    } else {
      targetEl.setAttribute(FOLD_ATTR, '1');
    }
  }

  function processMarkdownRoot(doc, root) {
    if (!root) return false;
    // 제외 분기(사용자 메시지 버블)로 진입하기 전에 기존 자체 UI/속성이 있으면 반드시 복원 정리
    if (root.closest && root.closest('[data-testid="user-message"], [data-testid="user-message-bubble"]')) {
      cleanupOwnSiblingUi(root);
      rootLastTextMap.delete(root);
      return false;
    }

    const proseText = extractProseTextWithoutCodeBlocks(root);
    if (rootLastTextMap.get(root) === proseText) {
      return Boolean(root.getAttribute?.(FOLD_ATTR) === '1' || findOwnSiblingUi(root));
    }
    rootLastTextMap.set(root, proseText);

    const mixed = splitThoughtLeakMixedText(proseText);
    if (mixed) {
      mountFoldUi(doc, root, mixed.koreanBody);
      return true;
    }

    if (isPureEnglishThoughtLeak(proseText)) {
      mountFoldUi(doc, root, '');
      return true;
    }

    cleanupOwnSiblingUi(root);
    return false;
  }

  function scanAndFoldThoughtLeaks(doc, targetRoots) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d) return 0;
    ensureStyle(d);
    cleanupOrphanFoldUis();

    const roots = targetRoots
      ? Array.from(targetRoots)
      : (typeof d.querySelectorAll === 'function'
        ? Array.from(d.querySelectorAll('[data-testid="agent-response"] [data-markdown-root], [data-markdown-root]'))
        : []);

    const seen = new Set();
    let foldedCount = 0;
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      if (!root || seen.has(root)) continue;
      seen.add(root);
      if (processMarkdownRoot(d, root)) foldedCount++;
    }
    return foldedCount;
  }

  function isAllInsideOwnThoughtLeakUi(mutations) {
    if (!Array.isArray(mutations) || mutations.length === 0) return false;
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (!m || !m.target) return false;
      if (m.type === 'attributes' && m.attributeName === FOLD_ATTR) continue;
      const el = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      if (!el || typeof el.closest !== 'function' || !el.closest(`[${UI_ATTR}="1"]`)) return false;
    }
    return true;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      extractProseTextWithoutCodeBlocks,
      splitThoughtLeakMixedText,
      isPureEnglishThoughtLeak,
      cleanupOrphanFoldUis,
      scanAndFoldThoughtLeaks,
      isAllInsideOwnThoughtLeakUi,
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__agKoThoughtLeakFoldInstalled) {
    window.__agKoThoughtLeakFoldInstalled = true;
    const dirtyRoots = new Set();
    let fullScanNeeded = false;
    let timer = null;

    const flushDirty = () => {
      timer = null;
      try {
        if (fullScanNeeded) {
          fullScanNeeded = false;
          dirtyRoots.clear();
          scanAndFoldThoughtLeaks(document);
        } else if (dirtyRoots.size > 0) {
          const batch = Array.from(dirtyRoots);
          dirtyRoots.clear();
          scanAndFoldThoughtLeaks(document, batch);
        } else {
          cleanupOrphanFoldUis();
        }
      } catch {}
    };

    const scheduleFlush = () => {
      if (timer) return;
      timer = setTimeout(flushDirty, 250);
    };

    const start = () => {
      try { scanAndFoldThoughtLeaks(document); } catch {}
      try {
        new MutationObserver((mutations) => {
          if (isAllInsideOwnThoughtLeakUi(mutations)) return;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (!m) continue;
            const t = m.target;
            const closestRoot = t && typeof t.closest === 'function' ? t.closest('[data-markdown-root]') : null;
            if (closestRoot) {
              dirtyRoots.add(closestRoot);
            } else if (m.addedNodes && m.addedNodes.length) {
              for (let j = 0; j < m.addedNodes.length; j++) {
                const n = m.addedNodes[j];
                if (!n || n.nodeType !== 1) continue;
                if (n.getAttribute && n.getAttribute(UI_ATTR) === '1') continue;
                if (n.matches && n.matches('[data-markdown-root]')) {
                  dirtyRoots.add(n);
                } else if (n.querySelectorAll) {
                  const found = n.querySelectorAll('[data-markdown-root]');
                  for (let k = 0; k < found.length; k++) dirtyRoots.add(found[k]);
                }
              }
            }
          }
          scheduleFlush();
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
