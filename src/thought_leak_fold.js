;/* ==== Antigravity KO: Fold Leaked English Thought Monologues (Zero Data Loss) ==== */
(function () {
  'use strict';

  const STYLE_ID = 'ag-ko-thought-leak-style';
  const FOLD_ATTR = 'data-ag-ko-thought-leak-folded';
  const UI_ATTR = 'data-ag-ko-thought-leak-ui';

  // 명백한 Thought-Leak 메타 전환구 (단어 경계 \b 포함, 영문 내부 추론 직후 한국어 사용자 답변이 붙는 경계)
  const LEAK_BOUNDARY_RE = /\b(?:First\s+inform\s+the\s+user(?:\s+briefly)?\s+in\s+Korean|Let's\s+(?:inform|update|tell|report\s+to)\s+the\s+user(?:\s+briefly)?\s+in\s+Korean|Now\s+(?:respond|reply|report|inform\s+the\s+user)(?:\s+briefly)?\s+in\s+Korean|Respond\s+(?:to\s+the\s+user\s+)?in\s+Korean)[\s.:!\-–—]*/i;

  // 순수 영문 내부 추론 독백 시그니처 (일반 영어 안내 문장 오탐 방지를 위해 명백한 메타 독백 또는 2개 이상 내부 시그널 조합만 허용)
  const UNMISTAKABLE_MONOLOGUE_RE = /\b(?:First inform the user|Let's inform the user|Let's re-arm\b|OR even simpler:\s*let's\b|Let's check manage_subagents|Let's call invoke_subagent|Let's call send_message)\b/i;
  const THINKING_CUE_RE = /\b(?:LOOK AT\b|Why did .{2,60} not\b|Let's inspect|Let's verify|Let's check|Wait\s*[—:-]|WAIT A SECOND|remember .{2,60} earlier\?!)/;
  const AGENT_TECH_CUE_RE = /\b(?:tabId|schedule\(|invoke_subagent|send_message|manage_subagents|input\[type=|network endpoint|credentials:\s*'include'|window\.__[a-zA-Z0-9_]+|earlier\?!)\b/i;

  const nodeLastTextMap = new WeakMap();
  const activeUiPairs = new Set(); // { root, ui } — 고아 형제 UI 및 UI 유실 시 원본 복원용

  function countKoreanChars(str) {
    const m = String(str || '').match(/[가-힣]/g);
    return m ? m.length : 0;
  }

  function countLatinChars(str) {
    const m = String(str || '').match(/[A-Za-z]/g);
    return m ? m.length : 0;
  }

  function detectAppLang(overrideLang) {
    if (overrideLang === 'en' || overrideLang === 'ko') return overrideLang;
    try {
      const saved = typeof localStorage !== 'undefined' ? String(localStorage.getItem('ag_ko_lang') || '').toLowerCase() : '';
      if (saved === 'en' || saved.startsWith('en-')) return 'en';
      if (saved === 'ko' || saved.startsWith('ko-')) return 'ko';
    } catch {}
    try {
      const docLang = typeof document !== 'undefined' ? String(document.documentElement?.lang || '').toLowerCase() : '';
      if (docLang.startsWith('en')) return 'en';
      if (docLang.startsWith('ko')) return 'ko';
    } catch {}
    return 'ko';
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
    const pLatin = countLatinChars(prefix);
    const pKorean = countKoreanChars(prefix);
    // 앞부분은 순수 영문 독백 중심(최소 20자 영문, 한글 비율 15% 미만)이고 뒷부분은 실제 한국어 답변(한글 5자 이상)일 때만 분리
    if (pLatin < 20) return null;
    if (pKorean > 0 && pKorean / (pKorean + pLatin) >= 0.15) return null;
    if (countKoreanChars(suffix) < 5) return null;
    return { leakedPrefix: prefix, koreanBody: suffix, boundaryEndIndex: m.index + m[0].length };
  }

  function isPureEnglishThoughtLeak(rawText) {
    const txt = String(rawText || '').trim();
    if (txt.length < 40) return false;
    const latin = countLatinChars(txt);
    const korean = countKoreanChars(txt);
    if (latin < 30) return false;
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
    let cleaned = 0;
    for (const pair of activeUiPairs) {
      const rootAlive = Boolean(pair.root && pair.root.isConnected);
      const uiAlive = Boolean(pair.ui && pair.ui.isConnected);
      if (!rootAlive || !uiAlive) {
        if (uiAlive && typeof pair.ui.remove === 'function') {
          pair.ui.remove();
          cleaned++;
        }
        // UI만 사라지고 원본 root가 살아 있으면 영구 숨김 방지를 위해 즉시 원본 복원
        if (rootAlive && pair.root.hasAttribute && pair.root.hasAttribute(FOLD_ATTR)) {
          pair.root.removeAttribute(FOLD_ATTR);
          nodeLastTextMap.delete(pair.root);
          cleaned++;
        }
        activeUiPairs.delete(pair);
      }
    }
    return cleaned;
  }

  // 경계 이후 인라인 서식(<code>, <strong>, <a>, <br> 등)을 보존해 리치 클론 생성 (불가능 시 textContent 폴백)
  function buildCleanKoreanMirror(doc, sourceEl, koreanBody, boundaryEndIndex) {
    const cleanP = doc.createElement('p');
    cleanP.className = 'ag-tl-clean-body';
    if (sourceEl && typeof sourceEl.cloneNode === 'function' && Number.isFinite(boundaryEndIndex) && boundaryEndIndex > 0) {
      try {
        const cloned = sourceEl.cloneNode(true);
        let remaining = boundaryEndIndex;
        const trimWalk = (node) => {
          if (!node || remaining <= 0) return;
          if (node.nodeType === 3) {
            const val = String(node.nodeValue || '');
            if (val.length <= remaining) {
              remaining -= val.length;
              node.nodeValue = '';
            } else {
              node.nodeValue = val.slice(remaining);
              remaining = 0;
            }
            return;
          }
          const kids = Array.from(node.childNodes || []);
          for (let i = 0; i < kids.length && remaining > 0; i++) {
            trimWalk(kids[i]);
            if (kids[i].nodeType === 1 && !String(kids[i].textContent || '') && kids[i].tagName !== 'BR') {
              try { kids[i].remove(); } catch {}
            }
          }
        };
        trimWalk(cloned);
        if (String(cloned.textContent || '').trim()) {
          while (cloned.firstChild) cleanP.appendChild(cloned.firstChild);
          return cleanP;
        }
      } catch {}
    }
    cleanP.textContent = koreanBody;
    return cleanP;
  }

  function mountFoldUi(doc, targetEl, koreanBody, boundaryEndIndex) {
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
      cleanP = buildCleanKoreanMirror(doc, targetEl, koreanBody, boundaryEndIndex);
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
      nodeLastTextMap.delete(root);
      return false;
    }

    // 1) 개별 문단(<p>) 단위로 혼합 Thought Leak 판별 — 형제 <pre>/<ul>/<p> 서식을 100% 보존
    let foldedAnyParagraph = false;
    const paragraphs = typeof root.querySelectorAll === 'function' ? Array.from(root.querySelectorAll('p')) : [];
    for (let i = 0; i < paragraphs.length; i++) {
      const p = paragraphs[i];
      if (!p || (p.closest && p.closest(`pre, blockquote, [${UI_ATTR}="1"]`))) continue;
      const pText = String(p.textContent || '');
      const hasValidUi = !(p.getAttribute?.(FOLD_ATTR) === '1' && !findOwnSiblingUi(p));
      if (hasValidUi && nodeLastTextMap.get(p) === pText) {
        if (p.getAttribute?.(FOLD_ATTR) === '1' || findOwnSiblingUi(p)) foldedAnyParagraph = true;
        continue;
      }
      nodeLastTextMap.set(p, pText);
      const pMixed = splitThoughtLeakMixedText(pText);
      if (pMixed) {
        mountFoldUi(doc, p, pMixed.koreanBody, pMixed.boundaryEndIndex);
        foldedAnyParagraph = true;
      } else {
        cleanupOwnSiblingUi(p);
      }
    }
    if (foldedAnyParagraph) {
      cleanupOwnSiblingUi(root);
      nodeLastTextMap.delete(root);
      return true;
    }

    // 2) <p>가 없거나 순수 영문 독백 턴일 때만 root 단위 판별 (<pre>/<blockquote> 포함 루트는 서식 보존을 위해 전체 접기 금지)
    const hasRichBlocks = Boolean(typeof root.querySelector === 'function' && root.querySelector('pre, blockquote'));
    const proseText = extractProseTextWithoutCodeBlocks(root);
    const hasValidRootUi = !(root.getAttribute?.(FOLD_ATTR) === '1' && !findOwnSiblingUi(root));
    if (hasValidRootUi && nodeLastTextMap.get(root) === proseText) {
      return Boolean(root.getAttribute?.(FOLD_ATTR) === '1' || findOwnSiblingUi(root));
    }
    nodeLastTextMap.set(root, proseText);

    if (!hasRichBlocks) {
      const mixed = splitThoughtLeakMixedText(proseText);
      if (mixed) {
        mountFoldUi(doc, root, mixed.koreanBody, mixed.boundaryEndIndex);
        return true;
      }
      if (isPureEnglishThoughtLeak(proseText)) {
        mountFoldUi(doc, root, '', 0);
        return true;
      }
    }

    cleanupOwnSiblingUi(root);
    return false;
  }

  function scanAndFoldThoughtLeaks(doc, targetRoots, opts = {}) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d) return 0;
    // 영어 모드에서는 한국어 토글을 띄우거나 영어 응답을 접지 않음
    if (detectAppLang(opts.lang) === 'en') {
      for (const pair of Array.from(activeUiPairs)) {
        cleanupOwnSiblingUi(pair.root);
      }
      return 0;
    }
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
      detectAppLang,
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
