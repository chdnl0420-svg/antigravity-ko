;/* ==== Antigravity PC 원격: 서버리스 [CT] 태그 기반 컨트롤 타워 & 우측 스레드 패널 ==== */
(function () {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!window.__agKoRemotePreload) return;
    if (/^(?:accounts|myaccount|gds)\.google\.com$/i.test(location.hostname)) return;
    if (window.__agKoRemoteProjectModeInstalled) return;
    window.__agKoRemoteProjectModeInstalled = true;

    const EMBED_NAME_M = /^ag-ct-thread-embed(?::([a-f0-9-]{36}))?$/i.exec(String(window.name || ''));
    const EMBED_HASH_M = /ag_ct_embed=([a-f0-9-]{36})/i.exec(String(location.hash || ''));
    const IS_EMBEDDED_THREAD = Boolean(EMBED_NAME_M || EMBED_HASH_M) || /[?&]ag_ct_embed=1(?:&|$)/.test(location.search);
    if (IS_EMBEDDED_THREAD) {
      const targetConvId = (EMBED_NAME_M && EMBED_NAME_M[1]) || (EMBED_HASH_M && EMBED_HASH_M[1]) || '';
      const injectEmbedClean = () => {
        if (document.getElementById('ag-rct-embed-clean')) return;
        const st = document.createElement('style');
        st.id = 'ag-rct-embed-clean';
        st.textContent = `
          #ag-rct-pane, #ag-rct-expand, #ag-rct-group {
            display: none !important;
          }
          [data-testid="sidebar"], [data-testid="conversation-list-sidebar"], aside, nav[aria-label*="sidebar" i] {
            position: fixed !important; left: -9999px !important; top: 0 !important;
            width: 260px !important; height: 100vh !important; opacity: 0 !important; pointer-events: none !important;
          }
          html, body { overflow-x: hidden !important; }
        `;
        (document.head || document.documentElement).appendChild(st);
      };
      if (document.head || document.documentElement) injectEmbedClean();
      else document.addEventListener('DOMContentLoaded', injectEmbedClean, { once: true });

      if (targetConvId) {
        let tries = 0;
        let pushedOnce = false;
        const navTimer = setInterval(() => {
          tries++;
          const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
          const curId = view ? (view.getAttribute('data-cascade-id') || '') : '';
          if (curId && curId.toLowerCase() === targetConvId.toLowerCase()) { clearInterval(navTimer); return; }
          const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${targetConvId}"]`);
          if (row) {
            const clickable = row.querySelector('a, button, [role="button"]') || row;
            try { clickable.click(); } catch {}
            clearInterval(navTimer);
            return;
          }
          if (!pushedOnce && tries >= 4) {
            pushedOnce = true;
            try {
              history.pushState({}, '', `/c/${targetConvId}`);
              window.dispatchEvent(new PopStateEvent('popstate'));
            } catch {}
          }
          if (tries >= 40) clearInterval(navTimer);
        }, 200);
      }
      return;
    }

    const UUID_RE = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i;
    const CT_TAG_RE = /^(\[CT(?:-(?:보관|ARCHIVED))?\]\s*)/i;
    const CT_TAG_ANY_RE = /(\[CT(?:-(?:보관|ARCHIVED))?\]\s*)/i;
    const CT_ARCHIVED_RE = /^\[CT-(?:보관|ARCHIVED)\]\s*/i;
    function setRctDiag(state) {
      try { if (document.documentElement?.dataset) document.documentElement.dataset.agRctState = String(state || ''); } catch {}
    }
    setRctDiag('init');
    try { console.info('[AG-RCT] initialized', location.href); } catch {}
    const REL_TIME_EXACT_RE = /^(?:방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const REL_TIME_TAIL_RE = /\s*(방금(?:\s*전)?|just\s*now|now|\d+\s*(?:초|분|시간|일|주|개월|년)(?:\s*전)?|\d+\s*(?:sec|min|hr|day|wk|mo|yr)s?(?:\s*ago)?|\d+\s*[smhdwy](?:\s*ago)?)$/i;
    const CLOUD_DISCONNECTED_RE = /^(?:Remote Conversations|원격 대화|Connect|연결되지 않음|Not connected)$/i;
    const THREADS_CACHE_KEY = 'ag_rct_threads_cache_v4';
    const STALE_THREAD_MS = 3 * 24 * 60 * 60 * 1000;
    const CT_INSTRUCTIONS_VER = '2026-12-13-v5';
    const CT_INST_SYNC_PREFIX = 'ag_rct_inst_ver_';

    function buildCtAutoSyncPrefix(isEn) {
      if (isEn) {
        return [
          '[Updated Control Tower Guidelines (Auto-Synced)]',
          '1. Distribute work in parallel (max 3 threads): Never pile independent tasks onto a running thread; assign to another idle thread or spawn a new thread (up to 3 total).',
          '2. Announce delegation & dynamic title: Always tell the user in chat which thread (by readable role/task name) gets what task before delegating, and start reused-thread messages with `[Task: short new task name]`.',
          '3. Mandatory 1-minute chat progress updates: While any child thread is running, check every 60s and always post a visible 1–2 line concrete progress update in chat.',
          '4. No raw IDs in chat: Never write raw thread/session UUIDs or hex IDs in user-facing chat messages; always use readable role/task names.',
          '---',
        ].join('\n');
      }
      return [
        '[최신 컨트롤 타워 공통 지침 자동 반영]',
        '1. 한 스레드 몰아주기 금지·병렬 분산: 실행 중인 스레드에 독립 작업을 쌓지 말고 다른 유휴 스레드나 새 스레드(최대 3개)에 병렬 분산하세요.',
        '2. 위임 사전 안내 & 이름 자동 갱신: 스레드에 일을 맡기기 전 채팅으로 어느 스레드(역할·작업명)에 무슨 일을 맡기는지 미리 알리고, 기존 스레드 재활용 시 첫 줄에 `[작업: 짧은 새 작업명]`을 적으세요.',
        '3. 매 1분 진행 보고 필수: 실행 중인 스레드가 있으면 60초 타이머로 점검하며 매 1분 채팅으로 구체적 진행 내용을 1~2줄 보고하세요.',
        '4. 채팅에 ID 표기 금지: 사용자 채팅에는 스레드·세션 UUID나 해시 ID를 절대 적지 말고 읽기 쉬운 역할·작업명으로만 부르세요.',
        '---',
      ].join('\n');
    }

    function maybeInjectCtInstructionsIntoSendPayload(payloadObj, cidHint, isCtFn, storageObj, isEn) {
      try {
        if (!payloadObj || typeof payloadObj !== 'object') return false;
        const cid = String(payloadObj.cascadeId || payloadObj.conversationId || cidHint || '').trim();
        if (!cid || typeof isCtFn !== 'function' || !isCtFn(cid)) return false;
        const store = storageObj || (typeof localStorage !== 'undefined' ? localStorage : null);
        if (!store) return false;
        if (store.getItem(CT_INST_SYNC_PREFIX + cid) === CT_INSTRUCTIONS_VER) return false;
        const items = payloadObj.items;
        if (!Array.isArray(items) || !items.length || !items[0] || typeof items[0].text !== 'string') return false;
        const origText = items[0].text;
        if (!origText.trim()) return false;
        if (origText.includes('[최신 컨트롤 타워 공통 지침 자동 반영]') || origText.includes('[Updated Control Tower Guidelines (Auto-Synced)]')) {
          try { store.setItem(CT_INST_SYNC_PREFIX + cid, CT_INSTRUCTIONS_VER); } catch {}
          return false;
        }
        items[0].text = `${buildCtAutoSyncPrefix(Boolean(isEn))}\n\n${origText}`;
        try { store.setItem(CT_INST_SYNC_PREFIX + cid, CT_INSTRUCTIONS_VER); } catch {}
        return true;
      } catch {
        return false;
      }
    }

    function installCtInstructionSyncFetchHook(urlStr, init) {
      try {
        if (!init || typeof init.body !== 'string') return init;
        const trimmed = init.body.trim();
        const isEn = detectAppLang() === 'en';
        const curCid = getCurrentConvId();
        if (/\/SendUserCascadeMessage\b/.test(urlStr) && trimmed.startsWith('{')) {
          const parsed = JSON.parse(trimmed);
          if (maybeInjectCtInstructionsIntoSendPayload(parsed, curCid, isKnownOrMarkedCt, localStorage, isEn)) {
            return { ...init, body: JSON.stringify(parsed) };
          }
        } else if (/\/ProxyCommand\b|\/ForwardProxyCommand\b/.test(urlStr) && trimmed.startsWith('[')) {
          const arr = JSON.parse(trimmed);
          if (Array.isArray(arr) && typeof arr[1] === 'string' && /\/SendUserCascadeMessage\b/.test(arr[1]) && typeof arr[2] === 'string') {
            const decoded = rctB64ToUtf8(arr[2]);
            if (decoded && decoded.trim().startsWith('{')) {
              const parsed = JSON.parse(decoded);
              if (maybeInjectCtInstructionsIntoSendPayload(parsed, curCid, isKnownOrMarkedCt, localStorage, isEn)) {
                arr[2] = rctUtf8ToB64(JSON.stringify(parsed));
                return { ...init, body: JSON.stringify(arr) };
              }
            }
          }
        }
      } catch {}
      return init;
    }
    const KNOWN_CTS_KEY = 'ag_rct_known_cts';
    const CTX_CACHE_KEY = 'ag_ct_ctx_v1';
    const ARCH_OVERRIDE_KEY = 'ag_ct_arch_override_v1';
    const HIDDEN_CTS_KEY = 'ag_ct_hidden_v1';
    const RECENT_FOLDERS_KEY = 'ag_ct_recent_folders_v1';
    const KNOWN_WORKSPACES_KEY = 'ag_ct_known_workspaces_v1';
    const WS_EXCLUDE_RE = /(?:[\\/]\.gemini\b|[\\/]AppData\b|[\\/]node_modules\b|[\\/]\.git\b|[\\/]Temp\b|[\\/]Program Files\b|[\\/]Windows\b|[\\/]\.system_generated\b|\.(?:js|ts|kt|json|png|jpg|jpeg|webp|mp4|log|jsonl|apk|exe|dll|css|html|md|txt|ps1|vbs|xml|gradle|kts)$)/i;
    try {
      localStorage.removeItem('ag_rct_threads_cache_v1');
      localStorage.removeItem('ag_rct_threads_cache_v2');
      localStorage.removeItem('ag_rct_threads_cache_v3');
    } catch {}
    let ipc = null;
    try { ipc = require('electron').ipcRenderer; } catch {}
    function normalizeWorkspacePath(raw) {
      let s = String(raw || '').trim();
      if (!s) return '';
      for (let i = 0; i < 2; i++) {
        if (!/%[0-9a-f]{2}/i.test(s)) break;
        try {
          const d = decodeURIComponent(s);
          if (d === s) break;
          s = d;
        } catch {
          s = s.replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/%5C/gi, '/').replace(/%20/g, ' ');
          break;
        }
      }
      s = s.replace(/^file:\/\/\/?/i, '').replace(/\\\\+/g, '/').replace(/\\+/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '').trim();
      if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
      if (/^[a-z]:\//.test(s)) s = s[0].toUpperCase() + s.slice(1);
      if (s.length < 3 || s.length > 180 || /[\x00-\x1f<>|*?"]/.test(s)) return '';
      if (/^(?:standalone|outside-of-project|프로젝트 없음|No project|이 컴퓨터|This computer)$/i.test(s)) return '';
      if (WS_EXCLUDE_RE.test(s)) return '';
      return s;
    }
    function dedupeWorkspaces(arr, limit) {
      const out = [];
      const seen = new Set();
      for (const item of (Array.isArray(arr) ? arr : [])) {
        const n = normalizeWorkspacePath(item);
        if (!n) continue;
        const k = n.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(n);
      }
      const winSuffixes = new Set(
        out.filter(p => /^[A-Z]:\//.test(p)).map(p => p.slice(2).toLowerCase())
      );
      let filtered = out.filter(p => !(p.startsWith('/') && winSuffixes.has(p.toLowerCase())));
      // 실제 프로젝트 폴더가 1개 이상 있으면 단순 사용자 홈 디렉토리(예: C:/Users/NX3GAMES)는 제외
      const hasRealProject = filtered.some(p => !/^[A-Z]:\/Users\/[^/]+$/i.test(p));
      if (hasRealProject) {
        filtered = filtered.filter(p => !/^[A-Z]:\/Users\/[^/]+$/i.test(p));
      }
      return limit ? filtered.slice(0, limit) : filtered;
    }
    function loadKnownWorkspaces() {
      try {
        const raw = localStorage.getItem(KNOWN_WORKSPACES_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return dedupeWorkspaces(arr, 12);
      } catch { return []; }
    }
    function rememberKnownWorkspace(ws) {
      const f = normalizeWorkspacePath(ws);
      if (!f) return;
      const next = [f, ...loadKnownWorkspaces().filter(x => x.toLowerCase() !== f.toLowerCase())].slice(0, 12);
      try { localStorage.setItem(KNOWN_WORKSPACES_KEY, JSON.stringify(next)); } catch {}
    }
    function parseWorkspacesFromPayload(text) {
      if (!text || text.length < 6 || text.length > 2_000_000) return 0;
      let count = 0;
      const seen = new Set();
      const hit = raw => {
        const norm = normalizeWorkspacePath(raw);
        if (!norm) return;
        const k = norm.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        rememberKnownWorkspace(norm);
        count++;
      };
      if (/workspace|rootPath|projectPath|folderUri|ListProjects/i.test(text)) {
        const jsonRe = /"(?:workspaceUri|workspacePath|rootPath|projectPath|folderUri)"\s*:\s*"([^"\\]{2,180})"/gi;
        let m;
        while ((m = jsonRe.exec(text)) !== null && count < 20) hit(m[1]);
      }
      const pathRes = [
        /file:\/\/\/?([A-Za-z](?::|%3A)\/[^\x00-\x1f"<>|*?\r\n]{2,160})/gi,
        /([A-Za-z]:\\[^\x00-\x1f"<>|*?\r\n]{2,160})/g,
        /(\/(?:Users|home)\/[^\x00-\x1f"<>|*?\r\n]{2,160})/g,
      ];
      for (const re of pathRes) {
        let pm;
        while ((pm = re.exec(text)) !== null && count < 20) {
          if (pm[1].startsWith('/') && pm.index > 0 && /[A-Za-z0-9_:]/.test(text[pm.index - 1])) continue;
          hit(pm[1]);
        }
      }
      return count;
    }
    function scanReactAndStorageForWorkspaces() {
      try {
        for (let i = 0; i < localStorage.length && i < 40; i++) {
          const k = localStorage.key(i);
          if (!k || k === KNOWN_WORKSPACES_KEY || k === RECENT_FOLDERS_KEY) continue;
          const v = localStorage.getItem(k);
          if (v && v.length >= 6 && v.length <= 20000) parseWorkspacesFromPayload(v);
        }
      } catch {}
      try {
        const btns = deepQueryAll('button, [role="button"]');
        for (let i = 0; i < btns.length; i++) {
          const b = btns[i];
          if (b.closest && b.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-create-modal')) continue;
          const tx = String(b.textContent || '').replace(/[▾▼⌄∨]/g, '').trim();
          const al = String(b.getAttribute?.('aria-label') || '');
          if (!/project|workspace|folder|프로젝트|폴더|이 컴퓨터|로컬 체크아웃/i.test(tx + ' ' + al)) continue;
          let cur = b;
          for (let up = 0; up < 4 && cur; up++, cur = cur.parentElement) {
            for (const key of Object.keys(cur)) {
              if (!key.startsWith('__reactProps$') && !key.startsWith('__reactFiber$')) continue;
              try {
                const raw = JSON.stringify(cur[key], (rk, rv) => {
                  if (rk === 'children' || rk === '_owner' || rk === 'stateNode' || rk === 'return' || rk === 'sibling' || rk === 'child' || rk === 'alternate') return undefined;
                  if (typeof rv === 'function') return undefined;
                  return rv;
                });
                if (raw && raw.length <= 50000) parseWorkspacesFromPayload(raw);
              } catch {}
            }
          }
        }
      } catch {}
    }
    function trySelectNativeWorkspace(ws) {
      const target = normalizeWorkspacePath(ws);
      if (!target) return;
      const baseName = target.split(/[\\/]/).pop() || target;
      try {
        const trigger = deepQueryAll('button, [role="button"]').find(el => {
          if (el.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-create-modal')) return false;
          const tx = String(el.textContent || '').replace(/[▾▼⌄∨]/g, '').trim();
          const al = String(el.getAttribute?.('aria-label') || '');
          return /^(?:프로젝트 없음|No project)$/i.test(tx) || /project|workspace|프로젝트/i.test(al);
        });
        if (!trigger) return;
        trigger.click();
        setTimeout(() => {
          try {
            const opts = deepQueryAll('[role="menuitem"], [role="option"], [data-radix-collection-item], button');
            for (let i = 0; i < opts.length; i++) {
              const o = opts[i];
              if (o === trigger || o.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-create-modal')) continue;
              const ot = String(o.textContent || '').trim();
              if (ot && (ot.toLowerCase() === baseName.toLowerCase() || ot.toLowerCase().includes(baseName.toLowerCase()))) {
                o.click();
                return;
              }
            }
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          } catch {}
        }, 180);
      } catch {}
    }
    function loadRecentFolders() {
      try {
        const raw = localStorage.getItem(RECENT_FOLDERS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return dedupeWorkspaces(arr, 5);
      } catch { return []; }
    }
    function rememberRecentFolder(folder) {
      const f = normalizeWorkspacePath(folder);
      if (!f) return;
      const next = [f, ...loadRecentFolders().filter(x => x.toLowerCase() !== f.toLowerCase())].slice(0, 5);
      try { localStorage.setItem(RECENT_FOLDERS_KEY, JSON.stringify(next)); } catch {}
      rememberKnownWorkspace(f);
    }
    const rctProxySpy = { url: null, headers: null, mode: null, uuid: null };
    function rctB64ToUtf8(b64) {
      const bin = atob(String(b64).replace(/-/g, '+').replace(/_/g, '/'));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    function rctUtf8ToB64(str) {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }
    function rctReadVarint(u8, pos) {
      let val = 0, shift = 0;
      while (pos < u8.length) {
        const b = u8[pos++];
        val |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      return [val >>> 0, pos];
    }
    function rctWriteVarint(out, val) {
      let v = val >>> 0;
      while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
      out.push(v);
    }
    function rctWriteLenField(out, fnum, bytes) {
      rctWriteVarint(out, (fnum << 3) | 2);
      rctWriteVarint(out, bytes.length);
      for (let i = 0; i < bytes.length; i++) out.push(bytes[i]);
    }
    function rctExtractProtoField1(u8) {
      try {
        let offset = 0;
        if (u8.length > 5 && u8[0] === 0) {
          const fl = (u8[1] << 24) | (u8[2] << 16) | (u8[3] << 8) | u8[4];
          if (fl > 0 && fl <= u8.length - 5) offset = 5;
        }
        let pos = offset;
        while (pos < u8.length) {
          const [tag, p1] = rctReadVarint(u8, pos); pos = p1;
          const fnum = tag >>> 3, wtype = tag & 7;
          if (wtype === 2) {
            const [len, p2] = rctReadVarint(u8, pos); pos = p2;
            if (fnum === 1) return new TextDecoder().decode(u8.subarray(pos, pos + len));
            pos += len;
          } else if (wtype === 0) {
            const [, p2] = rctReadVarint(u8, pos); pos = p2;
          } else break;
        }
      } catch {}
      return null;
    }
    function rctEncodeProxyReq(uuid, rpcPath, payloadJson, grpcFramed) {
      const enc = new TextEncoder();
      const msg = [];
      rctWriteLenField(msg, 1, enc.encode(uuid));
      rctWriteLenField(msg, 2, enc.encode(rpcPath));
      rctWriteLenField(msg, 3, enc.encode(payloadJson));
      if (!grpcFramed) return new Uint8Array(msg);
      const out = new Uint8Array(5 + msg.length);
      out[0] = 0;
      out[1] = (msg.length >>> 24) & 0xff;
      out[2] = (msg.length >>> 16) & 0xff;
      out[3] = (msg.length >>> 8) & 0xff;
      out[4] = msg.length & 0xff;
      out.set(msg, 5);
      return out;
    }
    function rctInspectOutgoingProxy(urlStr, headersObj, body) {
      if (!urlStr || !/\/ProxyCommand\b|\/ForwardProxyCommand\b/.test(urlStr)) return;
      try {
        rctProxySpy.url = urlStr;
        if (headersObj && Object.keys(headersObj).length) rctProxySpy.headers = { ...headersObj };
        if (typeof body === 'string' && body.trim().startsWith('[')) {
          const arr = JSON.parse(body.trim());
          if (Array.isArray(arr) && typeof arr[0] === 'string' && arr[0].length >= 8) {
            rctProxySpy.mode = 'json';
            rctProxySpy.uuid = arr[0];
          }
        } else if (body instanceof Uint8Array || body instanceof ArrayBuffer) {
          const u8 = body instanceof Uint8Array ? body : new Uint8Array(body);
          const uuid = rctExtractProtoField1(u8);
          if (uuid && uuid.length >= 8) {
            const ct = Object.entries(headersObj || {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
            rctProxySpy.mode = /grpc-web/i.test(ct) ? 'grpc-web' : 'proto';
            rctProxySpy.uuid = uuid;
          }
        }
      } catch {}
    }
    let rctOrigFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    async function rctCallProxyRpc(rpcPath, payloadObj) {
      if (!rctProxySpy.url || !rctProxySpy.uuid || !rctOrigFetch) return null;
      const payloadJson = JSON.stringify(payloadObj || {});
      const body = rctProxySpy.mode === 'json'
        ? JSON.stringify([rctProxySpy.uuid, rpcPath, rctUtf8ToB64(payloadJson)])
        : rctEncodeProxyReq(rctProxySpy.uuid, rpcPath, payloadJson, rctProxySpy.mode === 'grpc-web');
      const res = await rctOrigFetch(rctProxySpy.url, { method: 'POST', credentials: 'include', headers: { ...(rctProxySpy.headers || {}) }, body });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('json')) {
        const arr = await res.json();
        const b64 = Array.isArray(arr) ? arr[0] : (arr && arr.payload);
        if (typeof b64 === 'string' && b64.length) {
          const raw = rctB64ToUtf8(b64);
          try { return { data: JSON.parse(raw), raw }; } catch { return { data: null, raw }; }
        }
        return null;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      const utf8Raw = new TextDecoder('utf-8', { fatal: false }).decode(buf);
      const str = rctExtractProtoField1(buf);
      if (str && str.trim().startsWith('{')) {
        try { return { data: JSON.parse(str), raw: str }; } catch {}
      }
      return { data: null, raw: str ? `${str}\n${utf8Raw}` : utf8Raw };
    }
    function rctExtractProjectFolderUris(data, rawText) {
      const out = [];
      const seen = new Set();
      const add = v => {
        const n = normalizeWorkspacePath(v);
        if (!n) return;
        const k = n.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        out.push(n);
      };
      try {
        const root = data && (data.project || data.response?.project || data.response || data);
        const resources = root?.projectResources?.resources;
        if (Array.isArray(resources)) {
          for (const r of resources) {
            add(r?.folderUri);
            add(r?.gitFolder?.folderUri);
            add(r?.workspaceUri);
          }
        }
        if (!out.length && root && !root.sidecar) {
          add(root.folderUri);
          add(root.rootPath);
          add(root.workspaceUri);
        }
      } catch {}
      if (!out.length && typeof rawText === 'string' && rawText.length >= 6) {
        parseWorkspacesFromPayload(rawText);
      }
      return out;
    }

    async function rctFetchRemoteWorkspaces() {
      if (!rctProxySpy.url || !rctProxySpy.uuid) return loadKnownWorkspaces();
      // 실제 Antigravity LS 계약: LanguageServerService/ListProjects → projectIds → ReadProject({ id })
      const [listProjRes, trajRes] = await Promise.all([
        rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/ListProjects', {}).catch(() => null),
        rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {}).catch(() => null),
      ]);
      const found = [];
      const seen = new Set();
      const addWs = ws => {
        const n = normalizeWorkspacePath(ws);
        if (!n) return;
        const k = n.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        found.push(n);
        rememberKnownWorkspace(n);
      };

      const projectIds = [];
      if (listProjRes) {
        const root = listProjRes.data && (listProjRes.data.response || listProjRes.data);
        if (Array.isArray(root?.projectIds)) {
          for (const id of root.projectIds) {
            const s = String(id || '').trim();
            if (s && s !== 'outside-of-project' && s !== 'default-cli-project') projectIds.push(s);
          }
        } else if (typeof listProjRes.raw === 'string') {
          const idRe = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/gi;
          let m;
          const idSeen = new Set();
          while ((m = idRe.exec(listProjRes.raw)) !== null && projectIds.length < 24) {
            const k = m[1].toLowerCase();
            if (!idSeen.has(k)) { idSeen.add(k); projectIds.push(m[1]); }
          }
        }
      }

      if (projectIds.length) {
        const readResults = await Promise.all(
          projectIds.slice(0, 24).map(id =>
            rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/ReadProject', { id }).catch(() => null)
          )
        );
        for (const rr of readResults) {
          if (!rr) continue;
          for (const ws of rctExtractProjectFolderUris(rr.data, rr.raw)) addWs(ws);
        }
      }

      if (trajRes) {
        if (trajRes.raw) parseWorkspacesFromPayload(trajRes.raw);
        const root = trajRes.data && (trajRes.data.response || trajRes.data);
        const summaries = root && (root.trajectorySummaries || root.summaries);
        if (summaries && typeof summaries === 'object') {
          for (const s of Object.values(summaries)) {
            if (Array.isArray(s?.trajectoryMetadata?.workspaceUris)) s.trajectoryMetadata.workspaceUris.forEach(addWs);
            if (Array.isArray(s?.workspaces)) s.workspaces.forEach(w => addWs(w?.workspaceFolderAbsoluteUri || w?.uri || w?.path));
          }
        }
      }

      if (!found.length) {
        const wsInfoRes = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetWorkspaceInfos', {}).catch(() => null);
        if (wsInfoRes && wsInfoRes.raw) parseWorkspacesFromPayload(wsInfoRes.raw);
      }

      return loadKnownWorkspaces();
    }

    const RCT_UUID_EXACT_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
    const RCT_UUID_G = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/gi;
    const rctCachedThreadsByParent = new Map();

    function rctExtractThreadsFromRpcResults(parentConvId, listConvRes, trajRes) {
      const pLow = String(parentConvId || '').trim().toLowerCase();
      if (!RCT_UUID_EXACT_RE.test(pLow)) return [];
      const byId = new Map();
      const upsert = (id, title, runState, updateTime) => {
        const cid = String(id || '').trim();
        if (!RCT_UUID_EXACT_RE.test(cid) || cid.toLowerCase() === pLow) return;
        const key = cid.toLowerCase();
        const prev = byId.get(key);
        const cleanTitle = String(title || '').trim();
        const isRun = /RUNNING/i.test(String(runState || ''));
        const nextRun = isRun ? 'RUN_STATE_RUNNING' : (prev?.runState || 'RUN_STATE_IDLE');
        byId.set(key, {
          id: prev?.id || cid,
          title: cleanTitle || prev?.title || '',
          runState: nextRun,
          updateTime: String(updateTime || prev?.updateTime || ''),
        });
      };

      const extractFromRawByParent = raw => {
        if (typeof raw !== 'string' || raw.length < 36) return;
        const escapedP = pLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const parentFieldRe = new RegExp(`"parent(?:Conversation|Cascade)Id"\\s*:\\s*"${escapedP}"`, 'gi');
        let pm;
        let hits = 0;
        while ((pm = parentFieldRe.exec(raw)) !== null && hits < 50) {
          hits++;
          const lb = raw.lastIndexOf('{', pm.index);
          const rb = raw.indexOf('}', pm.index + pm[0].length);
          const start = (lb >= 0 && pm.index - lb <= 500) ? lb : Math.max(0, pm.index - 450);
          const end = (rb >= 0 && rb - pm.index <= 500) ? rb + 1 : Math.min(raw.length, pm.index + 450);
          const win = raw.slice(start, end);
          const idM = /"(?:id|conversationId|cascadeId)"\s*:\s*"([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})"/i.exec(win);
          if (!idM || idM[1].toLowerCase() === pLow) continue;
          const tM = /"(?:title|summary|role|Role)"\s*:\s*"([^"\\]{1,120})"/i.exec(win);
          const run = /RUN_STATE_RUNNING|CASCADE_RUN_STATUS_RUNNING/i.test(win) ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE';
          upsert(idM[1], tM ? tM[1] : '', run, '');
        }
      };

      if (listConvRes) {
        const root = listConvRes.data && (listConvRes.data.response || listConvRes.data);
        const convs = root && (root.conversations || root.items);
        if (Array.isArray(convs)) {
          for (const c of convs) {
            if (!c || !c.id) continue;
            // 서버가 parentConversationId 파라미터를 무시하고 전체 대화를 돌려주는 경우를 차단하기 위해 부모 ID를 엄격 검증
            const cParent = String(
              c.parentConversationId ||
              c.parentCascadeId ||
              c.metadata?.parentConversationId ||
              c.metadata?.parentCascadeId ||
              c.state?.parentConversationId ||
              c.annotations?.parentConversationId ||
              ''
            ).trim().toLowerCase();
            if (cParent !== pLow) continue;
            upsert(
              c.id,
              c.annotations?.title || c.state?.summary || c.title || c.summary || '',
              c.state?.runState || c.runState || '',
              c.state?.updateTime || c.metadata?.createTime || c.updateTime || ''
            );
          }
        } else if (typeof listConvRes.raw === 'string' && listConvRes.raw.length >= 36) {
          extractFromRawByParent(listConvRes.raw);
        }
      }

      if (trajRes) {
        const root = trajRes.data && (trajRes.data.response || trajRes.data);
        const summaries = root && (root.trajectorySummaries || root.summaries);
        if (summaries && typeof summaries === 'object') {
          for (const [kId, s] of Object.entries(summaries)) {
            if (!s || typeof s !== 'object') continue;
            const pCand = String(
              s.parentCascadeId ||
              s.parentConversationId ||
              s.trajectoryMetadata?.parentCascadeId ||
              s.trajectoryMetadata?.parentConversationId ||
              s.metadata?.parentCascadeId ||
              s.metadata?.parentConversationId ||
              ''
            ).trim().toLowerCase();
            if (pCand !== pLow) continue;
            const cid = String(s.cascadeId || s.conversationId || s.id || kId || '').trim();
            const isWait = Boolean(s.needsAttention || s.needs_attention || s.waitingForInput || s.waiting_for_input || s.needsConfirmation || /WAITING|PENDING_APPROVAL/i.test(String(s.status || s.runState || '')));
            const rs = isWait
              ? 'RUN_STATE_WAITING'
              : ((s.status === 'CASCADE_RUN_STATUS_RUNNING' || s.runState === 'RUN_STATE_RUNNING')
                ? 'RUN_STATE_RUNNING'
                : 'RUN_STATE_IDLE');
            upsert(
              cid,
              s.trajectoryMetadata?.subagentSpec?.role || s.summary || s.title || s.annotations?.title || s.trajectoryMetadata?.title || '',
              rs,
              s.lastModifiedTime || s.updateTime || s.createdTime || ''
            );
          }
        } else if (typeof trajRes.raw === 'string' && trajRes.raw.length >= 36) {
          extractFromRawByParent(trajRes.raw);
        }
      }

      const list = Array.from(byId.values());
      list.sort((a, b) => {
        const ar = a.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
        const br = b.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
        if (ar !== br) return br - ar;
        return String(b.updateTime || '').localeCompare(String(a.updateTime || ''));
      });
      return list;
    }

    async function rctFetchRemoteThreads(projectConvId, force) {
      const pid = String(projectConvId || '').trim();
      if (!RCT_UUID_EXACT_RE.test(pid)) return { ok: false, threads: [] };
      const key = pid.toLowerCase();
      const cached = rctCachedThreadsByParent.get(key);
      if (!force && cached && Date.now() - cached.at < 3500) {
        return { ok: true, threads: cached.threads.slice() };
      }
      if (!rctProxySpy.url || !rctProxySpy.uuid) {
        return { ok: false, threads: cached ? cached.threads.slice() : [] };
      }
      const [listConvRes, trajRes] = await Promise.all([
        rctCallProxyRpc('/product.v1.ConversationService/ListConversations', {
          parentConversationId: pid,
          pageSize: 50,
          includeArchived: false,
        }).catch(() => null),
        rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {}).catch(() => null),
      ]);
      // 두 원격 RPC가 모두 실패하면 권위 없는 응답이므로 ok: false로 돌려 기존 캐시를 보존
      if (!listConvRes && !trajRes) {
        return { ok: false, threads: cached ? cached.threads.slice() : [] };
      }
      const threads = rctExtractThreadsFromRpcResults(pid, listConvRes, trajRes);
      rctCachedThreadsByParent.set(key, { at: Date.now(), threads });
      return { ok: true, threads: threads.slice() };
    }

    function rctIsInternalSystemNotification(text) {
      const t = String(text || '').trim();
      if (!t) return true;
      if (/^The following is a\s*<SYSTEM_MESSAGE>/i.test(t)) return true;
      if (/<SYSTEM_MESSAGE>/i.test(t)) return true;
      if (/^\[Message\]\s*timestamp=/i.test(t)) return true;
      if (/Task id\s+"[^"]+"\s+finished with result:/i.test(t)) return true;
      if (/Command exited with code\s+-?\d+/i.test(t)) return true;
      if (/^\[SYSTEM_NOTIFICATION\]/i.test(t)) return true;
      if (/sender=[^\s]+\/task-\d+/i.test(t)) return true;
      return false;
    }

    function rctParseTrajectoryStepsToItems(steps) {
      const items = [];
      if (!Array.isArray(steps)) return items;
      for (const s of steps) {
        if (!s || typeof s !== 'object') continue;
        const type = String(s.type || '');
        const status = String(s.status || '');
        const time = String(s.metadata?.completedAt || s.metadata?.createdAt || s.metadata?.startedAt || '');
        if (type === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' && s.systemMessage?.message) {
          const rawMsg = String(s.systemMessage.message || '').trim();
          if (/sender=[^\s]+\/task-\d+/i.test(rawMsg)) continue;
          let msg = rawMsg;
          const cm = /content=([\s\S]+)$/.exec(msg);
          if (cm) msg = cm[1].trim();
          if (!msg || rctIsInternalSystemNotification(msg)) continue;
          items.push({ kind: 'instruction', label: '상위 지시', text: msg.slice(0, 1200), status, time });
        } else if (type === 'CORTEX_STEP_TYPE_USER_INPUT' && s.userInput) {
          const txt = String(s.userInput.userResponse || s.userInput.text || s.userInput.items?.map(x => x?.text || '').join('\n') || '').trim();
          if (!txt || rctIsInternalSystemNotification(txt)) continue;
          items.push({ kind: 'instruction', label: '지시', text: txt.slice(0, 1200), status, time });
        } else if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && s.plannerResponse) {
          const resp = String(s.plannerResponse.modifiedResponse || s.plannerResponse.response || '').trim();
          if (resp) {
            items.push({ kind: 'assistant', label: '스레드 응답', text: resp.slice(0, 2000), status, time });
          } else if (Array.isArray(s.plannerResponse.toolCalls) && s.plannerResponse.toolCalls.length) {
            const names = s.plannerResponse.toolCalls.map(tc => tc?.name).filter(Boolean).join(', ');
            if (names) items.push({ kind: 'tool', label: '도구 호출', text: names, status, time });
          }
        } else if (type === 'CORTEX_STEP_TYPE_RUN_COMMAND' && s.runCommand) {
          const summary = String(s.runCommand.toolSummary || '').trim();
          const cmd = String(s.runCommand.commandLine || '').trim().replace(/\s+/g, ' ');
          const txt = summary ? `${summary}${cmd ? `\n$ ${cmd.slice(0, 160)}` : ''}` : `$ ${cmd.slice(0, 200)}`;
          if (txt.trim()) items.push({ kind: 'tool', label: '명령 실행', text: txt, status, time });
        } else if (type === 'CORTEX_STEP_TYPE_GENERIC' && s.generic) {
          const g = s.generic;
          const tName = String(g.toolName || g.name || '').trim();
          const tSum = String(g.args?.toolSummary || g.args?.Message || g.args?.Path || '').trim();
          const txt = tSum ? (tName ? `${tName}: ${tSum.slice(0, 300)}` : tSum.slice(0, 300)) : tName;
          if (txt) items.push({ kind: 'tool', label: '작업', text: txt, status, time });
        } else if (/VIEW_FILE|EDIT_FILE|WRITE_TO_FILE|GREP_SEARCH|FIND_BY_NAME/i.test(type)) {
          const body = s.viewFile || s.editFile || s.writeToFile || s.grepSearch || s.findByName || {};
          const p = String(body.absolutePath || body.path || body.targetFile || body.query || '').trim();
          const shortType = type.replace(/^CORTEX_STEP_TYPE_/, '');
          if (p) items.push({ kind: 'tool', label: shortType, text: p, status, time });
        }
      }
      return items.slice(-40);
    }

    function rctExtractTaskChecklistFromSteps(steps) {
      if (!Array.isArray(steps) || !steps.length) return [];
      const normStatus = raw => {
        const s = String(raw || '').toLowerCase().trim();
        if (s === 'done' || s === 'completed' || s === 'complete' || s === 'x') return 'done';
        if (s === 'in_progress' || s === 'in-progress' || s === 'running' || s === 'active' || s === '/') return 'in_progress';
        return 'pending';
      };
      const normList = arr => {
        if (!Array.isArray(arr)) return [];
        const out = [];
        for (const it of arr) {
          if (!it || typeof it !== 'object') continue;
          const label = String(it.step || it.label || it.title || it.text || it.description || '').trim();
          if (!label) continue;
          out.push({ label: label.slice(0, 140), status: normStatus(it.status) });
        }
        return out;
      };
      let latest = [];
      for (const s of steps) {
        if (!s || typeof s !== 'object') continue;
        if (Array.isArray(s.plannerResponse?.toolCalls)) {
          for (const tc of s.plannerResponse.toolCalls) {
            const name = String(tc?.name || '').toLowerCase();
            if (name !== 'update_steps') continue;
            let args = tc.args || tc.arguments || null;
            if (!args && typeof tc.argumentsJson === 'string') {
              try { args = JSON.parse(tc.argumentsJson); } catch {}
            }
            const parsed = normList(args?.steps || args?.items);
            if (parsed.length) latest = parsed;
          }
        }
        if (s.generic) {
          const gName = String(s.generic.toolName || s.generic.name || '').toLowerCase();
          if (gName === 'update_steps') {
            const parsed = normList(s.generic.args?.steps || s.generic.args?.items);
            if (parsed.length) latest = parsed;
          }
        }
      }
      if (latest.length) return latest.slice(0, 20);
      for (let i = steps.length - 1; i >= 0; i--) {
        const resp = String(steps[i]?.plannerResponse?.modifiedResponse || steps[i]?.plannerResponse?.response || '');
        if (!resp) continue;
        const lines = resp.split(/\r?\n/);
        const md = [];
        for (const line of lines) {
          const m = /^\s*[-*]\s+\[([ xX\/])\]\s+(.+)$/.exec(line);
          if (m) md.push({ label: m[2].trim().slice(0, 140), status: normStatus(m[1]) });
        }
        if (md.length >= 2) return md.slice(0, 20);
      }
      return [];
    }

    function rctExtractActiveActionFromSteps(steps, runState) {
      if (runState !== 'RUN_STATE_RUNNING' || !Array.isArray(steps) || !steps.length) return '';
      const isStepRunning = st => /RUNNING|PENDING|GENERATING|IN_PROGRESS/i.test(String(st || ''));
      const summarizeStep = s => {
        if (!s || typeof s !== 'object') return '';
        const type = String(s.type || '');
        if (type === 'CORTEX_STEP_TYPE_RUN_COMMAND' && s.runCommand) {
          const sum = String(s.runCommand.toolSummary || '').trim();
          const cmd = String(s.runCommand.commandLine || '').trim().replace(/\s+/g, ' ');
          return (sum || cmd).slice(0, 64);
        }
        if (type === 'CORTEX_STEP_TYPE_GENERIC' && s.generic) {
          const g = s.generic;
          const sum = String(g.args?.toolSummary || g.args?.Path || '').trim();
          const name = String(g.toolName || g.name || '').trim();
          return (sum || name).slice(0, 64);
        }
        if (/VIEW_FILE|EDIT_FILE|WRITE_TO_FILE|GREP_SEARCH|FIND_BY_NAME/i.test(type)) {
          const body = s.viewFile || s.editFile || s.writeToFile || s.grepSearch || s.findByName || {};
          const p = String(body.absolutePath || body.path || body.targetFile || body.query || '').trim();
          const base = p ? p.split(/[\\/]/).pop() : '';
          if (/EDIT_FILE/i.test(type)) return base ? `${base} 수정` : '파일 수정';
          if (/WRITE_TO_FILE/i.test(type)) return base ? `${base} 작성` : '파일 작성';
          if (/VIEW_FILE/i.test(type)) return base ? `${base} 읽는 중` : '파일 읽기';
          if (/GREP_SEARCH|FIND_BY_NAME/i.test(type)) return base ? `${base} 검색` : '코드 검색';
        }
        if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && Array.isArray(s.plannerResponse?.toolCalls) && s.plannerResponse.toolCalls.length) {
          const lastTc = s.plannerResponse.toolCalls[s.plannerResponse.toolCalls.length - 1];
          return String(lastTc?.name || '').slice(0, 64);
        }
        return '';
      };
      for (let i = steps.length - 1; i >= Math.max(0, steps.length - 4); i--) {
        if (isStepRunning(steps[i]?.status)) {
          const txt = summarizeStep(steps[i]);
          if (txt) return txt;
        }
      }
      const lastTxt = summarizeStep(steps[steps.length - 1]);
      return lastTxt || '';
    }

    // 스레드의 최신 작업 지시에서 동적 스레드 표시 제목(최대 28자)을 추출 (내부 시스템 알림 제외)
    function extractDynamicThreadTitle(rawText) {
      let s = String(rawText || '').trim();
      if (!s) return '';
      const contentIdx = s.indexOf('content=');
      if (contentIdx >= 0 && /\[Message\]\s*timestamp=/i.test(s.slice(0, contentIdx))) {
        s = s.slice(contentIdx + 'content='.length).replace(/<\/SYSTEM_MESSAGE>\s*$/i, '').trim();
      }
      if (!s) return '';
      if (/^Task id\s+"[^"]+"\s+finished with result:/i.test(s)) return '';
      if (/^Command exited with code\s+-?\d+/i.test(s)) return '';
      if (/^\[SYSTEM_NOTIFICATION\]/i.test(s)) return '';
      if (/^(?:1분\s*(?:감독\s*)?점검|1-minute\s+check)/i.test(s)) return '';
      if (/sender=[^\s]+\/task-\d+/i.test(s)) return '';

      const clip = t => {
        const clean = String(t || '')
          .replace(/https?:\/\/\S+/gi, '')
          .replace(/file:\/\/\/\S+/gi, '')
          .replace(/[A-Za-z]:\\[^\s"'<>|)\]]+/g, '')
          .replace(/[*_`~#]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!clean) return '';
        return clean.length <= 28 ? clean : (clean.slice(0, 27).trimEnd() + '…');
      };

      const lines = s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const topLines = lines.slice(0, 4);

      for (const ln of topLines) {
        const m = /^\[(?:작업|Task)\s*:\s*([^\]]{1,120})\]/i.exec(ln);
        if (m && m[1]) {
          const out = clip(m[1]);
          if (out) return out;
        }
      }

      for (const ln of topLines) {
        const m = /^\[[^\]]{1,48}?\s+[—–-]\s+([^\]]{1,160})\]/.exec(ln);
        if (m && m[1]) {
          const stripped = m[1]
            .replace(/\([^)]*\)/g, '')
            .replace(/`[^`]*`/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const out = clip(stripped || m[1]);
          if (out) return out;
        }
      }

      for (const ln of lines) {
        if (/^[-=*_]{3,}$/.test(ln)) continue;
        if (/^<\/?SYSTEM_MESSAGE>$/i.test(ln)) continue;
        if (/^\[(?:구현 지시|추가 구현 지시|최종 배포 지시|\/CAP:)/i.test(ln) && !/[—–-]/.test(ln)) continue;
        const cleanedLine = ln.replace(/^[\s>#*\-•]+/, '').trim();
        const out = clip(cleanedLine);
        if (out && out.length >= 2) return out;
      }
      return '';
    }

    async function rctFetchRemoteThreadDetail(threadId) {
      const tid = String(threadId || '').trim();
      if (!RCT_UUID_EXACT_RE.test(tid)) return { ok: false, threadId: tid, items: [], error: 'INVALID_THREAD_ID' };
      if (!rctProxySpy.url || !rctProxySpy.uuid) return { ok: false, threadId: tid, items: [], error: '원격 프록시 세션 대기 중' };
      let stepCount = 0;
      let runState = 'RUN_STATE_IDLE';
      let title = '';
      try {
        const trajRes = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {});
        const root = trajRes?.data && (trajRes.data.response || trajRes.data);
        const summaries = root && (root.trajectorySummaries || root.summaries);
        const t = summaries && (summaries[tid] || Object.entries(summaries).find(([k]) => k.toLowerCase() === tid.toLowerCase())?.[1]);
        if (t) {
          stepCount = Number(t.stepCount || 0);
          runState = (t.status === 'CASCADE_RUN_STATUS_RUNNING' || t.runState === 'RUN_STATE_RUNNING') ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE';
          title = String(t.trajectoryMetadata?.subagentSpec?.role || t.summary || t.title || '').trim();
        }
      } catch {}
      const stepOffset = Math.max(0, stepCount - 35);
      const stepsRes = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps', {
        cascadeId: tid,
        stepOffset,
      }).catch(() => null);
      if (!stepsRes) return { ok: false, threadId: tid, runState, title, stepCount, items: [], error: '스레드 내용 조회 실패' };
      const sRoot = stepsRes.data && (stepsRes.data.response || stepsRes.data);
      const rawSteps = sRoot?.steps || [];
      const items = rctParseTrajectoryStepsToItems(rawSteps);
      const taskSteps = rctExtractTaskChecklistFromSteps(rawSteps);
      const activeAction = rctExtractActiveActionFromSteps(rawSteps, runState);
      // 가장 최근 작업 지시(instruction)에서 동적 스레드 이름을 추출해 기존 role보다 우선 반영
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i] && items[i].kind === 'instruction' && items[i].text) {
          const dynTitle = extractDynamicThreadTitle(items[i].text);
          if (dynTitle) {
            title = dynTitle;
            break;
          }
        }
      }
      return { ok: true, threadId: tid, runState, title, stepCount, items, taskSteps, activeAction };
    }

    const rctRemoteImgCache = new Map();
    const RCT_IMG_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)(?:[?#].*)?$/i;
    function rctNormalizeImagePath(rawPath) {
      let p = String(rawPath || '').trim();
      if (!p) return '';
      if (/^file:\/\//i.test(p)) p = p.replace(/^file:\/\//i, '');
      p = p.replace(/[?#].*$/, '');
      for (let i = 0; i < 3; i++) {
        if (!/%[0-9A-Fa-f]{2}/.test(p)) break;
        try {
          const dec = decodeURIComponent(p);
          if (dec === p) break;
          p = dec;
        } catch { break; }
      }
      if (/^\/+[A-Za-z]:/.test(p)) p = p.replace(/^\/+/, '');
      return p;
    }
    async function rctReadRemoteImage(rawPath) {
      const filePath = rctNormalizeImagePath(rawPath);
      const extM = RCT_IMG_EXT_RE.exec(filePath);
      if (!filePath || !extM) return { ok: false, error: '지원하지 않는 이미지 경로' };
      if (rctRemoteImgCache.has(filePath)) return rctRemoteImgCache.get(filePath);
      if (!rctProxySpy.url || !rctProxySpy.uuid) return { ok: false, error: '원격 프록시 세션 대기 중' };
      const res = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/ReadFile', {
        path: filePath,
        userInitiated: true,
        maxContentBytes: 8388608,
      }).catch(() => null);
      const root = res && (res.response || res);
      const b64 = String(root?.content || '').trim();
      if (!b64) return { ok: false, error: '이미지 로드 실패' };
      const ext = extM[1].toLowerCase();
      const mimeType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : (ext === 'webp' ? 'image/webp' : (ext === 'gif' ? 'image/gif' : (ext === 'bmp' ? 'image/bmp' : 'image/png')));
      const fileName = filePath.split(/[\\/]/).pop() || `image.${ext}`;
      const out = { ok: true, dataUrl: `data:${mimeType};base64,${b64}`, mimeType, fileName };
      if (rctRemoteImgCache.size >= 30) {
        const firstKey = rctRemoteImgCache.keys().next().value;
        if (firstKey) rctRemoteImgCache.delete(firstKey);
      }
      rctRemoteImgCache.set(filePath, out);
      return out;
    }

    async function rctSendRemoteThreadMessage(threadId, text, media) {
      const tid = String(threadId || '').trim();
      const msg = String(text || '').trim();
      const cleanMedia = Array.isArray(media)
        ? media
            .filter(m => m && typeof m === 'object' && String(m.inlineData || '').trim())
            .map(m => {
              const item = {
                mimeType: String(m.mimeType || 'image/png').trim() || 'image/png',
                inlineData: String(m.inlineData).trim(),
              };
              if (m.description) item.description = String(m.description).slice(0, 200);
              return item;
            })
        : [];
      if (!RCT_UUID_EXACT_RE.test(tid)) return { ok: false, error: '올바른 스레드 ID가 아닙니다.' };
      if (!msg && cleanMedia.length === 0) return { ok: false, error: '메시지 또는 이미지를 입력해 주세요.' };
      if (!rctProxySpy.url || !rctProxySpy.uuid) return { ok: false, error: '원격 프록시 세션 대기 중' };
      const body = {
        cascadeId: tid,
        items: msg ? [{ text: msg }] : [],
      };
      if (cleanMedia.length > 0) body.media = cleanMedia;
      const res = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/SendUserCascadeMessage', body).catch(() => null);
      if (!res) return { ok: false, error: '메시지 전송 실패' };
      return { ok: true, threadId: tid };
    }

    if (window === window.top) {
      window.addEventListener('message', async ev => {
        if (!ev || !ev.data) return;
        if (ev.data.type === 'AG_PROXY_SPY_SYNC' && ev.source === window) {
          const prevUuid = rctProxySpy.uuid;
          if (ev.data.url) rctProxySpy.url = String(ev.data.url);
          if (ev.data.headers && typeof ev.data.headers === 'object' && Object.keys(ev.data.headers).length) {
            rctProxySpy.headers = { ...ev.data.headers };
          }
          if (ev.data.mode) rctProxySpy.mode = String(ev.data.mode);
          if (ev.data.uuid) rctProxySpy.uuid = String(ev.data.uuid);
          if (rctProxySpy.url && rctProxySpy.uuid && prevUuid !== rctProxySpy.uuid) {
            try {
              const frames = document.querySelectorAll('iframe');
              for (let i = 0; i < frames.length; i++) {
                try { frames[i].contentWindow.postMessage({ type: 'AG_PROXY_READY' }, '*'); } catch {}
              }
            } catch {}
          }
          return;
        }
        if (!ev.source) return;
        if (ev.data.type === 'AG_PROJECTS_REQUEST') {
          try {
            const workspaces = await rctFetchRemoteWorkspaces();
            ev.source.postMessage({ type: 'AG_PROJECTS_RESPONSE', reqId: ev.data.reqId, ok: true, workspaces }, '*');
          } catch {
            ev.source.postMessage({ type: 'AG_PROJECTS_RESPONSE', reqId: ev.data.reqId, ok: false, workspaces: [] }, '*');
          }
        } else if (ev.data.type === 'AG_THREADS_REQUEST') {
          try {
            const res = await rctFetchRemoteThreads(ev.data.projectConvId, !!ev.data.force);
            ev.source.postMessage({
              type: 'AG_THREADS_RESPONSE',
              reqId: ev.data.reqId,
              ok: Boolean(res?.ok),
              threads: Array.isArray(res?.threads) ? res.threads : [],
            }, '*');
          } catch {
            ev.source.postMessage({ type: 'AG_THREADS_RESPONSE', reqId: ev.data.reqId, ok: false, threads: [] }, '*');
          }
        } else if (ev.data.type === 'AG_THREAD_DETAIL_REQUEST') {
          try {
            const res = await rctFetchRemoteThreadDetail(ev.data.threadId);
            ev.source.postMessage({ type: 'AG_THREAD_DETAIL_RESPONSE', reqId: ev.data.reqId, ...res }, '*');
          } catch {
            ev.source.postMessage({ type: 'AG_THREAD_DETAIL_RESPONSE', reqId: ev.data.reqId, ok: false, threadId: ev.data.threadId || '', items: [] }, '*');
          }
        } else if (ev.data.type === 'AG_THREAD_SEND_REQUEST') {
          try {
            const res = await rctSendRemoteThreadMessage(ev.data.threadId, ev.data.text, ev.data.media);
            ev.source.postMessage({ type: 'AG_THREAD_SEND_RESPONSE', reqId: ev.data.reqId, ...res }, '*');
          } catch {
            ev.source.postMessage({ type: 'AG_THREAD_SEND_RESPONSE', reqId: ev.data.reqId, ok: false, error: '메시지 전송 실패' }, '*');
          }
        } else if (ev.data.type === 'AG_READ_IMAGE_REQUEST') {
          try {
            const res = await rctReadRemoteImage(ev.data.path);
            ev.source.postMessage({ type: 'AG_READ_IMAGE_RESPONSE', reqId: ev.data.reqId, ...res }, '*');
          } catch {
            ev.source.postMessage({ type: 'AG_READ_IMAGE_RESPONSE', reqId: ev.data.reqId, ok: false, error: '이미지 로드 실패' }, '*');
          }
        }
      });
    }
    function requestRemoteThreadDetailViaBridge(threadId, force) {
      return new Promise(resolve => {
        try {
          const tid = String(threadId || '').trim();
          if (!RCT_UUID_EXACT_RE.test(tid)) { resolve({ ok: false, items: [] }); return; }
          if (window === window.top) {
            rctFetchRemoteThreadDetail(tid).then(resolve).catch(() => resolve({ ok: false, items: [] }));
            return;
          }
          const reqId = 'rtdet_' + Math.random().toString(36).slice(2);
          let done = false;
          const finish = res => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve(res || { ok: false, items: [] });
          };
          const onMsg = ev => {
            if (ev && ev.data && ev.data.type === 'AG_THREAD_DETAIL_RESPONSE' && ev.data.reqId === reqId) {
              finish(ev.data);
            }
          };
          const timer = setTimeout(() => finish({ ok: false, items: [], error: '시간 초과' }), 10000);
          window.addEventListener('message', onMsg);
          window.top.postMessage({ type: 'AG_THREAD_DETAIL_REQUEST', reqId, threadId: tid, force: Boolean(force) }, '*');
        } catch {
          resolve({ ok: false, items: [] });
        }
      });
    }

    function requestRemoteThreadSendViaBridge(threadId, text, media) {
      return new Promise(resolve => {
        try {
          const tid = String(threadId || '').trim();
          const msg = String(text || '').trim();
          const mediaList = Array.isArray(media) ? media : [];
          if (!RCT_UUID_EXACT_RE.test(tid) || (!msg && mediaList.length === 0)) { resolve({ ok: false, error: '전송할 내용이 없습니다.' }); return; }
          if (window === window.top) {
            rctSendRemoteThreadMessage(tid, msg, mediaList).then(resolve).catch(() => resolve({ ok: false, error: '전송 실패' }));
            return;
          }
          const reqId = 'rtsend_' + Math.random().toString(36).slice(2);
          let done = false;
          const finish = res => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve(res || { ok: false, error: '전송 실패' });
          };
          const onMsg = ev => {
            if (ev && ev.data && ev.data.type === 'AG_THREAD_SEND_RESPONSE' && ev.data.reqId === reqId) {
              finish(ev.data);
            }
          };
          const timer = setTimeout(() => finish({ ok: false, error: '전송 시간 초과' }), 15000);
          window.addEventListener('message', onMsg);
          window.top.postMessage({ type: 'AG_THREAD_SEND_REQUEST', reqId, threadId: tid, text: msg, media: mediaList }, '*');
        } catch {
          resolve({ ok: false, error: '전송 실패' });
        }
      });
    }

    const rctThreadDrafts = new Map();
    const rctThreadAttachments = new Map();
    const RCT_LOCAL_IMG_RE = /(?:file:\/\/\/)?(?:[A-Za-z]:[\\/][^\s"'<>|)\]]+\.(?:png|jpe?g|webp|gif|bmp)|\/(?:Users|home|tmp|var)\/[^\s"'<>|)\]]+\.(?:png|jpe?g|webp|gif|bmp))/gi;

    function copyTextToClipboard(text) {
      const s = String(text || '');
      if (!s) return Promise.resolve(false);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(s).then(() => true).catch(() => {
          try {
            const ta = document.createElement('textarea');
            ta.value = s;
            ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return Boolean(ok);
          } catch { return false; }
        });
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = s;
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return Promise.resolve(Boolean(ok));
      } catch { return Promise.resolve(false); }
    }

    function requestRemoteImageViaBridge(rawPath) {
      return new Promise(resolve => {
        const key = String(rawPath || '').trim();
        if (!key) { resolve({ ok: false }); return; }
        if (window === window.top) {
          rctReadRemoteImage(key).then(resolve).catch(() => resolve({ ok: false }));
          return;
        }
        try {
          const reqId = 'rimg_' + Math.random().toString(36).slice(2);
          let done = false;
          const finish = res => {
            if (done) return;
            done = true;
            clearTimeout(tm);
            window.removeEventListener('message', onMsg);
            resolve(res || { ok: false });
          };
          const onMsg = ev => {
            if (ev && ev.data && ev.data.type === 'AG_READ_IMAGE_RESPONSE' && ev.data.reqId === reqId) finish(ev.data);
          };
          const tm = setTimeout(() => finish({ ok: false }), 12000);
          window.addEventListener('message', onMsg);
          window.top.postMessage({ type: 'AG_READ_IMAGE_REQUEST', reqId, path: key }, '*');
        } catch {
          resolve({ ok: false });
        }
      });
    }

    function openRemoteImageModal(dataUrl, fileName) {
      const prev = document.getElementById('ag-rct-img-modal');
      if (prev) {
        if (typeof prev.__agClose === 'function') prev.__agClose();
        else prev.remove();
      }
      const bg = document.createElement('div');
      bg.id = 'ag-rct-img-modal';
      bg.setAttribute('data-ag-ko-skip', '1');
      bg.style.cssText = 'position:fixed;inset:0;z-index:2147483090;background:rgba(2,6,23,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:14px 18px;gap:10px;user-select:none;';

      const mkBtn = (text, opts = {}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        const bgCol = opts.bg || 'rgba(30,41,59,0.88)';
        const brCol = opts.border || 'rgba(148,163,184,0.35)';
        const fgCol = opts.color || '#e2e8f0';
        b.style.cssText = `padding:${opts.pad || '5px 10px'};border-radius:7px;border:1px solid ${brCol};background:${bgCol};color:${fgCol};font-size:12px;font-weight:${opts.bold ? '600' : '500'};cursor:pointer;white-space:nowrap;`;
        return b;
      };

      const hdr = document.createElement('div');
      hdr.style.cssText = 'width:min(94vw,1080px);display:flex;align-items:center;justify-content:space-between;gap:8px;color:#f1f5f9;font-size:13px;font-weight:600;flex-wrap:wrap;';
      const title = document.createElement('span');
      title.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:120px;flex:1;';
      title.textContent = fileName || '시안 이미지';

      const acts = document.createElement('div');
      acts.style.cssText = 'display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0;';

      const zoomOutBtn = mkBtn('-', { pad: '5px 9px', bold: true });
      zoomOutBtn.title = '축소';
      const zoomResetBtn = mkBtn('100%', { pad: '5px 9px' });
      zoomResetBtn.title = '원래 크기(100%)';
      const zoomInBtn = mkBtn('+', { pad: '5px 9px', bold: true });
      zoomInBtn.title = '확대';

      const markupToggleBtn = mkBtn('마크업', { border: 'rgba(129,140,248,0.45)', bg: 'rgba(79,70,229,0.2)', color: '#c7d2fe', bold: true });
      const copyImgBtn = mkBtn('클립보드 복사', { border: 'rgba(52,211,153,0.45)', bg: 'rgba(16,185,129,0.18)', color: '#a7f3d0', bold: true });
      const savePngBtn = mkBtn('PNG 저장', { border: 'rgba(96,165,250,0.45)', bg: 'rgba(59,130,246,0.18)', color: '#bfdbfe' });
      const closeBtn = mkBtn('닫기', { bg: 'rgba(30,41,59,0.95)', color: '#f8fafc', pad: '5px 12px' });

      const markupBar = document.createElement('div');
      markupBar.style.cssText = 'display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;border-radius:10px;background:rgba(15,23,42,0.92);border:1px solid rgba(148,163,184,0.24);';

      const COLORS = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#ffffff'];
      const WIDTHS = [
        { label: '얇게', ratio: 0.0035 },
        { label: '중간', ratio: 0.007 },
        { label: '굵게', ratio: 0.013 },
      ];
      let activeColor = COLORS[0];
      let activeWidthRatio = WIDTHS[1].ratio;
      const colorBtns = [];
      const widthBtns = [];

      const syncToolActive = () => {
        for (const item of colorBtns) {
          item.el.style.outline = item.hex === activeColor ? '2px solid #e2e8f0' : 'none';
          item.el.style.outlineOffset = '2px';
        }
        for (const item of widthBtns) {
          const on = item.ratio === activeWidthRatio;
          item.el.style.background = on ? 'rgba(99,102,241,0.38)' : 'rgba(30,41,59,0.85)';
          item.el.style.borderColor = on ? 'rgba(165,180,252,0.75)' : 'rgba(148,163,184,0.3)';
          item.el.style.color = on ? '#ffffff' : '#cbd5e1';
        }
      };

      for (const hex of COLORS) {
        const cb = document.createElement('button');
        cb.type = 'button';
        cb.setAttribute('aria-label', `색상 ${hex}`);
        cb.style.cssText = `width:20px;height:20px;border-radius:50%;border:1px solid rgba(255,255,255,0.4);background:${hex};cursor:pointer;padding:0;`;
        cb.addEventListener('click', () => { activeColor = hex; syncToolActive(); });
        colorBtns.push({ hex, el: cb });
        markupBar.appendChild(cb);
      }

      const sep1 = document.createElement('span');
      sep1.style.cssText = 'width:1px;height:16px;background:rgba(148,163,184,0.25);';
      markupBar.appendChild(sep1);

      for (const w of WIDTHS) {
        const wb = mkBtn(w.label, { pad: '3px 8px' });
        wb.addEventListener('click', () => { activeWidthRatio = w.ratio; syncToolActive(); });
        widthBtns.push({ ratio: w.ratio, el: wb });
        markupBar.appendChild(wb);
      }

      const sep2 = document.createElement('span');
      sep2.style.cssText = 'width:1px;height:16px;background:rgba(148,163,184,0.25);';
      markupBar.appendChild(sep2);

      const createHistoryIconBtn = (kind, label) => {
        const b = mkBtn('', { pad: '4px 7px' });
        b.setAttribute('aria-label', label);
        b.title = label;
        b.style.display = 'inline-flex';
        b.style.alignItems = 'center';
        b.style.justifyContent = 'center';
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('width', '15');
        svg.setAttribute('height', '15');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2.2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const paths = kind === 'undo'
          ? ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11']
          : ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'];
        for (const d of paths) {
          const p = document.createElementNS(svgNS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
        b.appendChild(svg);
        return b;
      };
      const undoBtn = createHistoryIconBtn('undo', '실행 취소 (Ctrl+Z)');
      const redoBtn = createHistoryIconBtn('redo', '다시 실행 (Ctrl+Y)');
      const clearBtn = mkBtn('초기화', { pad: '3px 8px', border: 'rgba(248,113,113,0.4)', color: '#fca5a5' });
      markupBar.append(undoBtn, redoBtn, clearBtn);
      syncToolActive();

      const viewport = document.createElement('div');
      viewport.style.cssText = 'position:relative;flex:1 1 auto;width:min(94vw,1160px);max-height:78vh;min-height:240px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:10px;background:#020617;border:1px solid rgba(148,163,184,0.18);touch-action:none;';

      const stage = document.createElement('div');
      stage.style.cssText = 'position:relative;display:inline-flex;align-items:center;justify-content:center;transform-origin:center center;will-change:transform;';

      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = fileName || '시안 이미지';
      img.draggable = false;
      img.style.cssText = 'display:block;max-width:90vw;max-height:74vh;object-fit:contain;pointer-events:none;user-select:none;';

      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;';
      stage.append(img, canvas);
      viewport.appendChild(stage);

      let scale = 1.0;
      let panX = 0;
      let panY = 0;
      let markupMode = false;
      let isPanning = false;
      let panStartX = 0;
      let panStartY = 0;
      let panOriginX = 0;
      let panOriginY = 0;
      let isDrawing = false;
      let curStroke = null;
      const strokes = [];
      const redoStack = [];
      const syncHistoryButtons = () => {
        const canUndo = strokes.length > 0;
        const canRedo = redoStack.length > 0;
        undoBtn.disabled = !canUndo;
        undoBtn.style.opacity = canUndo ? '1' : '0.38';
        undoBtn.style.cursor = canUndo ? 'pointer' : 'not-allowed';
        redoBtn.disabled = !canRedo;
        redoBtn.style.opacity = canRedo ? '1' : '0.38';
        redoBtn.style.cursor = canRedo ? 'pointer' : 'not-allowed';
      };
      syncHistoryButtons();

      const clampScale = s => Math.max(0.5, Math.min(4.0, Math.round(s * 100) / 100));
      const syncTransform = () => {
        if (scale <= 1.0) { panX = 0; panY = 0; }
        stage.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
        zoomResetBtn.textContent = `${Math.round(scale * 100)}%`;
        viewport.style.cursor = markupMode ? 'crosshair' : (scale > 1 ? (isPanning ? 'grabbing' : 'grab') : 'default');
      };

      const redrawStrokes = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx || !canvas.width || !canvas.height) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const baseDim = Math.min(canvas.width, canvas.height);
        for (const st of strokes) {
          if (!st || !st.points || !st.points.length) continue;
          ctx.save();
          ctx.strokeStyle = st.color;
          ctx.fillStyle = st.color;
          ctx.lineWidth = Math.max(2, Math.round(baseDim * st.widthRatio));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          if (st.points.length === 1) {
            ctx.beginPath();
            ctx.arc(st.points[0].x, st.points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.moveTo(st.points[0].x, st.points[0].y);
            for (let i = 1; i < st.points.length; i++) {
              ctx.lineTo(st.points[i].x, st.points[i].y);
            }
            ctx.stroke();
          }
          ctx.restore();
        }
      };

      const initCanvasSize = () => {
        if (!img.naturalWidth || !img.naturalHeight) return;
        if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          redrawStrokes();
        }
      };
      img.addEventListener('load', initCanvasSize);
      if (img.complete && img.naturalWidth > 0) initCanvasSize();

      const toCanvasPoint = ev => {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height || !canvas.width || !canvas.height) return null;
        return {
          x: (ev.clientX - rect.left) * (canvas.width / rect.width),
          y: (ev.clientY - rect.top) * (canvas.height / rect.height),
        };
      };

      const setMarkupMode = on => {
        markupMode = Boolean(on);
        markupBar.style.display = markupMode ? 'flex' : 'none';
        canvas.style.pointerEvents = markupMode ? 'auto' : 'none';
        markupToggleBtn.style.background = markupMode ? '#4f46e5' : 'rgba(79,70,229,0.2)';
        markupToggleBtn.style.color = markupMode ? '#ffffff' : '#c7d2fe';
        syncTransform();
      };
      markupToggleBtn.addEventListener('click', () => setMarkupMode(!markupMode));

      zoomOutBtn.addEventListener('click', () => { scale = clampScale(scale - 0.25); syncTransform(); });
      zoomInBtn.addEventListener('click', () => { scale = clampScale(scale + 0.25); syncTransform(); });
      zoomResetBtn.addEventListener('click', () => { scale = 1.0; panX = 0; panY = 0; syncTransform(); });

      viewport.addEventListener('wheel', ev => {
        ev.preventDefault();
        const delta = ev.deltaY < 0 ? 0.15 : -0.15;
        scale = clampScale(scale + delta);
        syncTransform();
      }, { passive: false });

      canvas.addEventListener('pointerdown', ev => {
        if (!markupMode || ev.button !== 0) return;
        initCanvasSize();
        const pt = toCanvasPoint(ev);
        if (!pt) return;
        ev.preventDefault();
        ev.stopPropagation();
        isDrawing = true;
        redoStack.length = 0;
        curStroke = { color: activeColor, widthRatio: activeWidthRatio, points: [pt] };
        strokes.push(curStroke);
        redrawStrokes();
        syncHistoryButtons();
      });

      viewport.addEventListener('pointerdown', ev => {
        if (markupMode || scale <= 1.0 || ev.button !== 0) return;
        ev.preventDefault();
        isPanning = true;
        panStartX = ev.clientX;
        panStartY = ev.clientY;
        panOriginX = panX;
        panOriginY = panY;
        syncTransform();
      });

      const onWindowPointerMove = ev => {
        if (isDrawing && curStroke) {
          const pt = toCanvasPoint(ev);
          if (pt) {
            curStroke.points.push(pt);
            redrawStrokes();
          }
          return;
        }
        if (isPanning) {
          panX = panOriginX + (ev.clientX - panStartX);
          panY = panOriginY + (ev.clientY - panStartY);
          syncTransform();
        }
      };
      const onWindowPointerUp = () => {
        if (isDrawing) { isDrawing = false; curStroke = null; }
        if (isPanning) { isPanning = false; syncTransform(); }
      };
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerUp);

      const doUndo = () => {
        if (!strokes.length) return;
        const st = strokes.pop();
        if (st) redoStack.push(st);
        redrawStrokes();
        syncHistoryButtons();
      };
      const doRedo = () => {
        if (!redoStack.length) return;
        const st = redoStack.pop();
        if (st) strokes.push(st);
        redrawStrokes();
        syncHistoryButtons();
      };
      undoBtn.addEventListener('click', doUndo);
      redoBtn.addEventListener('click', doRedo);
      clearBtn.addEventListener('click', () => {
        if (!strokes.length && !redoStack.length) return;
        strokes.length = 0;
        redoStack.length = 0;
        redrawStrokes();
        syncHistoryButtons();
      });

      const buildCompositeCanvas = () => {
        const w = img.naturalWidth || canvas.width;
        const h = img.naturalHeight || canvas.height;
        if (!w || !h) return null;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = w;
        outCanvas.height = h;
        const octx = outCanvas.getContext('2d');
        if (!octx) return null;
        octx.drawImage(img, 0, 0, w, h);
        if (strokes.length && canvas.width && canvas.height) {
          octx.drawImage(canvas, 0, 0, w, h);
        }
        return outCanvas;
      };

      copyImgBtn.addEventListener('click', () => {
        const outCanvas = buildCompositeCanvas();
        if (!outCanvas || typeof outCanvas.toBlob !== 'function') return;
        outCanvas.toBlob(blob => {
          if (!blob || !navigator.clipboard || typeof ClipboardItem === 'undefined') return;
          navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(() => {
            copyImgBtn.textContent = '복사됨 ✓';
            setTimeout(() => { copyImgBtn.textContent = '클립보드 복사'; }, 1500);
          }).catch(() => {});
        }, 'image/png');
      });

      savePngBtn.addEventListener('click', () => {
        const outCanvas = buildCompositeCanvas();
        if (!outCanvas) return;
        try {
          const pngUrl = outCanvas.toDataURL('image/png');
          const a = document.createElement('a');
          const base = String(fileName || 'image').replace(/\.[^.]+$/, '');
          a.href = pngUrl;
          a.download = `${base}${strokes.length ? '_markup' : ''}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        } catch {}
      });

      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerUp);
        bg.remove();
      };
      bg.__agClose = close;

      const onKey = ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
        else if (markupMode && (ev.ctrlKey || ev.metaKey)) {
          const k = ev.key.toLowerCase();
          if (k === 'y' || (k === 'z' && ev.shiftKey)) {
            ev.preventDefault();
            doRedo();
          } else if (k === 'z') {
            ev.preventDefault();
            doUndo();
          }
        }
      };
      closeBtn.addEventListener('click', close);
      bg.addEventListener('click', ev => { if (ev.target === bg) close(); });
      window.addEventListener('keydown', onKey, true);

      acts.append(zoomOutBtn, zoomResetBtn, zoomInBtn, markupToggleBtn, copyImgBtn, savePngBtn, closeBtn);
      hdr.append(title, acts);
      bg.append(hdr, markupBar, viewport);
      document.body.appendChild(bg);
      syncTransform();
    }

    function hydrateRemoteImages(container, rawText) {
      if (!container || !rawText) return;
      const seen = new Set();
      RCT_LOCAL_IMG_RE.lastIndex = 0;
      let m;
      while ((m = RCT_LOCAL_IMG_RE.exec(rawText)) !== null) {
        const p = m[0];
        if (seen.has(p) || seen.size >= 4) continue;
        seen.add(p);
      }
      if (!seen.size) return;
      const strip = document.createElement('div');
      strip.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;';
      container.appendChild(strip);
      for (const imgPath of seen) {
        requestRemoteImageViaBridge(imgPath).then(res => {
          if (!res || !res.ok || !res.dataUrl || !strip.isConnected) return;
          const img = document.createElement('img');
          img.src = res.dataUrl;
          img.alt = res.fileName || '시안 이미지';
          img.title = res.fileName || '클릭해 확대';
          img.style.cssText = 'max-width:190px;max-height:160px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);object-fit:contain;display:block;cursor:pointer;background:#020617;';
          img.addEventListener('click', ev => {
            ev.preventDefault(); ev.stopPropagation();
            openRemoteImageModal(res.dataUrl, res.fileName || '시안 이미지');
          });
          strip.appendChild(img);
        });
      }
    }
    function resolveThreadIdFromChatLink(linkEl, curProjId, threads) {
      if (!linkEl) return '';
      const pLow = String(curProjId || '').toLowerCase();
      const href = String(linkEl.getAttribute?.('href') || '').trim();
      const lowerHref = href.toLowerCase();
      if (/^file:/i.test(lowerHref)) return '';
      if (/^https?:\/\//i.test(lowerHref) && !/\/c\/[a-f0-9-]{36}/i.test(lowerHref)) return '';
      if (/^conversation:\/\//i.test(lowerHref) || /\/c\/[a-f0-9-]{36}/i.test(lowerHref)) {
        const m = UUID_RE.exec(href);
        if (m && m[1].toLowerCase() !== pLow) return m[1];
      }
      const attrId = String(linkEl.getAttribute?.('data-cascade-id') || linkEl.getAttribute?.('data-conversation-id') || '').trim();
      if (attrId && UUID_RE.test(attrId) && attrId.toLowerCase() !== pLow) return attrId;
      if (!href || href === '#' || /^javascript:/i.test(lowerHref) || /^conversation:/i.test(lowerHref)) {
        const txt = String(linkEl.textContent || '').replace(/^[\s∷•●·]+/, '').replace(/[\s>›»→]+$/, '').trim().toLowerCase();
        if (txt && txt.length >= 2 && Array.isArray(threads) && threads.length) {
          const exact = threads.find(t => String(t?.title || '').trim().toLowerCase() === txt);
          if (exact && exact.id) return exact.id;
          const partial = threads.filter(t => {
            const tt = String(t?.title || '').trim().toLowerCase();
            return tt && (tt.includes(txt) || txt.includes(tt));
          });
          if (partial.length === 1 && partial[0].id) return partial[0].id;
        }
      }
      return '';
    }
    const rctThreadDetailCache = new Map();
    let rctThreadDetailAutoTimer = null;
    let threadAutoPollTid = '';
    function rctEnsureThreadDetailLoaded(tid, force, silent) {
      if (!tid || !RCT_UUID_EXACT_RE.test(tid)) return;
      const prev = rctThreadDetailCache.get(tid);
      if (prev && prev.inFlight) return;
      if (!force && prev && Date.now() - prev.at < 3000) return;
      const showSpinner = !silent || !prev?.data;
      rctThreadDetailCache.set(tid, { loading: showSpinner, inFlight: true, at: Date.now(), data: prev?.data || null, error: '' });
      if (showSpinner && !paneCollapsed && activePaneTab === 'threads' && selectedThreadId === tid) renderPane();
      requestRemoteThreadDetailViaBridge(tid, force).then(res => {
        if (res && res.ok) {
          rctThreadDetailCache.set(tid, { loading: false, inFlight: false, at: Date.now(), data: res, error: '' });
          if (res.title && activeProjectId) recordThread(activeProjectId, tid, res.title, res.runState || 'RUN_STATE_IDLE');
        } else {
          rctThreadDetailCache.set(tid, { loading: false, inFlight: false, at: Date.now(), data: prev?.data || null, error: res?.error || '' });
        }
        if (!paneCollapsed && activePaneTab === 'threads' && selectedThreadId === tid) renderPane();
        else if (activeProjectId && liveTickerTids.has(tid)) renderLiveTicker(getThreadsForProject(activeProjectId));
      }).catch(() => {
        rctThreadDetailCache.set(tid, { loading: false, inFlight: false, at: Date.now(), data: prev?.data || null, error: '조회 실패' });
        if (!paneCollapsed && activePaneTab === 'threads' && selectedThreadId === tid) renderPane();
      });
    }
    function rctFormatDetailTime(iso) {
      if (!iso) return '';
      try {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      } catch { return ''; }
    }
    function rctAppendInlineMarkdownNodes(parent, text) {
      const s = String(text || '');
      const re = /(`[^`\n]{1,120}`|\*\*[^*\n]{1,200}\*\*)/g;
      let last = 0;
      let m;
      while ((m = re.exec(s)) !== null) {
        if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
        const tok = m[1];
        if (tok.startsWith('`')) {
          const code = document.createElement('code');
          code.style.cssText = 'background:rgba(148,163,184,0.18);padding:1px 5px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:#e2e8f0;';
          code.textContent = tok.slice(1, -1);
          parent.appendChild(code);
        } else {
          const strong = document.createElement('strong');
          strong.style.cssText = 'color:#f8fafc;font-weight:700;';
          strong.textContent = tok.slice(2, -2);
          parent.appendChild(strong);
        }
        last = re.lastIndex;
      }
      if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
    }
    function rctAppendReadableMarkdownNodes(container, raw) {
      while (container.firstChild) container.removeChild(container.firstChild);
      const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
      let curUl = null;
      const flushUl = () => { curUl = null; };
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i].trim();
        if (!ln) { flushUl(); continue; }
        const hm = /^#{1,4}\s+(.+)$/.exec(ln);
        if (hm) {
          flushUl();
          const hd = document.createElement('div');
          hd.style.cssText = 'font-size:12.5px;font-weight:700;color:#f8fafc;margin:6px 0 2px;';
          rctAppendInlineMarkdownNodes(hd, hm[1]);
          container.appendChild(hd);
          continue;
        }
        const bm = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(ln);
        if (bm) {
          if (!curUl) {
            curUl = document.createElement('ul');
            curUl.style.cssText = 'margin:4px 0;padding-left:18px;display:flex;flex-direction:column;gap:3px;';
            container.appendChild(curUl);
          }
          const li = document.createElement('li');
          li.style.cssText = 'line-height:1.55;';
          rctAppendInlineMarkdownNodes(li, bm[1]);
          curUl.appendChild(li);
          continue;
        }
        flushUl();
        const p = document.createElement('p');
        p.style.cssText = 'margin:3px 0;line-height:1.55;';
        rctAppendInlineMarkdownNodes(p, ln);
        container.appendChild(p);
      }
    }
    function requestRemoteThreadsViaBridge(projectConvId, force) {
      return new Promise(resolve => {
        try {
          const pid = String(projectConvId || '').trim();
          if (!RCT_UUID_EXACT_RE.test(pid)) { resolve({ ok: false, threads: [] }); return; }
          if (window === window.top) {
            rctFetchRemoteThreads(pid, Boolean(force))
              .then(res => resolve(res && typeof res === 'object' ? { ok: Boolean(res.ok), threads: Array.isArray(res.threads) ? res.threads : [] } : { ok: false, threads: [] }))
              .catch(() => resolve({ ok: false, threads: [] }));
            return;
          }
          const reqId = 'rthr_' + Math.random().toString(36).slice(2);
          let done = false;
          const finish = res => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve(res && typeof res === 'object'
              ? { ok: Boolean(res.ok), threads: Array.isArray(res.threads) ? res.threads : [] }
              : { ok: false, threads: [] });
          };
          const onMsg = ev => {
            if (ev && ev.data && ev.data.type === 'AG_THREADS_RESPONSE' && ev.data.reqId === reqId) {
              finish({ ok: Boolean(ev.data.ok), threads: Array.isArray(ev.data.threads) ? ev.data.threads : [] });
            }
          };
          const timer = setTimeout(() => finish({ ok: false, threads: [] }), 3800);
          window.addEventListener('message', onMsg);
          window.top.postMessage({ type: 'AG_THREADS_REQUEST', reqId, projectConvId: pid, force: Boolean(force) }, '*');
        } catch {
          resolve({ ok: false, threads: [] });
        }
      });
    }
    // 실제 작업 중이거나 최근 15초 이내 생성·감지된 스레드는 RPC 인덱싱 지연 중 삭제되지 않도록 보호
    function isThreadProtectedFromPrune(entry, nowMs) {
      if (!entry || typeof entry !== 'object') return false;
      if (entry.running === true) return true;
      const stateStr = String(entry.runState || entry.status || '');
      if (/(?:RUNNING|PENDING|ACTIVE|IN_PROGRESS)/i.test(stateStr)) return true;
      const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
      const lastTs = Math.max(Number(entry.updatedAt || 0), Number(entry.seenAt || 0));
      if (lastTs > 0 && (now - lastTs) < 15000) return true;
      return false;
    }

    // 권위 있는 원격 RPC 응답과 현재 CT의 스레드 맵을 동기화하고, 응답에 없는 오래된 유령 스레드 ID만 제거
    function reconcileRemoteThreadsForProject(projId, rpcResult, nowMs) {
      if (!projId || !rpcResult || !rpcResult.ok || !Array.isArray(rpcResult.threads)) return false;
      const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
      let changed = false;
      const validIds = new Set();
      for (const t of rpcResult.threads) {
        if (!t || !t.id) continue;
        validIds.add(String(t.id).toLowerCase());
        if (recordThread(projId, t.id, t.title || '', t.runState || 'RUN_STATE_IDLE', null, t.updateTime || '')) changed = true;
      }
      const bucket = threadsByProject[projId];
      if (bucket && typeof bucket === 'object') {
        let pruned = false;
        for (const existingId of Object.keys(bucket)) {
          if (!validIds.has(String(existingId).toLowerCase())) {
            if (isThreadProtectedFromPrune(bucket[existingId], now)) continue;
            delete bucket[existingId];
            if (selectedThreadId && selectedThreadId.toLowerCase() === String(existingId).toLowerCase()) {
              selectedThreadId = '';
            }
            pruned = true;
          }
        }
        if (pruned) {
          changed = true;
          scheduleSaveThreadsCache();
        }
      }
      return changed;
    }
    let rctLastThreadsRpcAt = 0;
    let rctThreadsRpcInFlight = false;
    function syncRemoteThreadsForActive(force) {
      const pid = activeProjectId;
      if (!pid || !RCT_UUID_EXACT_RE.test(pid)) return;
      if (!force && (rctThreadsRpcInFlight || Date.now() - rctLastThreadsRpcAt < 3800)) return;
      rctThreadsRpcInFlight = true;
      rctLastThreadsRpcAt = Date.now();
      requestRemoteThreadsViaBridge(pid, Boolean(force)).then(res => {
        rctThreadsRpcInFlight = false;
        if (!res || !res.ok || !Array.isArray(res.threads)) return;
        const changed = reconcileRemoteThreadsForProject(pid, res);
        if (changed && activeProjectId === pid) renderPane();
      }).catch(() => {
        rctThreadsRpcInFlight = false;
      });
    }
    function requestRemoteWorkspacesViaBridge() {
      return new Promise(resolve => {
        try {
          if (window === window.top) {
            rctFetchRemoteWorkspaces().then(resolve).catch(() => resolve([]));
            return;
          }
          const reqId = 'rproj_' + Math.random().toString(36).slice(2);
          let done = false;
          const finish = list => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve(Array.isArray(list) ? list : []);
          };
          const onMsg = ev => {
            if (ev && ev.data && ev.data.type === 'AG_PROJECTS_RESPONSE' && ev.data.reqId === reqId) finish(ev.data.workspaces || []);
          };
          const timer = setTimeout(() => finish([]), 3800);
          window.addEventListener('message', onMsg);
          window.top.postMessage({ type: 'AG_PROJECTS_REQUEST', reqId }, '*');
        } catch { resolve([]); }
      });
    }

    function detectWorkspaceCandidates() {
      scanReactAndStorageForWorkspaces();
      const out = [];
      const seen = new Set();
      const add = v => {
        const s = normalizeWorkspacePath(v);
        if (!s) return;
        const k = s.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        out.push(s);
      };
      for (const rf of loadRecentFolders()) add(rf);
      for (const kw of loadKnownWorkspaces()) add(kw);
      try {
        const btns = deepQueryAll('button, [role="button"]');
        for (let i = 0; i < btns.length; i++) {
          const b = btns[i];
          if (b.closest && b.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-create-modal')) continue;
          const al = String(b.getAttribute?.('aria-label') || '');
          const tx = String(b.textContent || '').replace(/[▾▼⌄∨]/g, '').trim();
          if (/project|workspace|folder|프로젝트|폴더/i.test(al) && tx && tx.length <= 80) {
            add(tx);
            rememberKnownWorkspace(tx);
          }
        }
      } catch {}
      return out.slice(0, 10);
    }
    const EXACT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const SUBAGENT_CARD_STATUS_RE = /(?:시작됨|완료됨|실행 중|작업 중|Started|Completed|Running|Parent Agent)/i;
    const IGNORE_THREAD_LABEL_RE = /(?:타이머|\btimer\b|개\s*스레드\s*실행|subagents?\s*running|스레드\s*결과\s*대기|Waiting\s+for\s+subagent)/i;
    const CHAT_REPLY_NOISE_RE = /(?:네,\s*알겠습니다|알겠습니다|완료했습니다|진행하겠습니다|수정했습니다|확인했습니다|드립니다\.|합니다\.|있습니다\.)/i;
    const COLLAPSED_KEY = 'ag_ko_remote_proj_collapsed';
    const PANE_W = 400;

    let domProjects = {}; // id -> { id, title, timeText, archived, order }
    let knownCts = {}; // id -> { id, title, seenAt }
    let ctxByProject = {}; // id -> shared context string
    let archOverrides = {}; // id -> boolean
    let hiddenCts = {}; // id -> true
    let threadsByProject = {};
    const domThreadEls = {}; // threadId -> live DOM element
    let activeProjectId = '';
    let activePaneTab = 'threads'; // 'threads' | 'context'
    let selectedThreadId = '';
    let openActionProjId = '';
    let paneCollapsed = false;
    let dropdownOpen = false;
    let archivedExpanded = false;
    let lastGroupSig = '';
    let isGroupPointerActive = false;
    let pointerUnlockTimer = null;

    try {
      const rawArch = localStorage.getItem(ARCH_OVERRIDE_KEY);
      if (rawArch) { const p = JSON.parse(rawArch); if (p && typeof p === 'object') archOverrides = p; }
    } catch {}
    try {
      const rawHid = localStorage.getItem(HIDDEN_CTS_KEY);
      if (rawHid) { const p = JSON.parse(rawHid); if (p && typeof p === 'object') hiddenCts = p; }
    } catch {}

    try { paneCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1'; } catch {}
    try {
      const rawCache = localStorage.getItem(THREADS_CACHE_KEY);
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (parsed && typeof parsed === 'object') threadsByProject = parsed;
      }
    } catch {}
    try {
      const rawCts = localStorage.getItem(KNOWN_CTS_KEY);
      if (rawCts) {
        const parsed = JSON.parse(rawCts);
        if (parsed && typeof parsed === 'object') knownCts = parsed;
      }
    } catch {}
    try {
      const rawCtx = localStorage.getItem(CTX_CACHE_KEY);
      if (rawCtx) {
        const parsed = JSON.parse(rawCtx);
        if (parsed && typeof parsed === 'object') ctxByProject = parsed;
      }
    } catch {}

    function saveContextFor(convId, text) {
      if (!convId) return;
      ctxByProject[convId] = String(text || '');
      try { localStorage.setItem(CTX_CACHE_KEY, JSON.stringify(ctxByProject)); } catch {}
    }

    function extractContextFromDom() {
      try {
        const bubbles = document.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="user-message-content"]');
        for (let i = bubbles.length - 1; i >= 0; i--) {
          const txt = String(bubbles[i].textContent || '').trim();
          if (!txt) continue;
          const m = /(?:\[공유 컨텍스트\]|\[Shared Context\]|\[컨트롤 타워 & 스레드 공통 지침 업데이트\]|\[Control Tower & Thread Shared Instructions Update\])\s*([\s\S]+)/i.exec(txt);
          if (m && m[1]) {
            const body = m[1]
              .replace(/^(?:\[공유 컨텍스트\]|\[Shared Context\])\s*/i, '')
              .replace(/\n\n\[(?:공통 지침|Shared Instructions|주의|Note)\][\s\S]*$/i, '')
              .trim();
            if (body) return body;
          }
        }
      } catch {}
      return '';
    }

    function getEffectiveContext(convId) {
      if (convId && typeof ctxByProject[convId] === 'string' && ctxByProject[convId].trim()) {
        return ctxByProject[convId];
      }
      return extractContextFromDom();
    }

    function buildContextUpdateMessage(text, isEn) {
      const body = String(text || '').trim();
      return isEn
        ? `[Control Tower & Thread Shared Instructions Update]\n\n[Shared Context]\n${body}`
        : `[컨트롤 타워 & 스레드 공통 지침 업데이트]\n\n[공유 컨텍스트]\n${body}`;
    }

    function sendMessageToCurrentChat(message) {
      try {
        const editors = document.querySelectorAll(
          '[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-lexical-editor="true"][contenteditable="true"], [contenteditable="true"][role="textbox"], textarea'
        );
        let input = null;
        for (let i = 0; i < editors.length; i++) {
          const el = editors[i];
          if (el.closest && el.closest('#ag-rct-pane, #ag-rct-group')) continue;
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (r && r.width > 0 && r.height > 0) { input = el; break; }
        }
        if (!input) return false;
        const prevOpacity = input.style.opacity;
        const restoreInputVis = () => {
          try { input.style.opacity = prevOpacity; } catch {}
        };
        try { input.style.opacity = '0.02'; } catch {}
        input.focus();
        if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
          const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(input, message);
          else input.value = message;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          try {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(input);
            sel.removeAllRanges();
            sel.addRange(range);
          } catch {}
          if (!document.execCommand || !document.execCommand('insertText', false, message)) {
            input.textContent = message;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
        const isInputEmpty = () => {
          const v = (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT')
            ? String(input.value || '')
            : String(input.textContent || '');
          return !v.trim();
        };
        const findInputContainer = () => {
          const direct = input.closest('[data-testid="agent-input-box"], form');
          if (direct) return direct;
          let cur = input.parentElement;
          for (let up = 0; up < 6 && cur && cur !== document.body; up++, cur = cur.parentElement) {
            if (cur.querySelector && cur.querySelector('button')) return cur;
          }
          return document;
        };
        const isBtnEnabled = b => {
          if (!b || b.disabled || b.getAttribute?.('aria-disabled') === 'true') return false;
          if (b.closest && b.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-create-modal')) return false;
          const r = b.getBoundingClientRect ? b.getBoundingClientRect() : null;
          return !r || (r.width > 0 && r.height > 0);
        };
        const findActiveSendButton = () => {
          const box = findInputContainer();
          const tier1 = box.querySelectorAll(
            'button[data-testid*="send" i], button[aria-label*="send" i], button[aria-label*="전송"], button[aria-label*="submit" i], button[title*="send" i], button[title*="전송"], button[type="submit"]'
          );
          for (let i = tier1.length - 1; i >= 0; i--) {
            if (isBtnEnabled(tier1[i])) return tier1[i];
          }
          const btns = [...box.querySelectorAll('button')].filter(isBtnEnabled);
          const skipRe = /attach|upload|mic|voice|record|file|image|folder|project|model|mode|stop|cancel|close|첨부|음성|마이크|폴더|프로젝트|모델|중지|취소|닫기/i;
          for (let i = btns.length - 1; i >= 0; i--) {
            const b = btns[i];
            const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.className || ''} ${b.innerHTML || ''}`;
            if (skipRe.test(b.getAttribute('aria-label') || '') || skipRe.test(b.getAttribute('title') || '')) continue;
            if (/arrow-right|arrow-up|lucide-arrow|lucide-send|M5 12h14|m12 5 7 7/i.test(meta)) return b;
          }
          let bestIconBtn = null;
          let bestRight = -1;
          for (let i = 0; i < btns.length; i++) {
            const b = btns[i];
            if (!b.querySelector('svg')) continue;
            if ((b.textContent || '').trim().length > 2) continue;
            if (skipRe.test(b.getAttribute('aria-label') || '') || skipRe.test(b.getAttribute('title') || '')) continue;
            const r = b.getBoundingClientRect ? b.getBoundingClientRect() : { right: i };
            if (r.right >= bestRight) { bestRight = r.right; bestIconBtn = b; }
          }
          return bestIconBtn;
        };
        const fireClick = btn => {
          try {
            const opts = { bubbles: true, cancelable: true, view: window };
            if (typeof PointerEvent !== 'undefined') btn.dispatchEvent(new PointerEvent('pointerdown', opts));
            btn.dispatchEvent(new MouseEvent('mousedown', opts));
            btn.dispatchEvent(new MouseEvent('mouseup', opts));
            btn.click();
          } catch {
            try { btn.click(); } catch {}
          }
        };
        let elapsed = 0;
        let attempts = 0;
        let lastClickAt = -999;
        const poll = setInterval(() => {
          elapsed += 60;
          if (!input.isConnected || isInputEmpty()) {
            clearInterval(poll);
            restoreInputVis();
            return;
          }
          if (attempts < 3 && elapsed - lastClickAt >= 320) {
            const sendBtn = findActiveSendButton();
            if (sendBtn) {
              attempts++;
              lastClickAt = elapsed;
              fireClick(sendBtn);
            } else if (elapsed >= 600) {
              attempts++;
              lastClickAt = elapsed;
              input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            }
          }
          if (elapsed >= 1800) {
            clearInterval(poll);
            if (!isInputEmpty()) {
              input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
            }
            restoreInputVis();
          }
        }, 60);
        return true;
      } catch {
        return false;
      }
    }

    let saveCacheTimer = null;
    function scheduleSaveThreadsCache() {
      if (saveCacheTimer) return;
      saveCacheTimer = setTimeout(() => {
        saveCacheTimer = null;
        try { localStorage.setItem(THREADS_CACHE_KEY, JSON.stringify(threadsByProject)); } catch {}
      }, 400);
    }

    let saveKnownCtsTimer = null;
    function rememberKnownCt(id, title) {
      if (!id || !UUID_RE.test(id)) return;
      const cleanTitle = stripShortcutTail(stripCtTag(title || '')) || knownCts[id]?.title || '컨트롤 타워';
      const prev = knownCts[id];
      if (prev && prev.title === cleanTitle) return;
      knownCts[id] = { id, title: cleanTitle, seenAt: Date.now() };
      if (!saveKnownCtsTimer) {
        saveKnownCtsTimer = setTimeout(() => {
          saveKnownCtsTimer = null;
          try { localStorage.setItem(KNOWN_CTS_KEY, JSON.stringify(knownCts)); } catch {}
        }, 300);
      }
    }

    function isKnownOrMarkedCt(convId) {
      if (convId && (domProjects[convId] || knownCts[convId])) return true;
      try {
        if (deepQueryAll('[data-ag-ct-header="1"]').length > 0) return true;
        if (document.title && CT_TAG_RE.test(document.title)) return true;
      } catch {}
      return false;
    }

    function recordThread(projId, threadId, title, runState, domEl, updateTime) {
      if (!projId || !threadId || projId.toLowerCase() === threadId.toLowerCase()) return false;
      const isDomSynthetic = String(threadId).startsWith('dom-thread:');
      if (!isDomSynthetic && (!UUID_RE.test(projId) || !UUID_RE.test(threadId))) return false;
      const cleanTitle = stripCtTag(title || '') || '';
      if (cleanTitle && (IGNORE_THREAD_LABEL_RE.test(cleanTitle) || CHAT_REPLY_NOISE_RE.test(cleanTitle))) return false;
      if (domEl) domThreadEls[threadId] = domEl;
      const bucket = threadsByProject[projId] || (threadsByProject[projId] = {});
      const prev = bucket[threadId];
      const finalTitle = cleanTitle || prev?.title || '스레드';
      if (IGNORE_THREAD_LABEL_RE.test(finalTitle) || CHAT_REPLY_NOISE_RE.test(finalTitle)) return false;
      const nextState = runState || prev?.runState || 'RUN_STATE_IDLE';
      const nextUpdateTime = String(updateTime || prev?.updateTime || '').trim();
      const nowTs = Date.now();
      if (prev && prev.title === finalTitle && prev.runState === nextState && (prev.updateTime || '') === nextUpdateTime) return false;
      bucket[threadId] = {
        id: threadId,
        title: finalTitle,
        runState: nextState,
        updateTime: nextUpdateTime,
        seenAt: prev?.seenAt || nowTs,
        updatedAt: nowTs,
        isDom: isDomSynthetic,
      };
      if (!isDomSynthetic) scheduleSaveThreadsCache();
      return true;
    }

    function extractUuidFromObject(obj, excludeId, depth, seen) {
      if (!obj || depth > 4) return '';
      const ex = String(excludeId || '').toLowerCase();
      if (typeof obj === 'string') {
        const s = obj.trim();
        if (EXACT_UUID_RE.test(s) && s.toLowerCase() !== ex) return s;
        if (s.includes('/c/')) {
          const m = UUID_RE.exec(s);
          if (m && m[1].toLowerCase() !== ex) return m[1];
        }
        return '';
      }
      if (typeof obj !== 'object') return '';
      if (typeof Node !== 'undefined' && obj instanceof Node) return '';
      if (seen.has(obj)) return '';
      seen.add(obj);
      if (Array.isArray(obj)) {
        const lim = Math.min(obj.length, 40);
        for (let i = 0; i < lim; i++) {
          const hit = extractUuidFromObject(obj[i], ex, depth + 1, seen);
          if (hit) return hit;
        }
        return '';
      }
      const keys = Object.keys(obj);
      for (let i = 0; i < keys.length && i < 50; i++) {
        const k = keys[i];
        if (k === 'children' || k === '_owner' || k === 'stateNode' || k === 'return' || k === 'sibling' || k === 'child' || k === 'parentNode' || k === 'alternate') continue;
        let v;
        try { v = obj[k]; } catch { continue; }
        if (typeof v === 'string') {
          if (/^(?:conversationId|cascadeId|subagentConversationId|childConversationId|threadId|href|url|to|path)$/i.test(k)) {
            const hit = extractUuidFromObject(v, ex, depth + 1, seen);
            if (hit) return hit;
          }
        } else if (v && typeof v === 'object') {
          if (/subagent|conversation|cascade|thread|child|item|data|meta|props|step|tool/i.test(k)) {
            const hit = extractUuidFromObject(v, ex, depth + 1, seen);
            if (hit) return hit;
          }
        }
      }
      return '';
    }

    function extractUuidFromElement(el, excludeId) {
      if (!el) return '';
      const ex = String(excludeId || '').toLowerCase();
      const seen = new Set();
      let cur = el;
      for (let up = 0; up < 7 && cur && cur !== document.body && cur !== document.documentElement; up++, cur = cur.parentElement) {
        try {
          const attrs = [cur.getAttribute?.('data-cascade-id'), cur.getAttribute?.('data-conversation-id'), cur.getAttribute?.('href')];
          for (const a of attrs) {
            if (!a) continue;
            const m = UUID_RE.exec(a);
            if (m && m[1].toLowerCase() !== ex) return m[1];
          }
          const keys = Object.keys(cur);
          for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            if (k.startsWith('__reactProps$')) {
              const hit = extractUuidFromObject(cur[k], ex, 0, seen);
              if (hit) return hit;
            } else if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
              let f = cur[k];
              for (let hop = 0; hop < 6 && f; hop++, f = f.return) {
                const hit = extractUuidFromObject(f.memoizedProps || f.pendingProps, ex, 0, seen)
                  || extractUuidFromObject(f.memoizedState, ex, 1, seen);
                if (hit) return hit;
              }
            }
          }
          if (Array.isArray(cur.__ngContext__)) {
            const hit = extractUuidFromObject(cur.__ngContext__, ex, 0, seen);
            if (hit) return hit;
          }
        } catch {}
      }
      return '';
    }

    // 3일(72시간) 이상 활동이 없는 비활성 스레드 판별 (실행 중·확인 대기·타임스탬프 없음은 절대 숨기지 않음)
    function isThreadStale(thread, nowMs) {
      if (!thread || typeof thread !== 'object') return false;
      if (thread.running === true || thread.waiting === true) return false;
      const st = String(thread.runState || thread.status || '').toUpperCase();
      if (/(?:RUNNING|PENDING|ACTIVE|IN_PROGRESS|WAITING|APPROVAL)/i.test(st)) return false;
      // 원격 버킷의 updatedAt은 로컬 캐시 기록 시각이므로 실제 서버/파일 활동 시각(updateTime/lastModifiedTime/mtimeMs)을 우선 사용
      const rawTs = thread.updateTime || thread.lastModifiedTime || thread.mtimeMs;
      if (rawTs === undefined || rawTs === null || rawTs === '') return false;
      let tsMs = 0;
      if (typeof rawTs === 'number') {
        tsMs = Number.isFinite(rawTs) ? rawTs : 0;
      } else {
        const num = Number(rawTs);
        if (Number.isFinite(num) && num > 1e11) tsMs = num;
        else {
          const parsed = Date.parse(String(rawTs));
          tsMs = Number.isFinite(parsed) ? parsed : 0;
        }
      }
      if (!tsMs || tsMs <= 0) return false;
      const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();
      return (now - tsMs) >= STALE_THREAD_MS;
    }

    function getThreadsForProject(projId, nowMs) {
      if (!projId || !threadsByProject[projId]) return [];
      const list = Object.values(threadsByProject[projId]).filter(t => !isThreadStale(t, nowMs));
      list.sort((a, b) => {
        const ar = a.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
        const br = b.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
        if (ar !== br) return br - ar;
        if (a.updateTime || b.updateTime) {
          return String(b.updateTime || '').localeCompare(String(a.updateTime || ''));
        }
        return (b.seenAt || 0) - (a.seenAt || 0);
      });
      return list;
    }

    const SHORTCUT_EXACT_RE = /^(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta|⌘|⌃|⌥|⇧)(?:\s*\+\s*|\s*))+[A-Za-z0-9]+$/i;
    const SHORTCUT_TAIL_RE = /\s*(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta)\s*\+\s*(?:(?:Ctrl|Cmd|Command|Alt|Opt|Option|Shift|Meta)\s*\+\s*)*[A-Za-z0-9]+|[⌘⌃⌥⇧]+\s*\+?\s*[A-Za-z0-9]+)$/i;
    function stripShortcutTail(s) {
      let out = String(s || '').trim();
      for (let i = 0; i < 3; i++) {
        const next = out.replace(SHORTCUT_TAIL_RE, '').trim();
        if (next === out) break;
        out = next;
      }
      return out;
    }

    function stripCtTag(s) {
      return String(s || '').replace(CT_TAG_RE, '').trim();
    }

    function splitTitleAndTime(rawText) {
      const cleaned = stripShortcutTail(stripCtTag(rawText));
      const tm = REL_TIME_TAIL_RE.exec(cleaned);
      if (tm && tm.index > 0) {
        const title = stripShortcutTail(cleaned.slice(0, tm.index));
        const timeText = tm[1].trim();
        if (title) return { title, timeText };
      }
      return { title: cleaned, timeText: '' };
    }

    function extractRowMeta(row) {
      const texts = [];
      try {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          if (n.parentElement && n.parentElement.closest && n.parentElement.closest('kbd')) continue;
          const t = (n.nodeValue || '').trim();
          if (t) texts.push(t);
        }
      } catch {}
      const fullText = texts.length ? texts.join('') : (row.textContent || '').trim();
      const tagM = CT_TAG_RE.exec(fullText)
        || (texts.map(t => CT_TAG_RE.exec(t)).find(Boolean) || null)
        || CT_TAG_ANY_RE.exec(fullText);
      let timeText = '';
      let titleParts = texts.slice();
      while (titleParts.length >= 2 && SHORTCUT_EXACT_RE.test(titleParts[titleParts.length - 1])) {
        titleParts.pop();
      }
      if (titleParts.length >= 2 && REL_TIME_EXACT_RE.test(titleParts[titleParts.length - 1])) {
        timeText = titleParts.pop();
      }
      while (titleParts.length >= 2 && SHORTCUT_EXACT_RE.test(titleParts[titleParts.length - 1])) {
        titleParts.pop();
      }
      const joinedTitle = titleParts.length ? titleParts.join(' ') : fullText;
      const split = splitTitleAndTime(joinedTitle);
      return {
        tag: tagM ? tagM[1] : (row.dataset.agCtTag || ''),
        title: split.title || '컨트롤 타워',
        timeText: timeText || split.timeText || '',
      };
    }

    function unlockGroupPointer() {
      isGroupPointerActive = false;
      if (pointerUnlockTimer) { clearTimeout(pointerUnlockTimer); pointerUnlockTimer = null; }
    }

    function lockGroupPointer() {
      isGroupPointerActive = true;
      if (pointerUnlockTimer) clearTimeout(pointerUnlockTimer);
      pointerUnlockTimer = setTimeout(() => { isGroupPointerActive = false; pointerUnlockTimer = null; }, 1000);
    }

    function detectAppLang() {
      try {
        if (window.__AG_KO_DISABLED__ || (window.__AG_REMOTE_CONFIG__ && window.__AG_REMOTE_CONFIG__.enableKoTranslator === false)) return 'en';
        if (window.__agKoApplied || window.__agKoUsage || /[가-힣]/.test(document.querySelector('[data-testid="conversation-list-sidebar"]')?.textContent || '')) {
          return 'ko';
        }
      } catch {}
      return 'ko';
    }

    function getCtLabels() {
      const isEn = detectAppLang() === 'en';
      return isEn
        ? {
            ct: 'Control Tower', archived: 'Archived', emptyAll: 'No Control Towers yet', emptyActive: 'No active Control Towers',
            addNew: '+ New', archive: 'Archive', restore: 'Restore', del: 'Delete',
            confirmDel: name => `Remove "${name}" from Control Tower list?\n(You can also delete the conversation from its native menu.)`,
            modalTitle: 'New Control Tower', nameLbl: 'Control Tower Name', namePh: 'e.g. Antigravity',
            wsLbl: 'Workspace Folder (Optional)', wsNone: 'No folder (optional)', wsNoneOpt: 'No folder', wsNoneSub: 'Create without linking a folder', wsLoading: 'Loading remote projects…', wsEmptyHint: 'No selectable remote projects (will create without folder)', pickFolder: 'Select Folder',
            cancel: 'Cancel', create: 'Create',
            threads: 'Threads', context: 'Context', open: 'Open', noThreads: 'No threads yet',
            ctxLabel: 'Shared Context', ctxPlaceholder: 'Enter shared project background, rules, or paths for this Control Tower and its threads...',
            save: 'Save', saveApply: 'Save & Apply to Control Tower',
            saved: 'Saved locally.', applied: 'Saved and applied to Control Tower.', applyFailed: 'Saved locally, but chat input was not found.',
          }
        : {
            ct: '컨트롤 타워', archived: '보관됨', emptyAll: '생성된 컨트롤 타워가 없습니다', emptyActive: '활성 컨트롤 타워가 없습니다',
            addNew: '+ 새로 만들기', archive: '보관', restore: '복원', del: '삭제',
            confirmDel: name => `"${name}" 컨트롤 타워를 목록에서 제거할까요?\n(대화 자체 삭제는 기본 사이드바 메뉴에서도 가능합니다.)`,
            modalTitle: '새 컨트롤 타워 만들기', nameLbl: '컨트롤 타워 이름', namePh: '예: 안티그래비티',
            wsLbl: '작업 폴더 (선택)', wsNone: '폴더 없음 (선택 안 함)', wsNoneOpt: '폴더 없음', wsNoneSub: '폴더 연결 없이 생성', wsLoading: '원격 프로젝트 불러오는 중…', wsEmptyHint: '선택 가능한 원격 프로젝트 없음 (폴더 없이 생성)', pickFolder: '폴더 선택',
            cancel: '취소', create: '생성',
            threads: '스레드', context: '컨텍스트', open: '열기', noThreads: '생성된 스레드 없음',
            ctxLabel: '공유 컨텍스트', ctxPlaceholder: '컨트롤 타워와 하위 스레드가 공유할 프로젝트 배경, 규칙, 경로 등을 입력하세요...',
            save: '저장', saveApply: '저장 및 컨트롤 타워에 적용',
            saved: '로컬에 저장되었습니다.', applied: '저장 후 컨트롤 타워에 적용했습니다.', applyFailed: '로컬에 저장되었으나 채팅 입력창을 찾지 못했습니다.',
          };
    }

    function defaultControlTowerInstructions(title, isEn) {
      if (isEn) {
        return [
          `You are the "${title || 'Control Tower'}" Control Tower (orchestrator) session.`,
          '',
          'From now on, when the user requests work in this conversation, follow these rules and priorities:',
          '1. Do not write long implementations or bulk-edit files directly; delegate work to child threads.',
          '2. [Hard Gate — Mandatory check before spawning] Before calling `invoke_subagent`, you MUST call `manage_subagents(Action="list")` first to inspect all existing threads and their states (`idle`/`running`/`errored`). Never spawn a new thread without checking first.',
          '3. [Distribute Work Across Threads — Never Pile Everything Onto One Thread] NEVER dump all tasks onto a single thread when another thread can take it. (1) **Parallelize when busy**: If a thread is currently `running`, NEVER queue an independent task onto it — assign it to another `idle` thread, or spawn a new thread (up to 3 total) so tasks run in parallel. (2) **Reuse same thread only for same-topic continuation**: Only send to the same `idle` thread when directly continuing the same topic, files, or repo. (3) **Spread different topics across distinct threads**: When a new task is a different topic/domain from an existing thread, assign it to a different `idle` thread (or spawn a new thread if under the 3-thread cap) to keep each thread\'s context clean; only reuse the longest-idle thread for a new topic once all 3 threads already exist.',
          '4. [Max 3 Threads Cap · Inherit Model & Effort · Kill Errored Immediately] Keep total threads strictly capped at 3; while under 3 threads, proactively spawn a separate thread (`invoke_subagent`) when existing threads are `running` or when an independent task belongs to a different topic/domain. NEVER override `Model` (do not pick `flash`/`flash_lite`/`pro`) — always inherit the Control Tower\'s exact AI model and reasoning effort (`Model="inherit"` or omit `Model`). Immediately `kill` any `errored` thread; only `kill` and recreate if an error was caused by context overflow.',
          '5. Always include this Control Tower\'s shared instructions, shared context, and the readable-writing rule (plain everyday language, conclusion first, short bullets/paragraphs, no raw code/log dumps) whenever delegating to or messaging child threads.',
          '6. [Announce Delegation First · Dynamic Thread Naming & Progress Checklist] NEVER delegate silently: before/when delegating work to any thread (`invoke_subagent` or `send_message`), ALWAYS tell the user in a visible chat message WHICH thread (by readable role/task name ONLY — NEVER write raw thread/session UUIDs or hex IDs in chat) you are assigning and WHAT task it will do. When reusing an existing thread for a new task via `send_message`, always start the message with `[Task: short new task name]` on the first line so the thread title updates automatically. Whenever delegating or receiving completion reports, also call `update_steps` to show a real-time checklist (`pending`, `in_progress`, `done`, `failed`) to the user.',
          '7. [1-Minute Thread Supervision · Mandatory Chat Update & Stall/Blocker Recovery] Whenever any child thread is running, ALWAYS set a `schedule` timer for 60 seconds (1 minute, with `TimerCondition` to auto-cancel on reply) to check `manage_subagents(Action="list")` and recent logs every 1 minute. At each 1-minute check, verify: (1) whether work is progressing normally, (2) whether the thread is stalled/unresponsive/deadlocked, and (3) whether it is blocked by errors, failures, or gates. Also instruct child threads to send brief 1–2 line progress updates at key milestones. NEVER end a 1-minute check turn silently — ALWAYS post a visible 1–2 line chat message to the user reporting the concrete work each running thread is currently performing (latest tool/step summary, NOT just "in progress"), update `update_steps`, and set the next 60-second timer. If stalled or blocked, immediately send unblocking instructions via `send_message`, or if `errored`/deadlocked, `kill` it and recover by handing off to another idle thread (or a new thread within the 3-thread cap).',
          '8. [Communicate clearly for humans — Karpathy Principles (apply to child threads too)] (1) Surface assumptions first: never silently guess on ambiguous requests; state your assumptions in plain language and ask when interpretations diverge. (2) Simplicity first: avoid over-engineering, unnecessary abstractions, or bloated explanations — deliver the simplest working solution. (3) Surgical changes: touch only files and lines directly tied to the request. (4) Plain language & verifiable proof: lead with the conclusion in everyday words instead of jargon, NEVER write raw thread/session IDs (UUIDs or hex hashes) in user-facing chat messages (always use readable task/role names), use short bullets/paragraphs, avoid raw code/log dumps, and back claims with concrete test/measurement results. Always instruct child threads to follow this exact readable-writing style in their own chat messages and reports.',
          '9. When a child thread finishes and reports back, always summarize the key results concisely including **Before vs After**.',
        ].join('\n');
      }
      return [
        `당신은 "${title || '컨트롤 타워'}" 컨트롤 타워(오케스트레이터) 세션입니다.`,
        '',
        '앞으로 이 대화에서 사용자가 작업을 요청하면 다음 규칙과 우선순위로 동작하세요:',
        '1. 직접 코드를 길게 구현하거나 파일을 대량 편집하지 말고, 자식 스레드에 작업을 위임하세요.',
        '2. [하드 게이트 — 스레드 생성 전 필수 확인] `invoke_subagent`를 호출하기 전에 반드시 `manage_subagents(Action="list")`로 현재 스레드 목록과 상태(`idle`/`running`/`errored`)를 먼저 확인하세요. 확인 없이 새 스레드를 만들지 마세요.',
        '3. [작업 분산 · 한 스레드 몰아주기 금지 · 병렬 처리 우선] 가능한 경우 절대 모든 작업을 한 스레드에만 몰아주지 말고 다른 스레드에 분산해 맡기세요. ① **작업 중 스레드 줄 세우기 금지(병렬 우선)**: 기존 스레드가 `running`(작업 중)이면 독립된 새 작업을 그 스레드에 쌓지 말고, 다른 `idle` 스레드나 새 스레드(최대 3개 한도 내)에 맡겨 동시에 병렬로 처리하세요. ② **같은 스레드 재활용은 동일 주제 이어가기일 때만**: 기존 스레드와 같은 주제·파일·저장소 작업을 이어갈 때만 그 스레드가 `idle`인 경우에 `send_message`로 맡기세요. ③ **다른 주제는 다른 스레드로 분산**: 기존 스레드와 주제·영역이 다른 작업이면 같은 스레드에 계속 얹지 말고 다른 `idle` 스레드(또는 3개 미만이면 새 스레드)에 배정해 컨텍스트를 깔끔하게 분리하세요(이미 3개가 모두 차 있으면 가장 오래 유휴인 `idle` 스레드에 첫 줄로 `[작업: 짧은 새 작업명]`을 적어 재활용).',
        '4. [최대 3개 상한 · 모델·추론 강도 상속 · errored 즉시 정리] 전체 스레드 수는 최대 3개를 넘지 않도록 유지하되, 3개 미만일 때 기존 스레드가 `running`이거나 주제·영역이 다른 독립 작업이 들어오면 한 스레드에 몰지 말고 새 스레드(`invoke_subagent`)로 적극 분산하세요. 새 스레드 호출 시 `Model`을 임의로 바꾸지 말고(`flash`/`flash_lite`/`pro` 금지) 항상 컨트롤 타워와 동일한 AI 모델과 추론 강도(effort)를 상속(`Model="inherit"` 또는 생략)하세요. `errored` 스레드는 즉시 `kill`로 정리하고, 컨텍스트 초과로 오류가 난 경우에만 `kill` 후 새 스레드로 교체하세요.',
        '5. 자식 스레드에 작업을 위임하거나 메시지를 보낼 때 이 컨트롤 타워의 공통 지침·공유 컨텍스트와 함께 "읽기 쉽게 작성하기(쉬운 일상 한국어, 핵심 결론 먼저, 짧은 불릿·문단 분리, 불필요한 원시 코드·로그 나열 금지)" 원칙을 반드시 함께 지시하세요.',
        '6. [위임 사전 대화 안내 · 스레드 이름 자동 갱신 & 진행 체크리스트] 스레드에 일을 맡길 때(`invoke_subagent` 또는 `send_message`) 절대 침묵으로 넘기지 말고, 반드시 먼저 사용자 채팅 메시지로 "어느 스레드(읽기 쉬운 역할·작업명만 표기 — 스레드/세션 UUID·해시 ID는 채팅에 절대 적지 말 것 · 기존 재활용/신규 여부)에 무슨 일을 맡기는지" 1~2줄로 미리 알려주세요. 기존 스레드를 새 작업에 재활용할 때는 `send_message` 첫 줄에 `[작업: 짧은 새 작업명]`을 적어 스레드 이름이 자동으로 새 작업명으로 바뀌게 하세요. 아울러 작업을 위임하거나 완료 보고를 받을 때마다 `update_steps` 도구를 호출해 각 스레드별 작업 목록과 진행 상태(`pending`, `in_progress`, `done`, `failed`)를 실시간 체크리스트로 보여주고, 자식 스레드에도 3단계 이상 작업 시 `update_steps`를 쓰도록 지시하세요.',
        '7. [1분(60초)마다 스레드 능동 감독 · 매 1분 채팅 보고 필수 & 멈춤/막힘 즉시 복구] 작업 중인 자식 스레드가 있을 때는 반드시 `schedule` 타이머를 60초(1분) 간격으로 설정(`TimerCondition`으로 완료 보고 시 자동 취소)해 1분마다 `manage_subagents(Action="list")`와 최근 로그를 점검하세요. 매 1분 점검 시 ① 작업이 정상 진행 중인지 ② 멈춘(무응답·무한 대기·교착) 건 아닌지 ③ 막힌 부분(에러·실패·차단)이 있는지 반드시 확인하세요. 자식 스레드에도 주요 단계마다 1~2줄 중간 보고를 보내도록 지시하세요. 매 1분 점검 턴을 도구 호출만 하고 침묵으로 끝내지 말고, 반드시 사용자에게 보이는 채팅 메시지로 각 스레드가 지금 수행 중인 구체적 작업 내용(최근 도구·단계 요약 — 단순 "진행 중" 금지)을 1~2줄로 실시간 보고한 뒤 `update_steps`를 갱신하고 다음 1분(60초) 타이머를 다시 걸어 주세요. 멈췄거나 막혔으면 즉시 `send_message`로 돌파 지시하거나 `errored`/교착 시 `kill` 후 다른 유휴 스레드(또는 3개 상한 내 새 스레드)로 복구하세요.',
        '8. [사람이 알아듣기 쉽게 소통·작업하기 — Karpathy 원칙 (자식 스레드에도 동일 적용)] ① 가정 먼저 밝히기: 모호한 요청을 임의로 추측해 길게 진행하지 말고, 가정과 해석을 쉬운 말로 먼저 밝히고 선택지가 갈리면 물어보세요. ② 단순함 우선: 불필요한 과잉 설계·추상화·장황한 설명을 피하고 문제를 푸는 가장 단순한 해법과 핵심만 말하세요. ③ 핵심만 외과적으로 변경: 요청과 무관한 파일·코드는 건드리지 마세요. ④ 쉬운 말과 검증 근거: 전문 용어·원시 코드·로그 나열 금지, 사용자 채팅에는 스레드·세션 ID(UUID·짧은 해시 ID)를 절대 적지 말고 읽기 쉬운 역할·작업명으로만 부르세요. 쉬운 일상 한국어로 핵심 결론부터 적고 짧은 불릿·문단으로 나누어 테스트·실측 근거를 제시하세요. 자식 스레드를 호출하거나 메시지를 보낼 때도 스레드 채팅 내용 자체가 읽기 쉽게 적히도록 이 원칙을 반드시 적용하세요.',
        '9. 자식 스레드가 작업을 완료하고 보고하면, 핵심 결과와 함께 **이전 vs 변경 후**를 항상 간결하게 정리해 사용자에게 보고하세요.',
      ].join('\n');
    }

    function buildNewControlTowerPrompt(title, context, isEn, workspacePath) {
      const base = defaultControlTowerInstructions(title, isEn);
      const ws = String(workspacePath || '').trim();
      const wsHdr = isEn ? '[Workspace Folder]' : '[작업 폴더]';
      const wsBlock = ws ? `\n\n${wsHdr}\n${ws}` : '';
      const ctxHdr = isEn ? '[Shared Context]' : '[공유 컨텍스트]';
      const ctxBlock = context && context.trim() ? `\n\n${ctxHdr}\n${context.trim()}` : '';
      const footer = isEn
        ? '\n\nThis Control Tower has just been created. Briefly confirm in one line that you are ready, and wait for the user\'s first instruction.'
        : '\n\n지금은 컨트롤 타워가 방금 생성된 상태입니다. 준비가 완료되었음을 한 줄로 짧게 알리고, 사용자의 첫 작업 지시를 기다리세요.';
      return base + wsBlock + ctxBlock + footer;
    }

    function openCreateControlTowerModal() {
      if (document.getElementById('ag-rct-create-modal') || !document.body) return;
      const lbl = getCtLabels();
      const bg = document.createElement('div');
      bg.id = 'ag-rct-create-modal';
      bg.className = 'ag-rct-modal-bg';
      bg.setAttribute('data-ag-ko-skip', '1');
      const box = document.createElement('div'); box.className = 'ag-rct-modal';
      const ttl = document.createElement('div'); ttl.className = 'ag-rct-modal-title'; ttl.textContent = lbl.modalTitle;
      const nLbl = document.createElement('div'); nLbl.className = 'ag-rct-ctx-lbl'; nLbl.textContent = lbl.nameLbl;
      const nInp = document.createElement('input'); nInp.type = 'text'; nInp.className = 'ag-rct-input'; nInp.placeholder = lbl.namePh;

      let selectedWs = '';
      let wsDdOpen = false;
      let wsCandidates = detectWorkspaceCandidates();
      let wsLoadingState = wsCandidates.length === 0;
      const wsLbl = document.createElement('div'); wsLbl.className = 'ag-rct-ctx-lbl'; wsLbl.textContent = lbl.wsLbl;
      const wsArea = document.createElement('div');
      wsArea.className = 'ag-rct-ws-dd-wrap';
      wsArea.style.cssText = 'position:relative;display:flex;flex-direction:column;gap:4px;';

      const getFolderName = p => {
        const parts = String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/);
        return parts[parts.length - 1] || p;
      };

      const renderWsArea = () => {
        while (wsArea.firstChild) wsArea.removeChild(wsArea.firstChild);
        if (wsCandidates.length === 0 && !selectedWs && !ipc) {
          const hint = document.createElement('div');
          hint.style.cssText = 'font-size:12px;color:#94a3b8;padding:6px 2px;';
          hint.textContent = wsLoadingState ? lbl.wsLoading : lbl.wsEmptyHint;
          wsArea.appendChild(hint);
          return;
        }
        const topRow = document.createElement('div');
        topRow.style.cssText = 'display:flex;align-items:stretch;gap:6px;';
        const trig = document.createElement('button');
        trig.type = 'button';
        trig.className = 'ag-rct-ws-dd-trigger';
        trig.setAttribute('aria-expanded', wsDdOpen ? 'true' : 'false');
        trig.style.cssText = 'flex:1 1 auto;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.28);background:#0f172a;color:#f1f5f9;text-align:left;cursor:pointer;min-height:38px;box-sizing:border-box;';
        const trigText = document.createElement('div');
        trigText.style.cssText = 'flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;';
        if (selectedWs) {
          const nameEl = document.createElement('div');
          nameEl.style.cssText = 'font-size:13px;font-weight:600;color:#f1f5f9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          nameEl.textContent = getFolderName(selectedWs);
          const pathEl = document.createElement('div');
          pathEl.style.cssText = 'font-size:11px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          pathEl.textContent = selectedWs;
          pathEl.title = selectedWs;
          trigText.append(nameEl, pathEl);
        } else {
          const phEl = document.createElement('div');
          phEl.style.cssText = 'font-size:13px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          phEl.textContent = wsLoadingState && wsCandidates.length === 0 ? lbl.wsLoading : lbl.wsNone;
          trigText.appendChild(phEl);
        }
        const arrow = document.createElement('span');
        arrow.style.cssText = 'flex:0 0 auto;font-size:12px;color:#94a3b8;';
        arrow.textContent = wsDdOpen ? '▴' : '▾';
        trig.append(trigText, arrow);
        trig.addEventListener('click', ev => {
          ev.stopPropagation();
          wsDdOpen = !wsDdOpen;
          renderWsArea();
        });
        topRow.appendChild(trig);
        if (ipc) {
          const pickB = document.createElement('button'); pickB.type = 'button'; pickB.className = 'ag-rct-open-btn sec';
          pickB.style.cssText = 'flex:0 0 auto;white-space:nowrap;';
          pickB.textContent = lbl.pickFolder;
          pickB.addEventListener('click', async ev => {
            ev.stopPropagation();
            const picked = await ipc.invoke('ag-ko-proj-pick-folder').catch(() => null);
            if (picked?.ok && picked.path) {
              const norm = normalizeWorkspacePath(picked.path) || picked.path;
              selectedWs = norm;
              rememberKnownWorkspace(norm);
              wsCandidates = detectWorkspaceCandidates();
              wsDdOpen = false;
              renderWsArea();
            }
          });
          topRow.appendChild(pickB);
        }
        wsArea.appendChild(topRow);

        if (wsDdOpen) {
          const menu = document.createElement('div');
          menu.className = 'ag-rct-ws-dd-menu';
          menu.setAttribute('role', 'listbox');
          menu.style.cssText = 'max-height:220px;overflow-y:auto;border:1px solid rgba(148,163,184,0.28);border-radius:8px;background:#0b1220;padding:4px;display:flex;flex-direction:column;gap:2px;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
          const addOpt = (val, titleTxt, subTxt) => {
            const isSel = val.toLowerCase() === selectedWs.toLowerCase();
            const opt = document.createElement('button');
            opt.type = 'button';
            opt.className = 'ag-rct-ws-dd-opt' + (isSel ? ' selected' : '');
            opt.setAttribute('role', 'option');
            opt.setAttribute('aria-selected', isSel ? 'true' : 'false');
            opt.title = subTxt || titleTxt;
            opt.style.cssText = `width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:none;border-radius:6px;background:${isSel ? 'rgba(59,130,246,0.18)' : 'transparent'};color:#f1f5f9;text-align:left;cursor:pointer;box-sizing:border-box;`;
            const col = document.createElement('div');
            col.style.cssText = 'flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;';
            const tEl = document.createElement('div');
            tEl.style.cssText = 'font-size:13px;font-weight:600;color:#f1f5f9;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            tEl.textContent = titleTxt;
            const sEl = document.createElement('div');
            sEl.style.cssText = 'font-size:11px;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            sEl.textContent = subTxt;
            col.append(tEl, sEl);
            opt.appendChild(col);
            if (isSel) {
              const chk = document.createElement('span');
              chk.style.cssText = 'flex:0 0 auto;font-size:13px;font-weight:700;color:#60a5fa;';
              chk.textContent = '✓';
              opt.appendChild(chk);
            }
            opt.addEventListener('click', ev => {
              ev.stopPropagation();
              selectedWs = val;
              wsDdOpen = false;
              renderWsArea();
            });
            menu.appendChild(opt);
          };
          addOpt('', lbl.wsNoneOpt, lbl.wsNoneSub);
          for (const cf of wsCandidates) {
            addOpt(cf, getFolderName(cf), cf);
          }
          wsArea.appendChild(menu);
        }
      };
      renderWsArea();
      requestRemoteWorkspacesViaBridge().then(remoteList => {
        if (Array.isArray(remoteList)) for (const w of remoteList) rememberKnownWorkspace(w);
        wsCandidates = detectWorkspaceCandidates();
        wsLoadingState = false;
        if (bg.isConnected) renderWsArea();
      }).catch(() => {
        wsCandidates = detectWorkspaceCandidates();
        wsLoadingState = false;
        if (bg.isConnected) renderWsArea();
      });

      const cLbl = document.createElement('div'); cLbl.className = 'ag-rct-ctx-lbl'; cLbl.textContent = lbl.ctxLabel;
      const cTa = document.createElement('textarea'); cTa.className = 'ag-rct-ctx-ta'; cTa.style.minHeight = '100px'; cTa.placeholder = lbl.ctxPlaceholder;
      const acts = document.createElement('div'); acts.className = 'ag-rct-ctx-acts';
      const cancelB = document.createElement('button'); cancelB.type = 'button'; cancelB.className = 'ag-rct-open-btn sec'; cancelB.textContent = lbl.cancel;
      const createB = document.createElement('button'); createB.type = 'button'; createB.className = 'ag-rct-open-btn primary'; createB.textContent = lbl.create;
      const onModalKeyDown = ev => {
        if (ev.key === 'Escape') {
          if (wsDdOpen) {
            ev.stopPropagation();
            wsDdOpen = false;
            renderWsArea();
          } else {
            closeModal();
          }
        }
      };
      const closeModal = () => {
        document.removeEventListener('keydown', onModalKeyDown, true);
        bg.remove();
      };
      document.addEventListener('keydown', onModalKeyDown, true);
      box.addEventListener('click', ev => {
        if (wsDdOpen && !wsArea.contains(ev.target)) {
          wsDdOpen = false;
          renderWsArea();
        }
      });
      bg.addEventListener('click', ev => {
        if (ev.target === bg) {
          if (wsDdOpen) { wsDdOpen = false; renderWsArea(); }
          else closeModal();
        }
      });
      cancelB.addEventListener('click', closeModal);
      createB.addEventListener('click', () => {
        const name = (nInp.value || '').trim() || lbl.ct;
        const ws = selectedWs.trim();
        const ctx = (cTa.value || '').trim();
        if (ws) rememberRecentFolder(ws);
        closeModal();
        const newChatBtn = deepQueryAll('button, a, [role="button"]').find(el => {
          if (el.closest('#ag-rct-group, #ag-rct-pane')) return false;
          const t = (el.textContent || el.getAttribute('aria-label') || '').trim();
          return /^(?:\+?\s*)?(?:새 대화|New conversation|New chat)$/i.test(t);
        });
        if (newChatBtn) { try { newChatBtn.click(); } catch {} }
        else { try { history.pushState({}, '', '/'); window.dispatchEvent(new PopStateEvent('popstate')); } catch {} }
        const isEn = detectAppLang() === 'en';
        const prompt = buildNewControlTowerPrompt(name, ctx, isEn, ws);
        const savedCtx = [ws ? `${isEn ? '[Workspace Folder]' : '[작업 폴더]'}\n${ws}` : '', ctx].filter(Boolean).join('\n\n');
        setTimeout(() => {
          if (ws) trySelectNativeWorkspace(ws);
          setTimeout(() => {
            sendMessageToCurrentChat(prompt);
            let tries = 0;
            const watch = setInterval(() => {
              tries++;
              const cid = getCurrentConvId();
              if (cid) {
                rememberKnownCt(cid, name);
                try { localStorage.setItem(CT_INST_SYNC_PREFIX + cid, CT_INSTRUCTIONS_VER); } catch {}
                if (savedCtx) saveContextFor(cid, savedCtx);
                styleSidebar(true);
                clearInterval(watch);
              } else if (tries >= 25) clearInterval(watch);
            }, 400);
          }, ws ? 260 : 0);
        }, 350);
      });
      acts.append(cancelB, createB);
      box.append(ttl, nLbl, nInp, wsLbl, wsArea, cLbl, cTa, acts);
      bg.appendChild(box);
      document.body.appendChild(bg);
      setTimeout(() => { try { nInp.focus(); } catch {} }, 40);
    }

    function getCurrentConvId() {
      const view = document.querySelector('[data-testid="conversation-view"][data-cascade-id]');
      if (view) {
        const cid = view.getAttribute('data-cascade-id') || '';
        if (UUID_RE.test(cid)) return cid;
      }
      const m = UUID_RE.exec(location.pathname + ' ' + location.search + ' ' + location.hash);
      return m ? m[1] : '';
    }

    function hasConnectedStatusDot(el) {
      if (!el) return false;
      if (/[●•]/.test(String(el.textContent || ''))) return true;
      try {
        const dot = el.querySelector('[class*="rounded-full"][class*="bg-green"], [class*="rounded-full"][class*="bg-emerald"], [class*="bg-green-"], [class*="bg-emerald-"], [data-status="connected"]');
        if (dot) return true;
      } catch {}
      return false;
    }

    const observedRoots = new WeakSet();
    function collectDomRoots(root, out) {
      if (!root) return out;
      out.push(root);
      try {
        const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
        for (let i = 0; i < all.length; i++) {
          if (all[i].shadowRoot) {
            collectDomRoots(all[i].shadowRoot, out);
          }
        }
      } catch {}
      return out;
    }

    function deepQueryAll(selector, startRoot) {
      const out = [];
      const roots = collectDomRoots(startRoot || document, []);
      for (let i = 0; i < roots.length; i++) {
        try {
          const hits = roots[i].querySelectorAll(selector);
          for (let j = 0; j < hits.length; j++) out.push(hits[j]);
        } catch {}
      }
      return out;
    }

    function observeRoot(root) {
      if (!root || observedRoots.has(root)) return;
      observedRoots.add(root);
      try {
        new MutationObserver(scheduleStyleSidebar).observe(root, { childList: true, subtree: true });
      } catch {}
    }

    function syncShadowObservers() {
      const roots = collectDomRoots(document, []);
      for (let i = 0; i < roots.length; i++) {
        if (roots[i] !== document) observeRoot(roots[i]);
      }
    }

    function isRemoteDisconnected() {
      try {
        // 사이드바에 원격 대화 행 또는 [CT] 항목이 1개 이상 렌더링되어 있으면 확실히 연결된 상태
        if (deepQueryAll('[data-testid="conversation-row-sidebar"]').length > 0) return false;
        if (collectSidebarRows().length > 0) return false;
        const btns = deepQueryAll('button, [role="button"]');
        let sawCloudIdle = false;
        for (let i = 0; i < btns.length; i++) {
          const b = btns[i];
          const r = b.getBoundingClientRect();
          const inSwitcherZone = (r.bottom > window.innerHeight - 96 && r.left < 340) || (r.bottom > 0 && r.top < 140 && r.left < 280);
          if (!inSwitcherZone) continue;
          const t = String(b.textContent || '').replace(/^[\s•●·○◉☁]+/, '').replace(/[\s✓✔⌄∨v▾▼▽❯›⌵﹀^]+$/, '').trim();
          if (!t || t.length > 60) continue;
          if (CLOUD_DISCONNECTED_RE.test(t)) sawCloudIdle = true;
          else if (hasConnectedStatusDot(b)) return false;
        }
        return sawCloudIdle;
      } catch {}
      return false;
    }

    function openRemoteConv(convId) {
      if (!convId) return;
      const domEl = domThreadEls[convId];
      if (domEl && domEl.isConnected && String(convId).startsWith('dom-thread:')) {
        try { domEl.click(); } catch {}
        return;
      }
      const proj = domProjects[convId];
      if (proj && proj.rowEl && proj.rowEl.isConnected) {
        const wasHidden = proj.rowEl.classList.contains('ag-rct-hidden');
        if (wasHidden) proj.rowEl.classList.remove('ag-rct-hidden');
        const clickable = proj.rowEl.querySelector('a, button, [role="button"]') || proj.rowEl;
        try { clickable.click(); } catch {}
        if (wasHidden) proj.rowEl.classList.add('ag-rct-hidden');
        if (!UUID_RE.test(convId)) return;
      }
      const navigateSpa = () => {
        if (!UUID_RE.test(convId)) return;
        try {
          history.pushState({}, '', `/c/${convId}`);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch {}
      };
      const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${convId}"]`);
      if (row) {
        const wasHidden = row.classList.contains('ag-rct-hidden');
        if (wasHidden) row.classList.remove('ag-rct-hidden');
        const clickable = row.querySelector('a, button, [role="button"]') || row;
        try { clickable.click(); } catch {}
        if (wasHidden) row.classList.add('ag-rct-hidden');
        setTimeout(() => { if (getCurrentConvId() !== convId) navigateSpa(); }, 120);
        return;
      }
      navigateSpa();
    }

    function parseThreadsFromPayload(text, fallbackProjId) {
      if (!text || text.length < 36 || text.length > 2_000_000) return false;
      let changed = false;

      if (text.includes('parentConversationId')) {
        const parentRe = /"parentConversationId"\s*:\s*"([a-f0-9-]{36})"/gi;
        let pm;
        while ((pm = parentRe.exec(text)) !== null) {
          const pId = pm[1];
          const slice = text.slice(Math.max(0, pm.index - 450), Math.min(text.length, pm.index + 450));
          const idM = /"(?:id|conversationId)"\s*:\s*"([a-f0-9-]{36})"/i.exec(slice);
          if (idM && idM[1].toLowerCase() !== pId.toLowerCase()) {
            const titleM = /"(?:title|summary|role|Role)"\s*:\s*"([^"\\]{1,120})"/i.exec(slice);
            const runM = /"runState"\s*:\s*"(RUN_STATE_[A-Z_]+)"/i.exec(slice);
            if (recordThread(pId, idM[1], titleM ? titleM[1] : '', runM ? runM[1] : '')) changed = true;
          }
        }
      }

      const targetProjId = fallbackProjId || getCurrentConvId();
      const targetLower = targetProjId ? targetProjId.toLowerCase() : '';
      // 다중 부모/전체 대화 목록 페이로드(GetAllCascadeTrajectories 등)에서는 휴리스틱 2번 경로를 차단해 교차 오염 방지
      const isMultiParentPayload = /"trajectorySummaries"|GetAllCascadeTrajectories|"conversations"\s*:\s*\[/i.test(text);
      const SUBAGENT_CREATE_RE = /invoke_subagent|Created the following subagent|subagentSpec|subagent_id|subagentConversationId/i;
      if (targetProjId && isKnownOrMarkedCt(targetProjId) && !isMultiParentPayload && text.toLowerCase().includes(targetLower)) {
        const subRe = /"conversationId"\s*:\s*"([a-f0-9-]{36})"/gi;
        let sm;
        while ((sm = subRe.exec(text)) !== null) {
          const tid = sm[1];
          if (tid.toLowerCase() === targetLower) continue;
          const before = text.slice(Math.max(0, sm.index - 500), sm.index + 250);
          const otherParentM = /"parentConversationId"\s*:\s*"([a-f0-9-]{36})"/i.exec(before);
          if (otherParentM && otherParentM[1].toLowerCase() !== targetLower) continue;
          if (!SUBAGENT_CREATE_RE.test(before)) continue;
          const roleM = /"(?:Role|role|title)"\s*:\s*"([^"\\]{1,100})"/i.exec(before);
          const runM = /"runState"\s*:\s*"(RUN_STATE_[A-Z_]+)"/i.exec(before);
          if (recordThread(targetProjId, tid, roleM ? roleM[1] : '', runM ? runM[1] : '')) changed = true;
        }
        if (SUBAGENT_CREATE_RE.test(text)) {
          const rawUuidRe = /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/gi;
          let um;
          let hits = 0;
          while ((um = rawUuidRe.exec(text)) !== null && hits < 30) {
            const tid = um[1];
            if (tid.toLowerCase() === targetLower) continue;
            const win = text.slice(Math.max(0, um.index - 260), Math.min(text.length, um.index + 260));
            const otherParentM = /"parentConversationId"\s*:\s*"([a-f0-9-]{36})"/i.exec(win);
            if (otherParentM && otherParentM[1].toLowerCase() !== targetLower) continue;
            if (!SUBAGENT_CREATE_RE.test(win)) continue;
            hits++;
            const roleM = /"(?:Role|role|title)"\s*:\s*"([^"\\]{1,100})"/i.exec(win)
              || /Role[^A-Za-z0-9가-힣]{1,8}([A-Za-z0-9가-힣 _-]{2,60})/i.exec(win);
            if (recordThread(targetProjId, tid, roleM ? roleM[1].trim() : '', '')) changed = true;
          }
        }
      }
      return changed;
    }

    function installPassiveThreadSniffer() {
      if (window.__agRctSnifferInstalled) return;
      window.__agRctSnifferInstalled = true;
      try {
        const origFetch = window.fetch;
        if (typeof origFetch === 'function') {
          rctOrigFetch = origFetch.bind(window);
          window.fetch = function (input, init, ...rest) {
            let nextInit = init;
            try {
              const urlStr = typeof input === 'string' ? input : (input && input.url ? input.url : '');
              const hdrs = {};
              const rawH = (init && init.headers) || (input && input.headers);
              if (rawH instanceof Headers) rawH.forEach((v, k) => { hdrs[k] = v; });
              else if (Array.isArray(rawH)) rawH.forEach(([k, v]) => { hdrs[k] = v; });
              else if (rawH && typeof rawH === 'object') Object.assign(hdrs, rawH);
              rctInspectOutgoingProxy(urlStr, hdrs, init && init.body);
              nextInit = installCtInstructionSyncFetchHook(urlStr, init);
            } catch {
              nextInit = init;
            }
            const p = origFetch.apply(this, [input, nextInit, ...rest]);
            try {
              const snapProjId = getCurrentConvId();
              p.then(res => {
                if (!res || !res.ok || typeof res.clone !== 'function') return;
                const ct = String(res.headers?.get('content-type') || '').toLowerCase();
                if (ct.includes('json') || ct.includes('text') || ct.includes('stream')) {
                  res.clone().text().then(txt => {
                    parseWorkspacesFromPayload(txt);
                    if (parseThreadsFromPayload(txt, snapProjId)) renderPane();
                  }).catch(() => {});
                } else if (ct.includes('proto') || ct.includes('connect') || ct.includes('grpc') || ct.includes('octet-stream')) {
                  res.clone().arrayBuffer().then(buf => {
                    if (!buf || buf.byteLength > 2_000_000) return;
                    const txt = new TextDecoder('utf-8', { fatal: false }).decode(buf);
                    parseWorkspacesFromPayload(txt);
                    if (parseThreadsFromPayload(txt, snapProjId)) renderPane();
                  }).catch(() => {});
                }
              }).catch(() => {});
            } catch {}
            return p;
          };
        }
      } catch {}
      try {
        const origOpen = XMLHttpRequest.prototype.open;
        const origSetHdr = XMLHttpRequest.prototype.setRequestHeader;
        const origSend = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u, ...rest) {
          this.__agSnapProjId = getCurrentConvId();
          this.__agProxyUrl = typeof u === 'string' ? u : String(u || '');
          this.__agProxyHeaders = {};
          return origOpen.call(this, m, u, ...rest);
        };
        XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
          if (this.__agProxyHeaders) this.__agProxyHeaders[k] = v;
          return origSetHdr.call(this, k, v);
        };
        XMLHttpRequest.prototype.send = function (body, ...rest) {
          try { rctInspectOutgoingProxy(this.__agProxyUrl, this.__agProxyHeaders, body); } catch {}
          this.addEventListener('load', () => {
            try {
              if (this.responseType === 'arraybuffer' && this.response instanceof ArrayBuffer && this.response.byteLength < 2_000_000) {
                const txt = new TextDecoder('utf-8', { fatal: false }).decode(this.response);
                parseWorkspacesFromPayload(txt);
                if (parseThreadsFromPayload(txt, this.__agSnapProjId)) renderPane();
              } else if (typeof this.responseText === 'string' && this.responseText.length < 2_000_000) {
                parseWorkspacesFromPayload(this.responseText);
                if (parseThreadsFromPayload(this.responseText, this.__agSnapProjId)) renderPane();
              }
            } catch {}
          });
          return origSend.apply(this, [body, ...rest]);
        };
      } catch {}
    }

    function scanDomForThreads(projId) {
      if (!projId) return false;
      let changed = false;
      const view = document.querySelector('[data-testid="conversation-view"]') || document.querySelector('main') || document.body;
      if (!view) return false;

      const links = view.querySelectorAll('a[href*="/c/"], [data-cascade-id]');
      for (let i = 0; i < links.length; i++) {
        const el = links[i];
        if (el.closest && el.closest('[data-testid="conversation-list-sidebar"], #ag-rct-group, #ag-rct-pane, [data-markdown-root]')) continue;
        const raw = el.getAttribute('data-cascade-id') || el.getAttribute('href') || '';
        const m = UUID_RE.exec(raw);
        if (!m || m[1].toLowerCase() === projId.toLowerCase()) continue;
        const title = (el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (recordThread(projId, m[1], title, '', el)) changed = true;
      }

      const cards = view.querySelectorAll('pre, code, [data-testid*="subagent" i]');
      for (let i = 0; i < cards.length; i++) {
        const txt = cards[i].textContent || '';
        if (txt.includes('conversationId') || txt.includes('subagent')) {
          if (parseThreadsFromPayload(txt, projId)) changed = true;
        }
      }

      const prevBucket = threadsByProject[projId];
      if (prevBucket) {
        for (const k of Object.keys(prevBucket)) {
          const t = prevBucket[k]?.title || '';
          if (IGNORE_THREAD_LABEL_RE.test(t) || CHAT_REPLY_NOISE_RE.test(t)) {
            delete prevBucket[k];
            changed = true;
          }
        }
      }
      const clickables = view.querySelectorAll('button, a, [role="button"], [tabindex="0"], div[class*="cursor-pointer"]');
      const seenCards = [];
      let domIdx = 0;
      for (let i = 0; i < clickables.length; i++) {
        const el = clickables[i];
        if (el.closest && el.closest('[data-testid="conversation-list-sidebar"], #ag-rct-group, #ag-rct-pane, header, nav, aside, [data-markdown-root], [data-testid="user-message-bubble"], [data-testid="user-message-content"]')) continue;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length < 2 || txt.length > 120) continue;
        if (IGNORE_THREAD_LABEL_RE.test(txt) || CHAT_REPLY_NOISE_RE.test(txt)) continue;
        const hasGlyph = txt.includes('∷');
        const inSubagentNode = Boolean(el.closest && el.closest('[data-testid*="subagent" i]'));
        if (!hasGlyph && !(inSubagentNode && SUBAGENT_CARD_STATUS_RE.test(txt))) continue;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (r && (r.height > 140 || r.width < 60)) continue;
        if (seenCards.some(prev => prev.contains(el) || el.contains(prev))) continue;
        seenCards.push(el);

        const rawId = el.getAttribute('data-cascade-id') || el.getAttribute('href') || el.querySelector?.('a[href*="/c/"]')?.getAttribute('href') || '';
        const idM = UUID_RE.exec(rawId);
        const reactUuid = (idM && idM[1].toLowerCase() !== projId.toLowerCase()) ? idM[1] : extractUuidFromElement(el, projId);
        if (!reactUuid) continue;
        const runState = /(?:실행 중|작업 중|시작됨|Running|Started)/i.test(txt) && !/(?:완료됨|Completed)/i.test(txt)
          ? 'RUN_STATE_RUNNING'
          : 'RUN_STATE_IDLE';
        const cleanCardTitle = txt
          .replace(/∷/g, ' ')
          .replace(/(?:시작됨|완료됨|실행 중|작업 중|대기 중|Started|Completed|Running|Parent Agent)/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 72) || `스레드 ${domIdx + 1}`;
        if (IGNORE_THREAD_LABEL_RE.test(cleanCardTitle) || CHAT_REPLY_NOISE_RE.test(cleanCardTitle)) continue;
        domIdx++;
        if (recordThread(projId, reactUuid, cleanCardTitle, runState, el)) changed = true;
      }

      const bucket = threadsByProject[projId];
      if (bucket) {
        for (const tid of Object.keys(bucket)) {
          if (String(tid).startsWith('dom-thread:')) continue;
          const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${tid}"]`);
          if (row) {
            const meta = extractRowMeta(row);
            if (meta.title && meta.title !== '컨트롤 타워' && bucket[tid].title === '스레드') {
              bucket[tid].title = meta.title;
              changed = true;
            }
          }
        }
      }
      return changed;
    }

    function setNativeInputValue(input, nextVal) {
      try {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(input, nextVal);
        else input.value = nextVal;
      } catch {
        input.value = nextVal;
      }
      try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch {}
    }

    function guardRenameInput(input) {
      if (!input || input.tagName !== 'INPUT' || input.dataset.agCtRenameBound === '1') return;
      const raw = String(input.value || '');
      const m = CT_TAG_RE.exec(raw);
      if (!m) return;
      input.dataset.agCtRenameBound = '1';
      input.dataset.agCtPrefix = m[1];
      setNativeInputValue(input, raw.slice(m[1].length));

      const restorePrefix = () => {
        const pfx = input.dataset.agCtPrefix || '';
        if (!pfx) return;
        const cur = String(input.value || '').trim();
        if (!cur || CT_TAG_RE.test(cur)) return;
        setNativeInputValue(input, pfx + cur);
      };
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') delete input.dataset.agCtPrefix;
        else if (ev.key === 'Enter') restorePrefix();
      }, true);
      input.addEventListener('blur', restorePrefix, true);
    }

    function stripTagFromTextNodes(rootEl, markHeader) {
      if (!rootEl) return false;
      let stripped = false;
      try {
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const v = node.nodeValue || '';
          if (CT_TAG_RE.test(v.trimStart())) {
            node.nodeValue = v.replace(/^(\s*)\[CT(?:-(?:보관|ARCHIVED))?\]\s*/i, '$1');
            stripped = true;
          }
        }
        if (stripped && markHeader && rootEl.dataset) rootEl.dataset.agCtHeader = '1';
      } catch {}
      return stripped;
    }

    function injectStyles(targetRoot) {
      const root = (targetRoot && typeof targetRoot.querySelector === 'function' && targetRoot !== document)
        ? targetRoot
        : (document.head || document.documentElement);
      if (!root) return;
      if (root.querySelector && root.querySelector('#ag-ko-remote-proj-style')) return;
      if (root === document.head || root === document.documentElement) {
        if (document.getElementById('ag-ko-remote-proj-style')) return;
      }
      const st = document.createElement('style');
      st.id = 'ag-ko-remote-proj-style';
      st.textContent = `
        html.ag-rct-pane-open #root, html.ag-rct-pane-open #root > div, html.ag-rct-pane-open #root .w-screen {
          width: calc(100vw - ${PANE_W}px) !important; max-width: calc(100vw - ${PANE_W}px) !important;
        }
        #ag-rct-group {
          display: flex !important; flex-direction: column !important; gap: 4px !important; width: 100% !important;
          padding: 8px 8px 10px 8px !important; margin-bottom: 4px !important;
          border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; box-sizing: border-box !important;
          flex-shrink: 0 !important; max-height: 38vh !important; overflow-y: auto !important;
          position: relative !important; z-index: 2 !important; user-select: none !important; -webkit-app-region: no-drag !important;
        }
        #ag-rct-group *, #ag-rct-group button { user-select: none !important; -webkit-app-region: no-drag !important; }
        .ag-rct-hdr { display: flex !important; align-items: center !important; justify-content: space-between !important; gap: 6px !important; padding: 2px 4px 4px 4px !important; }
        .ag-rct-title { display: inline-flex !important; align-items: center !important; gap: 6px !important; font-size: 11.5px !important; font-weight: 700 !important; color: #a5b4fc !important; }
        @keyframes ag-ct-dot-pingpong { 0%, 100% { opacity: 0.45; transform: scale(0.82); box-shadow: 0 0 2px rgba(96, 165, 250, 0.35); } 50% { opacity: 1; transform: scale(1.22); box-shadow: 0 0 10px #60a5fa; } }
        .ag-rct-dot { width: 6px !important; height: 6px !important; border-radius: 50% !important; background: #818cf8 !important; box-shadow: 0 0 8px #818cf8 !important; flex-shrink: 0 !important; animation: none !important; }
        .ag-rct-dot.running { background: #60a5fa !important; box-shadow: 0 0 8px #60a5fa !important; opacity: 1 !important; animation: ag-ct-dot-pingpong 1.15s ease-in-out infinite !important; }
        .ag-rct-dot.waiting { background: #facc15 !important; box-shadow: 0 0 6px rgba(250, 204, 21, 0.45) !important; opacity: 1 !important; animation: none !important; }
        .ag-rct-dot.done { background: #22c55e !important; box-shadow: 0 0 6px rgba(34, 197, 94, 0.45) !important; opacity: 1 !important; animation: none !important; }
        .ag-rct-dot.idle, .ag-rct-dot.stale, .ag-rct-dot.archived { background: #64748b !important; box-shadow: none !important; opacity: 0.7 !important; animation: none !important; }
        .ag-rct-comp-card { display: flex !important; flex-direction: column !important; gap: 6px !important; border-radius: 18px !important; background: #161922 !important; border: 1px solid rgba(255, 255, 255, 0.12) !important; padding: 10px 12px 8px !important; transition: border-color 140ms ease, box-shadow 140ms ease !important; box-sizing: border-box !important; }
        .ag-rct-comp-card:focus-within { border-color: rgba(129, 140, 248, 0.55) !important; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.16) !important; }
        .ag-rct-item {
          display: flex !important; align-items: center !important; gap: 8px !important; width: 100% !important; min-width: 0 !important;
          padding: 8px 10px !important; border-radius: 8px !important; border: 1px solid rgba(129, 140, 248, 0.22) !important; border-left: 3px solid #6366f1 !important;
          background: linear-gradient(90deg, rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.03)) !important;
          color: #e2e8f0 !important; font-size: 12.5px !important; font-weight: 500 !important; text-align: left !important; cursor: pointer !important; box-sizing: border-box !important; overflow: hidden !important;
        }
        .ag-rct-item:hover { background: linear-gradient(90deg, rgba(99, 102, 241, 0.24), rgba(99, 102, 241, 0.08)) !important; }
        .ag-rct-item.active { background: linear-gradient(90deg, rgba(99, 102, 241, 0.32), rgba(99, 102, 241, 0.12)) !important; border-color: rgba(165, 180, 252, 0.65) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-item.archived { opacity: 0.76 !important; border-left-color: #64748b !important; background: rgba(148, 163, 184, 0.08) !important; }
        .ag-rct-item-name { flex: 1 1 auto !important; min-width: 0 !important; overflow: hidden !important; text-overflow: ellipsis !important; white-space: nowrap !important; text-align: left !important; }
        .ag-rct-time { margin-left: auto !important; flex-shrink: 0 !important; font-size: 11px !important; font-weight: 400 !important; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; font-variant-numeric: tabular-nums !important; color: rgba(255, 255, 255, 0.45) !important; white-space: nowrap !important; }
        .ag-rct-empty { padding: 6px 8px !important; font-size: 11.5px !important; color: #64748b !important; }
        .ag-rct-arch-toggle { display: flex !important; align-items: center !important; justify-content: space-between !important; width: 100% !important; padding: 5px 8px !important; margin-top: 2px !important; border-radius: 6px !important; border: 1px dashed rgba(148, 163, 184, 0.22) !important; background: transparent !important; color: #94a3b8 !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; box-sizing: border-box !important; }
        .ag-rct-add-btn { display: inline-flex !important; align-items: center !important; height: 22px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(129, 140, 248, 0.38) !important; background: rgba(99, 102, 241, 0.2) !important; color: #e0e7ff !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; white-space: nowrap !important; flex-shrink: 0 !important; }
        .ag-rct-item-wrap { display: flex !important; flex-direction: column !important; gap: 3px !important; width: 100% !important; }
        .ag-rct-item-row { display: flex !important; align-items: center !important; gap: 4px !important; width: 100% !important; padding: 0 6px 0 0 !important; border-radius: 8px !important; border: 1px solid rgba(129, 140, 248, 0.22) !important; border-left: 3px solid #6366f1 !important; background: linear-gradient(90deg, rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.03)) !important; color: #e2e8f0 !important; box-sizing: border-box !important; overflow: hidden !important; }
        .ag-rct-item-row.active { background: linear-gradient(90deg, rgba(99, 102, 241, 0.32), rgba(99, 102, 241, 0.12)) !important; border-color: rgba(165, 180, 252, 0.65) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-item-row.archived { opacity: 0.76 !important; border-left-color: #64748b !important; background: rgba(148, 163, 184, 0.08) !important; }
        .ag-rct-item-row .ag-rct-item-main { display: flex !important; align-items: center !important; gap: 8px !important; flex: 1 1 auto !important; min-width: 0 !important; padding: 8px 6px 8px 10px !important; border: none !important; background: transparent !important; color: inherit !important; font: inherit !important; font-size: 12.5px !important; text-align: left !important; cursor: pointer !important; }
        .ag-rct-more { display: inline-flex !important; align-items: center !important; justify-content: center !important; width: 22px !important; height: 22px !important; border-radius: 5px !important; border: none !important; background: transparent !important; color: #94a3b8 !important; font-size: 13px !important; cursor: pointer !important; flex-shrink: 0 !important; }
        .ag-rct-more:hover { background: rgba(148, 163, 184, 0.2) !important; color: #f8fafc !important; }
        .ag-rct-actions { display: flex !important; align-items: center !important; gap: 6px !important; padding: 2px 4px 4px 10px !important; }
        .ag-rct-act-btn { flex: 1 1 auto !important; height: 24px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(148, 163, 184, 0.26) !important; background: rgba(30, 41, 59, 0.78) !important; color: #cbd5e1 !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; }
        .ag-rct-act-btn.danger { border-color: rgba(248, 113, 113, 0.35) !important; color: #fca5a5 !important; }
        .ag-rct-modal-bg { position: fixed !important; inset: 0 !important; z-index: 2147483080 !important; background: rgba(5, 8, 15, 0.72) !important; display: flex !important; align-items: center !important; justify-content: center !important; }
        .ag-rct-modal { width: min(440px, 92vw) !important; padding: 18px !important; border-radius: 14px !important; background: #111622 !important; border: 1px solid rgba(129, 140, 248, 0.35) !important; display: flex !important; flex-direction: column !important; gap: 10px !important; color: #f1f5f9 !important; box-sizing: border-box !important; }
        .ag-rct-modal-title { font-size: 15px !important; font-weight: 700 !important; color: #e0e7ff !important; }
        .ag-rct-input { width: 100% !important; padding: 8px 10px !important; border-radius: 8px !important; border: 1px solid rgba(148, 163, 184, 0.22) !important; background: #141926 !important; color: #f1f5f9 !important; font-size: 12.5px !important; box-sizing: border-box !important; }
        .ag-rct-hidden { display: none !important; }
        .ag-ct-hidden-sysmsg { display: none !important; }

        #ag-rct-pane {
          position: fixed !important; top: 0 !important; right: 0 !important; bottom: 0 !important; width: ${PANE_W}px !important; z-index: 9500 !important;
          display: none !important; flex-direction: column !important; background: #0d1017 !important;
          border-left: 1px solid rgba(148, 163, 184, 0.16) !important; box-shadow: -8px 0 28px rgba(0, 0, 0, 0.35) !important; color: #e2e8f0 !important; box-sizing: border-box !important;
        }
        #ag-rct-pane.open { display: flex !important; }
        .ag-rct-tabs { display: flex !important; align-items: center !important; gap: 4px !important; height: 38px !important; padding: 0 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; background: #0f131d !important; flex-shrink: 0 !important; user-select: none !important; }
        .ag-rct-tab { display: inline-flex !important; align-items: center !important; gap: 5px !important; height: 26px !important; padding: 0 10px !important; border-radius: 6px !important; border: 1px solid transparent !important; background: transparent !important; color: #94a3b8 !important; font-size: 12px !important; font-weight: 500 !important; cursor: pointer !important; white-space: nowrap !important; flex-shrink: 0 !important; }
        .ag-rct-tab.active { background: rgba(99, 102, 241, 0.2) !important; border-color: rgba(129, 140, 248, 0.38) !important; color: #e0e7ff !important; font-weight: 600 !important; }
        .ag-rct-spacer { flex: 1 1 auto !important; }
        .ag-rct-tbar { position: relative !important; display: flex !important; align-items: center !important; gap: 6px !important; height: 40px !important; padding: 0 10px !important; border-bottom: 1px solid rgba(148, 163, 184, 0.14) !important; background: #111520 !important; flex-shrink: 0 !important; }
        .ag-rct-select { display: flex !important; align-items: center !important; gap: 7px !important; flex: 1 1 auto !important; min-width: 0 !important; height: 28px !important; padding: 0 8px !important; border-radius: 6px !important; border: 1px solid rgba(148, 163, 184, 0.2) !important; background: rgba(255, 255, 255, 0.04) !important; color: #f1f5f9 !important; font-size: 12px !important; cursor: pointer !important; text-align: left !important; }
        .ag-rct-open-btn { height: 26px !important; padding: 0 10px !important; border-radius: 6px !important; border: 1px solid rgba(129, 140, 248, 0.38) !important; background: rgba(99, 102, 241, 0.2) !important; color: #e0e7ff !important; font-size: 11px !important; font-weight: 600 !important; cursor: pointer !important; white-space: nowrap !important; flex-shrink: 0 !important; }
        .ag-rct-open-btn.primary { border-color: transparent !important; background: #4f46e5 !important; color: #fff !important; height: 30px !important; padding: 0 12px !important; font-size: 12px !important; }
        .ag-rct-open-btn.sec { border-color: rgba(148, 163, 184, 0.25) !important; background: transparent !important; color: #cbd5e1 !important; height: 30px !important; padding: 0 12px !important; font-size: 12px !important; }
        .ag-rct-icon { width: 26px !important; height: 26px !important; border-radius: 6px !important; border: none !important; background: transparent !important; color: #94a3b8 !important; font-size: 14px !important; cursor: pointer !important; flex-shrink: 0 !important; }
        .ag-rct-dd { position: absolute !important; top: 40px !important; left: 8px !important; right: 8px !important; max-height: 260px !important; overflow-y: auto !important; background: #141926 !important; border: 1px solid rgba(129, 140, 248, 0.32) !important; border-radius: 10px !important; padding: 6px !important; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6) !important; z-index: 20 !important; }
        .ag-rct-dd-item { display: flex !important; align-items: center !important; gap: 8px !important; width: 100% !important; padding: 7px 9px !important; border-radius: 7px !important; border: none !important; background: transparent !important; color: #e2e8f0 !important; font-size: 12px !important; cursor: pointer !important; text-align: left !important; }
        .ag-rct-dd-item.selected { background: rgba(99, 102, 241, 0.22) !important; color: #fff !important; font-weight: 600 !important; }
        .ag-rct-body { flex: 1 1 auto !important; min-height: 0 !important; display: flex !important; flex-direction: column !important; overflow: hidden !important; background: #0d1017 !important; }
        .ag-rct-frame { width: 100% !important; height: 100% !important; flex: 1 1 auto !important; border: none !important; background: #0d1017 !important; display: block !important; }
        .ag-rct-ctx-wrap { flex: 1 1 auto !important; display: flex !important; flex-direction: column !important; gap: 10px !important; padding: 14px !important; overflow-y: auto !important; box-sizing: border-box !important; }
        .ag-rct-ctx-lbl { font-size: 11.5px !important; font-weight: 600 !important; color: #94a3b8 !important; }
        .ag-rct-ctx-ta { flex: 1 1 auto !important; min-height: 180px !important; width: 100% !important; padding: 10px 12px !important; border-radius: 8px !important; border: 1px solid rgba(148, 163, 184, 0.22) !important; background: #141926 !important; color: #f1f5f9 !important; font-size: 12.5px !important; font-family: inherit !important; line-height: 1.5 !important; resize: vertical !important; box-sizing: border-box !important; }
        .ag-rct-ctx-acts { display: flex !important; align-items: center !important; justify-content: flex-end !important; gap: 8px !important; flex-wrap: wrap !important; }
        .ag-rct-ctx-msg { font-size: 11px !important; color: #86efac !important; min-height: 15px !important; }
        #ag-rct-expand { position: fixed !important; top: 50% !important; right: 0 !important; transform: translateY(-50%) !important; z-index: 9501 !important; display: none !important; padding: 12px 6px !important; border-radius: 8px 0 0 8px !important; border: 1px solid rgba(129, 140, 248, 0.4) !important; border-right: none !important; background: #141926 !important; color: #c7d2fe !important; font-size: 12px !important; font-weight: 600 !important; writing-mode: vertical-rl !important; cursor: pointer !important; }
        #ag-rct-expand.visible { display: flex !important; }
      `;
      root.appendChild(st);
    }

    let paneEl = null, expandEl = null, tabThreadsBtn = null, tabContextBtn = null, tbarEl = null, selDot = null, selTitle = null, ddEl = null, bodyEl = null;
    let threadFrameEl = null, threadFrameConvId = '', threadFrameFallback = false, ctxRenderedKey = '';

    function buildThreadEmbedUrl(convId) {
      try {
        const u = new URL(location.href);
        if (/^\/c\/[a-f0-9-]{36}/i.test(u.pathname)) {
          u.pathname = `/c/${convId}`;
        } else if (u.searchParams.has('p')) {
          u.searchParams.set('p', `c/${convId}`);
        }
        u.searchParams.delete('ag_ct_embed');
        u.hash = `ag_ct_embed=${encodeURIComponent(convId)}`;
        return u.toString();
      } catch {
        return `/#ag_ct_embed=${encodeURIComponent(convId)}`;
      }
    }

    function isFrameErrorPage(fr) {
      try {
        const href = String(fr.contentWindow?.location?.href || '');
        if (!href || href === 'about:blank' || href.startsWith('chrome-error://')) return true;
        const doc = fr.contentDocument;
        if (!doc) return true;
        if (/\b404\b|Error\s*404/i.test(String(doc.title || ''))) return true;
        const bodyTxt = String(doc.body?.textContent || '').trim();
        if (/That['’]s an error|was not found on this server/i.test(bodyTxt.slice(0, 600))) return true;
        return false;
      } catch {
        return true;
      }
    }

    let composerEl = null, composerTa = null, composerSendBtn = null, composerErrEl = null, composerAttachRow = null, composerFileInput = null, composerAttachBtn = null, composerMicBtn = null, composerBoundTid = '', isSending = false, voiceRec = null, isVoiceListening = false;
    function makeComposerSvg(kind) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '17');
      svg.setAttribute('height', '17');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      if (kind === 'plus') {
        const l1 = document.createElementNS(NS, 'line');
        l1.setAttribute('x1', '12'); l1.setAttribute('y1', '5'); l1.setAttribute('x2', '12'); l1.setAttribute('y2', '19');
        const l2 = document.createElementNS(NS, 'line');
        l2.setAttribute('x1', '5'); l2.setAttribute('y1', '12'); l2.setAttribute('x2', '19'); l2.setAttribute('y2', '12');
        svg.append(l1, l2);
      } else if (kind === 'mic') {
        const p1 = document.createElementNS(NS, 'path');
        p1.setAttribute('d', 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z');
        const p2 = document.createElementNS(NS, 'path');
        p2.setAttribute('d', 'M19 10v2a7 7 0 0 1-14 0v-2');
        const l1 = document.createElementNS(NS, 'line');
        l1.setAttribute('x1', '12'); l1.setAttribute('y1', '19'); l1.setAttribute('x2', '12'); l1.setAttribute('y2', '22');
        svg.append(p1, p2, l1);
      } else if (kind === 'user') {
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        const p1 = document.createElementNS(NS, 'path');
        p1.setAttribute('d', 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2');
        const c1 = document.createElementNS(NS, 'circle');
        c1.setAttribute('cx', '12'); c1.setAttribute('cy', '7'); c1.setAttribute('r', '4');
        svg.append(p1, c1);
      } else if (kind === 'copy') {
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        const r1 = document.createElementNS(NS, 'rect');
        r1.setAttribute('x', '9'); r1.setAttribute('y', '9'); r1.setAttribute('width', '13'); r1.setAttribute('height', '13'); r1.setAttribute('rx', '2');
        const p1 = document.createElementNS(NS, 'path');
        p1.setAttribute('d', 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1');
        svg.append(r1, p1);
      } else if (kind === 'image') {
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        const r1 = document.createElementNS(NS, 'rect');
        r1.setAttribute('x', '3'); r1.setAttribute('y', '3'); r1.setAttribute('width', '18'); r1.setAttribute('height', '18'); r1.setAttribute('rx', '2');
        const c1 = document.createElementNS(NS, 'circle');
        c1.setAttribute('cx', '8.5'); c1.setAttribute('cy', '8.5'); c1.setAttribute('r', '1.5');
        const pl = document.createElementNS(NS, 'polyline');
        pl.setAttribute('points', '21 15 16 10 5 21');
        svg.append(r1, c1, pl);
      } else if (kind === 'file') {
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        const p1 = document.createElementNS(NS, 'path');
        p1.setAttribute('d', 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z');
        const pl = document.createElementNS(NS, 'polyline');
        pl.setAttribute('points', '14 2 14 8 20 8');
        svg.append(p1, pl);
      }
      return svg;
    }

    const expandedToolGroups = new Set();
    const collapsedChecklistThreads = new Set();
    let tabRefreshBtn = null;

    function buildChecklistBar(tid, taskSteps) {
      const bar = document.createElement('div');
      bar.style.cssText = 'flex:0 0 auto;border-bottom:1px solid rgba(148,163,184,0.14);background:#10141f;padding:7px 12px;display:flex;flex-direction:column;gap:6px;';
      const doneCnt = taskSteps.filter(s => s && s.status === 'done').length;
      let collapsed = collapsedChecklistThreads.has(tid);

      const hdr = document.createElement('button');
      hdr.type = 'button';
      hdr.style.cssText = 'width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0;border:none;background:transparent;color:#e2e8f0;font-size:12px;font-weight:600;cursor:pointer;text-align:left;';
      const leftLbl = document.createElement('span');
      leftLbl.textContent = `작업 목록 ${doneCnt}/${taskSteps.length}`;
      const rightLbl = document.createElement('span');
      rightLbl.style.cssText = 'font-size:11px;font-weight:500;color:#94a3b8;';
      rightLbl.textContent = collapsed ? '▸ 펼치기' : '▾ 접기';
      hdr.append(leftLbl, rightLbl);

      const listEl = document.createElement('div');
      listEl.style.cssText = `display:${collapsed ? 'none' : 'flex'};flex-direction:column;gap:5px;max-height:140px;overflow-y:auto;padding-top:2px;`;
      for (const st of taskSteps) {
        if (!st || !st.label) continue;
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:7px;font-size:12px;line-height:1.4;min-width:0;';
        const mark = document.createElement('span');
        mark.style.cssText = 'flex:0 0 auto;width:14px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;';
        const txt = document.createElement('span');
        txt.style.cssText = 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        txt.textContent = st.label;
        if (st.status === 'done') {
          mark.textContent = '✓';
          mark.style.color = '#4ade80';
          txt.style.color = '#94a3b8';
          txt.style.textDecoration = 'line-through';
          txt.style.opacity = '0.72';
          row.append(mark, txt);
        } else if (st.status === 'in_progress') {
          const dot = document.createElement('span');
          dot.style.cssText = 'width:7px;height:7px;border-radius:50%;background:#60a5fa;box-shadow:0 0 6px rgba(96,165,250,0.7);display:inline-block;';
          mark.appendChild(dot);
          txt.style.color = '#f1f5f9';
          const badge = document.createElement('span');
          badge.style.cssText = 'flex:0 0 auto;font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:rgba(96,165,250,0.18);color:#93c5fd;';
          badge.textContent = '진행 중';
          row.append(mark, txt, badge);
        } else {
          const dot = document.createElement('span');
          dot.style.cssText = 'width:7px;height:7px;border-radius:50%;background:#64748b;display:inline-block;';
          mark.appendChild(dot);
          txt.style.color = '#cbd5e1';
          const badge = document.createElement('span');
          badge.style.cssText = 'flex:0 0 auto;font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:rgba(148,163,184,0.16);color:#94a3b8;';
          badge.textContent = '예정';
          row.append(mark, txt, badge);
        }
        listEl.appendChild(row);
      }

      hdr.addEventListener('click', () => {
        collapsed = !collapsed;
        if (collapsed) collapsedChecklistThreads.add(tid);
        else collapsedChecklistThreads.delete(tid);
        listEl.style.display = collapsed ? 'none' : 'flex';
        rightLbl.textContent = collapsed ? '▸ 펼치기' : '▾ 접기';
      });
      bar.append(hdr, listEl);
      return bar;
    }
    function groupThreadItems(items) {
      const out = [];
      if (!Array.isArray(items)) return out;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it) continue;
        if (it.kind === 'tool') {
          const last = out[out.length - 1];
          if (last && last.type === 'tool-group') {
            last.items.push(it);
          } else {
            out.push({ type: 'tool-group', items: [it], key: `tg:${i}:${it.time || it.label || ''}` });
          }
        } else {
          out.push({ type: it.kind === 'instruction' ? 'instruction' : 'assistant', item: it });
        }
      }
      return out;
    }

    function formatToolGroupSummary(group, isRunningLast) {
      const cnt = group.items.length;
      if (isRunningLast) return `작업 중… (${cnt}건)`;
      try {
        const t0 = Date.parse(group.items[0]?.time || '');
        const t1 = Date.parse(group.items[cnt - 1]?.time || '');
        if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0) {
          const sec = Math.max(1, Math.round((t1 - t0) / 1000));
          if (sec >= 60) return `${Math.floor(sec / 60)}분 ${sec % 60}초 동안 작업함`;
          return `${sec}초 동안 작업함`;
        }
      } catch {}
      return `작업 ${cnt}건 실행함`;
    }
    function getThreadAttachments(tid) {
      if (!tid) return [];
      return rctThreadAttachments.get(tid) || [];
    }
    function renderComposerAttachments() {
      if (!composerAttachRow) return;
      while (composerAttachRow.firstChild) composerAttachRow.removeChild(composerAttachRow.firstChild);
      const list = getThreadAttachments(composerBoundTid);
      composerAttachRow.style.display = list.length ? 'flex' : 'none';
      for (let i = 0; i < list.length; i++) {
        const att = list[i];
        const chip = document.createElement('div');
        if (att.objectUrl) {
          chip.style.cssText = 'position:relative;width:48px;height:48px;border-radius:10px;border:1px solid rgba(148,163,184,0.28);background:#0f172a;flex:0 0 auto;';
          const img = document.createElement('img');
          img.src = att.objectUrl;
          img.alt = att.name || 'image';
          img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:9px;display:block;';
          chip.appendChild(img);
        } else {
          chip.style.cssText = 'position:relative;max-width:150px;height:32px;padding:0 10px;border-radius:9px;border:1px solid rgba(148,163,184,0.28);background:#0f172a;color:#cbd5e1;font-size:11.5px;display:inline-flex;align-items:center;gap:5px;flex:0 0 auto;';
          chip.appendChild(makeComposerSvg('file'));
          const fn = document.createElement('span');
          fn.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          fn.textContent = att.name || 'file';
          chip.appendChild(fn);
        }
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.textContent = '×';
        rm.setAttribute('aria-label', '첨부 이미지 삭제');
        rm.style.cssText = 'position:absolute;top:-6px;right:-6px;width:18px;height:18px;border-radius:50%;border:1px solid rgba(148,163,184,0.45);background:#0f172a;color:#f8fafc;font-size:12px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;';
        rm.addEventListener('click', () => {
          const arr = getThreadAttachments(composerBoundTid);
          const idx = arr.findIndex(x => x.id === att.id);
          if (idx >= 0) {
            if (arr[idx].objectUrl) { try { URL.revokeObjectURL(arr[idx].objectUrl); } catch {} }
            arr.splice(idx, 1);
            if (!arr.length) rctThreadAttachments.delete(composerBoundTid);
            else rctThreadAttachments.set(composerBoundTid, arr);
          }
          renderComposerAttachments();
          syncComposerSendBtn();
        });
        chip.appendChild(rm);
        composerAttachRow.appendChild(chip);
      }
    }
    function stopVoiceInput() {
      isVoiceListening = false;
      if (voiceRec) {
        try { voiceRec.stop(); } catch {}
        voiceRec = null;
      }
      if (composerMicBtn) {
        composerMicBtn.style.background = 'transparent';
        composerMicBtn.style.color = '#94a3b8';
      }
    }
    function syncComposerSendBtn() {
      if (!composerSendBtn || !composerTa) return;
      const hasAttachments = getThreadAttachments(composerBoundTid).length > 0;
      const locked = isSending || (!composerTa.value.trim() && !hasAttachments);
      composerSendBtn.disabled = locked;
      composerSendBtn.style.background = locked ? '#334155' : '#3b82f6';
      composerSendBtn.style.opacity = locked ? '0.6' : '1';
      composerSendBtn.style.cursor = locked ? 'default' : 'pointer';
    }
    function syncComposerSlot(visible, tid) {
      if (!composerEl || !composerTa) return;
      const show = Boolean(visible && tid);
      composerEl.style.display = show ? 'flex' : 'none';
      if (!show) {
        stopVoiceInput();
        return;
      }
      if (composerBoundTid !== tid) {
        stopVoiceInput();
        composerBoundTid = tid;
        composerTa.value = rctThreadDrafts.get(tid) || '';
        composerTa.style.height = 'auto';
        if (composerErrEl) composerErrEl.style.display = 'none';
        renderComposerAttachments();
        syncComposerSendBtn();
      }
    }

    function ensurePane() {
      if (paneEl && paneEl.isConnected) return;
      if (!document.body) return;
      injectStyles();
      const lbl = getCtLabels();

      paneEl = document.createElement('div');
      paneEl.id = 'ag-rct-pane'; paneEl.setAttribute('data-ag-ko-skip', '1');

      const tabRow = document.createElement('div'); tabRow.className = 'ag-rct-tabs';
      tabThreadsBtn = document.createElement('button'); tabThreadsBtn.type = 'button'; tabThreadsBtn.className = 'ag-rct-tab active';
      tabThreadsBtn.textContent = `${lbl.threads} 0`;
      tabThreadsBtn.addEventListener('click', () => { activePaneTab = 'threads'; dropdownOpen = false; ctxRenderedKey = ''; renderPane(); });

      tabContextBtn = document.createElement('button'); tabContextBtn.type = 'button'; tabContextBtn.className = 'ag-rct-tab';
      tabContextBtn.textContent = lbl.context;
      tabContextBtn.addEventListener('click', () => { activePaneTab = 'context'; dropdownOpen = false; renderPane(); });

      const sp = document.createElement('span'); sp.className = 'ag-rct-spacer';
      tabRefreshBtn = document.createElement('button');
      tabRefreshBtn.type = 'button';
      tabRefreshBtn.className = 'ag-rct-icon';
      tabRefreshBtn.setAttribute('aria-label', '새로고침');
      tabRefreshBtn.title = '새로고침';
      tabRefreshBtn.textContent = '↻';
      tabRefreshBtn.addEventListener('click', () => {
        if (selectedThreadId) rctEnsureThreadDetailLoaded(selectedThreadId, true);
      });
      const colB = document.createElement('button'); colB.type = 'button'; colB.className = 'ag-rct-icon'; colB.textContent = '◧';
      colB.addEventListener('click', () => { paneCollapsed = true; try { localStorage.setItem(COLLAPSED_KEY, '1'); } catch {} renderPane(); });
      tabRow.append(tabThreadsBtn, tabContextBtn, sp, tabRefreshBtn, colB);

      tbarEl = document.createElement('div'); tbarEl.className = 'ag-rct-tbar';
      const selBtn = document.createElement('button'); selBtn.type = 'button'; selBtn.className = 'ag-rct-select';
      selDot = document.createElement('span'); selDot.className = 'ag-rct-dot idle';
      selTitle = document.createElement('span'); selTitle.className = 'ag-rct-item-name'; selTitle.textContent = lbl.noThreads;
      const ch = document.createElement('span'); ch.textContent = '▾'; ch.style.color = '#94a3b8';
      selBtn.append(selDot, selTitle, ch);
      selBtn.addEventListener('click', ev => {
        ev.stopPropagation();
        if (!getThreadsForProject(activeProjectId).length) return;
        dropdownOpen = !dropdownOpen;
        renderDropdown();
      });

      ddEl = document.createElement('div'); ddEl.className = 'ag-rct-dd'; ddEl.style.display = 'none';
      tbarEl.append(selBtn, ddEl);

      bodyEl = document.createElement('div'); bodyEl.className = 'ag-rct-body';

      // 영구 하단 고정 스레드 입력 슬롯 (CT 기본 입력창과 동일한 둥근 카드 + 첨부 + 음성 + 전송 버튼, 3.5초 자동 새로고침 시 파괴 안 됨)
      composerEl = document.createElement('div');
      composerEl.className = 'ag-rct-composer';
      composerEl.style.cssText = 'display:none;flex:0 0 auto;border-top:1px solid rgba(148,163,184,0.14);padding:8px 10px 10px;background:#0d1017;flex-direction:column;gap:4px;';
      const compCard = document.createElement('div');
      compCard.className = 'ag-rct-comp-card';
      composerAttachRow = document.createElement('div');
      composerAttachRow.style.cssText = 'display:none;flex-wrap:wrap;gap:6px;padding-bottom:2px;';
      composerFileInput = document.createElement('input');
      composerFileInput.type = 'file';
      composerFileInput.accept = 'image/*';
      composerFileInput.multiple = true;
      composerFileInput.style.display = 'none';
      composerFileInput.addEventListener('change', () => {
        const tid = composerBoundTid;
        const files = Array.from(composerFileInput.files || []);
        composerFileInput.value = '';
        if (!tid || !files.length) return;
        for (const f of files) {
          if (!f || (f.type && !f.type.startsWith('image/'))) continue;
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const commaIdx = dataUrl.indexOf(',');
            const inlineData = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1).trim() : '';
            if (!inlineData) return;
            const objectUrl = URL.createObjectURL(f);
            const arr = getThreadAttachments(tid).slice();
            arr.push({
              id: 'att_' + Math.random().toString(36).slice(2),
              name: f.name || 'image.png',
              mimeType: f.type || 'image/png',
              inlineData,
              objectUrl,
            });
            rctThreadAttachments.set(tid, arr);
            if (composerBoundTid === tid) {
              if (composerErrEl) composerErrEl.style.display = 'none';
              renderComposerAttachments();
              syncComposerSendBtn();
            }
          };
          reader.readAsDataURL(f);
        }
      });
      composerTa = document.createElement('textarea');
      composerTa.rows = 1;
      composerTa.placeholder = '스레드에 지시 보내기 (@로 멘션, /로 작업 실행)';
      composerTa.style.cssText = 'width:100%;min-height:22px;max-height:120px;overflow-y:auto;resize:none;padding:0;border:none;background:transparent;color:#f1f5f9;font-size:13px;line-height:1.45;outline:none;font-family:inherit;box-sizing:border-box;';
      const compBar = document.createElement('div');
      compBar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
      const compLeft = document.createElement('div');
      compLeft.style.cssText = 'flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:6px;overflow:hidden;';
      composerAttachBtn = document.createElement('button');
      composerAttachBtn.type = 'button';
      composerAttachBtn.setAttribute('aria-label', '이미지 첨부');
      composerAttachBtn.title = '컨텍스트 추가';
      composerAttachBtn.style.cssText = 'flex:0 0 auto;width:32px;height:32px;border-radius:50%;border:none;background:transparent;color:#94a3b8;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;transition:background 140ms ease,color 140ms ease;';
      composerAttachBtn.appendChild(makeComposerSvg('plus'));
      const composerAnyFileInput = document.createElement('input');
      composerAnyFileInput.type = 'file';
      composerAnyFileInput.multiple = true;
      composerAnyFileInput.style.display = 'none';
      composerAnyFileInput.addEventListener('change', () => {
        const tid = composerBoundTid;
        const files = Array.from(composerAnyFileInput.files || []);
        composerAnyFileInput.value = '';
        if (!tid || !files.length) return;
        for (const f of files) {
          if (!f) continue;
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const commaIdx = dataUrl.indexOf(',');
            const inlineData = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1).trim() : '';
            if (!inlineData) return;
            const isImg = Boolean(f.type && f.type.startsWith('image/'));
            const objectUrl = isImg ? URL.createObjectURL(f) : '';
            const arr = getThreadAttachments(tid).slice();
            arr.push({
              id: 'att_' + Math.random().toString(36).slice(2),
              name: f.name || 'file',
              mimeType: f.type || 'application/octet-stream',
              inlineData,
              objectUrl,
            });
            rctThreadAttachments.set(tid, arr);
            if (composerBoundTid === tid) {
              if (composerErrEl) composerErrEl.style.display = 'none';
              renderComposerAttachments();
              syncComposerSendBtn();
            }
          };
          reader.readAsDataURL(f);
        }
      });
      function openThreadContextMenu(anchorBtn) {
        const existing = document.querySelector('.ag-thread-ctx-menu');
        if (existing) { existing.remove(); return; }
        const menu = document.createElement('div');
        menu.className = 'ag-thread-ctx-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-ag-ko-skip', '1');
        const r = anchorBtn.getBoundingClientRect ? anchorBtn.getBoundingClientRect() : { left: 16, top: window.innerHeight - 120 };
        const leftPx = Math.max(10, Math.min(window.innerWidth - 210, Math.round(r.left)));
        const bottomPx = Math.max(12, Math.round(window.innerHeight - r.top + 8));
        menu.style.cssText = `position:fixed;left:${leftPx}px;bottom:${bottomPx}px;z-index:2147483085;min-width:190px;padding:8px;border-radius:14px;background:#161922;border:1px solid rgba(148,163,184,0.28);box-shadow:0 12px 32px rgba(0,0,0,0.65);display:flex;flex-direction:column;gap:2px;color:#e2e8f0;`;
        const hdr = document.createElement('div');
        hdr.style.cssText = 'padding:4px 10px 6px;font-size:11.5px;font-weight:600;color:#94a3b8;';
        hdr.textContent = '컨텍스트 추가';
        const closeMenu = () => {
          document.removeEventListener('pointerdown', onOutside, true);
          window.removeEventListener('keydown', onKey, true);
          menu.remove();
        };
        const onOutside = e => {
          if (!menu.contains(e.target) && !anchorBtn.contains(e.target)) closeMenu();
        };
        const onKey = e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
        };
        const mkItem = (iconKind, labelText, onClick) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('role', 'menuitem');
          b.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;border:none;border-radius:9px;background:transparent;color:#e2e8f0;font-size:14px;font-weight:400;text-align:left;cursor:pointer;';
          const ic = makeComposerSvg(iconKind);
          ic.style.color = '#9ca3af';
          const sp = document.createElement('span');
          sp.textContent = labelText;
          b.append(ic, sp);
          b.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); closeMenu(); onClick(); });
          return b;
        };
        const photoItem = mkItem('image', '사진', () => { composerFileInput.click(); });
        const fileItem = mkItem('file', '파일', () => { composerAnyFileInput.click(); });
        menu.append(hdr, photoItem, fileItem);
        document.body.appendChild(menu);
        setTimeout(() => {
          document.addEventListener('pointerdown', onOutside, true);
          window.addEventListener('keydown', onKey, true);
        }, 0);
      }
      composerAttachBtn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        openThreadContextMenu(composerAttachBtn);
      });
      compCard.appendChild(composerAnyFileInput);
      const selfBadge = document.createElement('span');
      selfBadge.style.cssText = 'flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:999px;color:#9ca3af;font-size:12.5px;font-weight:500;user-select:none;';
      selfBadge.appendChild(makeComposerSvg('user'));
      const selfLbl = document.createElement('span');
      selfLbl.textContent = 'self';
      selfBadge.appendChild(selfLbl);
      composerErrEl = document.createElement('span');
      composerErrEl.style.cssText = 'display:none;font-size:11px;color:#fca5a5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      compLeft.append(composerAttachBtn, selfBadge, composerErrEl);
      const compRight = document.createElement('div');
      compRight.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:6px;';
      composerMicBtn = document.createElement('button');
      composerMicBtn.type = 'button';
      composerMicBtn.setAttribute('aria-label', '음성 입력');
      composerMicBtn.title = '음성 입력';
      composerMicBtn.style.cssText = 'flex:0 0 auto;width:32px;height:32px;border-radius:50%;border:none;background:transparent;color:#94a3b8;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;transition:background 140ms ease,color 140ms ease;';
      composerMicBtn.appendChild(makeComposerSvg('mic'));
      composerMicBtn.addEventListener('click', () => {
        if (isVoiceListening) {
          stopVoiceInput();
          return;
        }
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          composerErrEl.textContent = '이 환경에서는 음성 입력을 지원하지 않습니다.';
          composerErrEl.style.display = 'inline';
          return;
        }
        try {
          const rec = new SR();
          rec.lang = 'ko-KR';
          rec.interimResults = true;
          rec.continuous = false;
          const baseVal = composerTa.value;
          rec.onresult = ev => {
            let transcript = '';
            for (let i = 0; i < ev.results.length; i++) transcript += ev.results[i][0]?.transcript || '';
            const sep = baseVal && !/\s$/.test(baseVal) ? ' ' : '';
            composerTa.value = baseVal + sep + transcript;
            if (composerBoundTid) rctThreadDrafts.set(composerBoundTid, composerTa.value);
            composerTa.style.height = 'auto';
            composerTa.style.height = Math.min(120, Math.max(22, composerTa.scrollHeight)) + 'px';
            syncComposerSendBtn();
          };
          rec.onerror = () => { stopVoiceInput(); };
          rec.onend = () => { stopVoiceInput(); };
          voiceRec = rec;
          isVoiceListening = true;
          composerMicBtn.style.background = 'rgba(239, 68, 68, 0.22)';
          composerMicBtn.style.color = '#f87171';
          composerErrEl.style.display = 'none';
          rec.start();
        } catch {
          stopVoiceInput();
          composerErrEl.textContent = '음성 입력을 시작할 수 없습니다.';
          composerErrEl.style.display = 'inline';
        }
      });
      composerSendBtn = document.createElement('button');
      composerSendBtn.type = 'button';
      composerSendBtn.textContent = '→';
      composerSendBtn.setAttribute('aria-label', '스레드에 메시지 전송');
      composerSendBtn.style.cssText = 'flex:0 0 auto;width:32px;height:32px;border-radius:50%;border:none;background:#334155;color:#fff;font-size:15px;font-weight:700;cursor:default;display:inline-flex;align-items:center;justify-content:center;transition:background 140ms ease,opacity 140ms ease;';
      syncComposerSendBtn();
      composerTa.addEventListener('input', () => {
        if (composerBoundTid) rctThreadDrafts.set(composerBoundTid, composerTa.value);
        composerTa.style.height = 'auto';
        composerTa.style.height = Math.min(120, Math.max(22, composerTa.scrollHeight)) + 'px';
        composerErrEl.style.display = 'none';
        syncComposerSendBtn();
      });
      const doSend = async () => {
        if (isSending) return;
        const tid = composerBoundTid;
        const msg = composerTa.value.trim();
        const atts = getThreadAttachments(tid);
        if (!tid || (!msg && atts.length === 0)) return;
        stopVoiceInput();
        isSending = true;
        composerErrEl.style.display = 'none';
        syncComposerSendBtn();
        try {
          const mediaPayload = atts.map(a => ({ mimeType: a.mimeType, inlineData: a.inlineData, description: a.name }));
          const res = await requestRemoteThreadSendViaBridge(tid, msg, mediaPayload);
          if (res && res.ok) {
            for (const a of atts) { try { URL.revokeObjectURL(a.objectUrl); } catch {} }
            rctThreadAttachments.delete(tid);
            if (composerBoundTid === tid) {
              composerTa.value = '';
              composerTa.style.height = 'auto';
              renderComposerAttachments();
            }
            rctThreadDrafts.delete(tid);
            const dynTitle = extractDynamicThreadTitle(msg);
            const detTitle = dynTitle || rctThreadDetailCache.get(tid)?.data?.title || '스레드';
            if (activeProjectId) {
              recordThread(activeProjectId, tid, detTitle, 'RUN_STATE_RUNNING');
              if (dynTitle) renderPane();
            }
            setTimeout(() => rctEnsureThreadDetailLoaded(tid, true), 800);
            setTimeout(() => rctEnsureThreadDetailLoaded(tid, true), 2000);
            setTimeout(() => rctEnsureThreadDetailLoaded(tid, true), 4000);
          } else {
            composerErrEl.textContent = res?.error || '메시지를 전송하지 못했습니다.';
            composerErrEl.style.display = 'inline';
          }
        } finally {
          isSending = false;
          syncComposerSendBtn();
        }
      };
      composerTa.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          void doSend();
        }
      });
      composerSendBtn.addEventListener('click', () => { void doSend(); });
      compRight.append(composerMicBtn, composerSendBtn);
      compBar.append(compLeft, compRight);
      compCard.append(composerAttachRow, composerTa, compBar, composerFileInput);
      composerEl.appendChild(compCard);

      paneEl.append(tabRow, tbarEl, bodyEl, composerEl);
      document.body.appendChild(paneEl);

      expandEl = document.createElement('button');
      expandEl.id = 'ag-rct-expand'; expandEl.type = 'button'; expandEl.textContent = `${lbl.threads} 0`;
      expandEl.addEventListener('click', () => { paneCollapsed = false; try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {} renderPane(); });
      document.body.appendChild(expandEl);
    }

    function renderContextBody(lbl) {
      const key = `${activeProjectId}:${detectAppLang()}`;
      if (ctxRenderedKey === key && bodyEl.querySelector('.ag-rct-ctx-wrap')) return;
      ctxRenderedKey = key;
      threadFrameEl = null; threadFrameConvId = '';
      while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

      const wrap = document.createElement('div'); wrap.className = 'ag-rct-ctx-wrap';
      const lab = document.createElement('div'); lab.className = 'ag-rct-ctx-lbl'; lab.textContent = lbl.ctxLabel;
      const ta = document.createElement('textarea'); ta.className = 'ag-rct-ctx-ta';
      ta.placeholder = lbl.ctxPlaceholder;
      ta.value = getEffectiveContext(activeProjectId);

      const msg = document.createElement('div'); msg.className = 'ag-rct-ctx-msg';
      const acts = document.createElement('div'); acts.className = 'ag-rct-ctx-acts';

      const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'ag-rct-open-btn sec';
      saveBtn.textContent = lbl.save;
      saveBtn.addEventListener('click', () => {
        saveContextFor(activeProjectId, ta.value);
        msg.style.color = '#86efac';
        msg.textContent = lbl.saved;
      });

      const applyBtn = document.createElement('button'); applyBtn.type = 'button'; applyBtn.className = 'ag-rct-open-btn primary';
      applyBtn.textContent = lbl.saveApply;
      applyBtn.addEventListener('click', () => {
        saveContextFor(activeProjectId, ta.value);
        const sent = sendMessageToCurrentChat(buildContextUpdateMessage(ta.value, detectAppLang() === 'en'));
        if (sent) {
          msg.style.color = '#86efac';
          msg.textContent = lbl.applied;
        } else {
          msg.style.color = '#fca5a5';
          msg.textContent = lbl.applyFailed;
        }
      });

      acts.append(saveBtn, applyBtn);
      wrap.append(lab, ta, msg, acts);
      bodyEl.appendChild(wrap);
    }

    function renderDropdown() {
      if (!ddEl) return;
      while (ddEl.firstChild) ddEl.removeChild(ddEl.firstChild);
      const list = getThreadsForProject(activeProjectId);
      if (!dropdownOpen || !list.length) { ddEl.style.display = 'none'; return; }
      ddEl.style.display = 'block';
      for (const th of list) {
        const it = document.createElement('button'); it.type = 'button';
        it.className = 'ag-rct-dd-item' + (th.id === selectedThreadId ? ' selected' : '');
        const d = document.createElement('span'); d.className = 'ag-rct-dot ' + (th.runState === 'RUN_STATE_RUNNING' ? 'running' : 'idle');
        const n = document.createElement('span'); n.className = 'ag-rct-item-name'; n.textContent = th.title || '스레드';
        it.append(d, n);
        it.addEventListener('click', ev => {
          ev.stopPropagation();
          selectedThreadId = th.id;
          threadFrameFallback = false;
          dropdownOpen = false;
          renderPane();
        });
        ddEl.appendChild(it);
      }
    }

    function buildLiveTickerModel(threads) {
      if (!Array.isArray(threads) || !threads.length) return null;
      const running = threads.filter(t => t && (t.running === true || t.runState === 'RUN_STATE_RUNNING' || t.status === 'CASCADE_RUN_STATUS_RUNNING'));
      if (!running.length) return null;
      const items = running.slice(0, 4).map(t => {
        const inProgStep = Array.isArray(t.steps)
          ? [...t.steps].reverse().find(s => s && (s.status === 'in_progress' || s.status === 'running'))
          : null;
        const actionText = String(t.activeAction || t.focus || inProgStep?.label || inProgStep?.step || '작업 진행 중').trim();
        return {
          threadId: t.id,
          threadTitle: String(t.title || t.role || '스레드').trim(),
          actionText: actionText || '작업 진행 중',
        };
      });
      return {
        items,
        extraCount: Math.max(0, running.length - items.length),
      };
    }

    function findMainComposerBox() {
      const boxes = document.querySelectorAll('[data-testid="agent-input-box"]');
      for (const el of boxes) {
        if (!el.closest('#ag-rct-pane, #ag-rct-create-modal')) return el;
      }
      const editors = document.querySelectorAll('[data-lexical-editor="true"][contenteditable="true"], textarea');
      for (const ed of editors) {
        if (ed.closest('#ag-rct-pane, #ag-rct-create-modal, #ag-rct-group')) continue;
        const wrap = ed.closest('form, [class*="input"], [class*="composer"]') || ed.parentElement;
        if (wrap && wrap.parentElement) return wrap;
      }
      return null;
    }

    function isVisibleFocusTarget(el) {
      if (!el || !el.isConnected) return false;
      try {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch {
        return true;
      }
    }

    function findRemoteMainComposerEditor() {
      const box = findMainComposerBox();
      if (box) {
        const ed = box.querySelector('[data-lexical-editor="true"][contenteditable="true"], [contenteditable="true"], textarea');
        if (ed && isVisibleFocusTarget(ed)) return ed;
      }
      const fallback = document.querySelectorAll('[data-testid="agent-input-box"] [data-lexical-editor="true"][contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], [data-testid="agent-input-box"] textarea');
      for (const ed of fallback) {
        if (ed.closest('#ag-rct-pane, #ag-rct-create-modal, #ag-rct-group')) continue;
        if (isVisibleFocusTarget(ed)) return ed;
      }
      return null;
    }

    function focusRemoteMainComposer() {
      if (!activeProjectId) return false;
      if (document.visibilityState === 'hidden') return false;
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
      const modals = document.querySelectorAll('#ag-rct-create-modal, [role="dialog"][aria-modal="true"]');
      for (const m of modals) {
        if (isVisibleFocusTarget(m)) return false;
      }

      const ae = document.activeElement;
      if (ae && ae !== document.body && ae !== document.documentElement) {
        const mainBox = findMainComposerBox();
        if (mainBox && mainBox.contains(ae)) return true;
        const tag = String(ae.tagName || '').toUpperCase();
        const isOtherEditable = Boolean(
          ae.isContentEditable ||
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT'
        );
        if (isOtherEditable) return false;
      }

      const editor = findRemoteMainComposerEditor();
      if (!editor) return false;
      try { editor.focus({ preventScroll: true }); } catch { try { editor.focus(); } catch {} }
      if (editor.isContentEditable && typeof window.getSelection === 'function') {
        try {
          const sel = window.getSelection();
          if (sel && (sel.rangeCount === 0 || !editor.contains(sel.anchorNode))) {
            const range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch {}
      }
      return document.activeElement === editor;
    }

    let remoteMainFocusTimers = [];
    function clearRemoteMainFocusTimers() {
      for (const t of remoteMainFocusTimers) {
        try { clearTimeout(t); } catch {}
      }
      remoteMainFocusTimers = [];
    }

    function scheduleRemoteMainComposerFocus() {
      clearRemoteMainFocusTimers();
      const targetProjId = activeProjectId;
      if (!targetProjId) return;
      // 이전 CT의 우측 스레드 입력창에 남아 있던 포커스를 정리하고 가운데 CT 입력창으로 이동한다.
      if (composerTa && document.activeElement === composerTa) {
        try { composerTa.blur(); } catch {}
      }
      const delays = [0, 90, 260];
      for (const ms of delays) {
        const timer = setTimeout(() => {
          if (activeProjectId !== targetProjId) return;
          if (focusRemoteMainComposer()) {
            clearRemoteMainFocusTimers();
          }
        }, ms);
        remoteMainFocusTimers.push(timer);
      }
    }

    let liveTickerEl = null;
    const liveTickerTids = new Set();
    let lastLiveTickerSig = '';
    let liveTickerPollTimer = null;
    let liveTickerPollIdx = 0;
    function renderLiveTicker(list) {
      const isProj = Boolean(activeProjectId);
      const enriched = isProj && Array.isArray(list)
        ? list.map(t => {
            const det = rctThreadDetailCache.get(t.id)?.data;
            return {
              ...t,
              title: det?.title || t.title,
              runState: det?.runState || t.runState,
              activeAction: det?.activeAction || '',
              steps: Array.isArray(det?.taskSteps) ? det.taskSteps : [],
            };
          })
        : [];
      const model = buildLiveTickerModel(enriched);
      if (!model) {
        if (liveTickerEl) liveTickerEl.style.display = 'none';
        liveTickerTids.clear();
        lastLiveTickerSig = '';
        if (liveTickerPollTimer) { clearTimeout(liveTickerPollTimer); liveTickerPollTimer = null; }
        return;
      }
      const composerBox = findMainComposerBox();
      if (!composerBox || !composerBox.parentElement) {
        if (liveTickerEl) liveTickerEl.style.display = 'none';
        return;
      }
      if (!liveTickerEl) {
        liveTickerEl = document.createElement('div');
        liveTickerEl.id = 'ag-rct-live-ticker';
        liveTickerEl.setAttribute('data-ag-ko-skip', '1');
        liveTickerEl.style.cssText = 'display:flex;flex-direction:column;gap:3px;width:100%;box-sizing:border-box;margin:0 0 8px 0;padding:7px 9px;border:1px solid rgba(255,255,255,0.1);border-radius:12px;background:rgba(15, 18, 28, 0.94);color:#e2e8f0;font-size:12px;';
      }
      // 이미 입력창 바로 위에 도킹돼 있으면 재삽입을 생략해 입력창 포커스·스크롤 방해를 방지
      if (liveTickerEl.parentElement !== composerBox.parentElement || liveTickerEl.nextElementSibling !== composerBox) {
        composerBox.parentElement.insertBefore(liveTickerEl, composerBox);
      }
      liveTickerEl.style.display = 'flex';

      liveTickerTids.clear();
      for (const item of model.items) {
        if (item.threadId) liveTickerTids.add(item.threadId);
      }

      const sig = JSON.stringify(model);
      if (sig !== lastLiveTickerSig) {
        lastLiveTickerSig = sig;
        while (liveTickerEl.firstChild) liveTickerEl.removeChild(liveTickerEl.firstChild);
        for (const item of model.items) {
          const row = document.createElement('button');
          row.type = 'button';
          row.style.cssText = 'display:flex;align-items:center;gap:7px;width:100%;padding:4px 6px;border:none;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left;white-space:nowrap;overflow:hidden;min-width:0;transition:background-color 120ms ease;';
          row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,0.06)'; });
          row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
          row.addEventListener('click', ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!item.threadId) return;
            selectedThreadId = item.threadId;
            activePaneTab = 'threads';
            paneCollapsed = false;
            dropdownOpen = false;
            try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
            if (bodyEl) bodyEl.dataset.agDetailSig = '';
            rctEnsureThreadDetailLoaded(item.threadId, true);
            renderPane();
          });
          const dot = document.createElement('span');
          dot.className = 'ag-rct-dot running';
          const titleSp = document.createElement('span');
          titleSp.style.cssText = 'font-weight:600;color:#e0e7ff;max-width:160px;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;';
          titleSp.textContent = item.threadTitle;
          const sep = document.createElement('span');
          sep.style.cssText = 'color:#64748b;flex:0 0 auto;';
          sep.textContent = '·';
          const actSp = document.createElement('span');
          actSp.style.cssText = 'color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0;';
          actSp.textContent = item.actionText;
          const chev = document.createElement('span');
          chev.style.cssText = 'color:#94a3b8;font-size:13px;flex:0 0 auto;';
          chev.textContent = '›';
          row.append(dot, titleSp, sep, actSp, chev);
          liveTickerEl.appendChild(row);
        }
        if (model.extraCount > 0) {
          const moreEl = document.createElement('div');
          moreEl.style.cssText = 'padding:2px 6px 1px 20px;font-size:11px;color:#93c5fd;font-weight:600;';
          moreEl.textContent = `+ ${model.extraCount}개 더 실행 중`;
          liveTickerEl.appendChild(moreEl);
        }
      }

      if (document.visibilityState !== 'hidden' && !liveTickerPollTimer) {
        const pollTargets = model.items.map(it => it.threadId).filter(Boolean);
        const targetTid = pollTargets[liveTickerPollIdx % pollTargets.length];
        liveTickerPollIdx = (liveTickerPollIdx + 1) % Math.max(1, pollTargets.length);
        liveTickerPollTimer = setTimeout(() => {
          liveTickerPollTimer = null;
          if (activeProjectId && document.visibilityState !== 'hidden' && targetTid) {
            rctEnsureThreadDetailLoaded(targetTid, true, true);
          }
        }, 3500);
      }
    }

    function renderPane() {
      ensurePane();
      if (!paneEl || !expandEl) return;
      const lbl = getCtLabels();
      const isProj = Boolean(activeProjectId);
      const list = isProj ? getThreadsForProject(activeProjectId) : [];
      expandEl.textContent = `${lbl.threads} ${list.length}`;
      renderLiveTicker(list);
      if (!isProj) {
        paneEl.classList.remove('open');
        expandEl.classList.remove('visible');
        document.documentElement.classList.remove('ag-rct-pane-open');
        return;
      }
      if (paneCollapsed) {
        paneEl.classList.remove('open');
        expandEl.classList.add('visible');
        document.documentElement.classList.remove('ag-rct-pane-open');
        return;
      }
      paneEl.classList.add('open');
      expandEl.classList.remove('visible');
      document.documentElement.classList.add('ag-rct-pane-open');
      if (tabThreadsBtn) {
        tabThreadsBtn.textContent = `${lbl.threads} ${list.length}`;
        tabThreadsBtn.classList.toggle('active', activePaneTab === 'threads');
      }
      if (tabContextBtn) {
        tabContextBtn.textContent = lbl.context;
        tabContextBtn.classList.toggle('active', activePaneTab === 'context');
      }
      if (tbarEl) tbarEl.style.display = activePaneTab === 'threads' ? 'flex' : 'none';
      if (tabRefreshBtn) tabRefreshBtn.style.display = (activePaneTab === 'threads' && list.length > 0) ? 'inline-flex' : 'none';
      if (activePaneTab === 'context') {
        syncComposerSlot(false, '');
        renderContextBody(lbl);
        return;
      }
      ctxRenderedKey = '';

      const cur = list.find(t => t.id === selectedThreadId) || list[0] || null;
      if (cur && cur.id !== selectedThreadId) {
        selectedThreadId = cur.id;
        threadFrameFallback = false;
      }
      if (cur) {
        const detState = rctThreadDetailCache.get(cur.id);
        const liveRun = detState?.data?.runState || cur.runState || 'RUN_STATE_IDLE';
        const isRunning = liveRun === 'RUN_STATE_RUNNING';
        selDot.style.display = 'inline-block';
        selDot.className = 'ag-rct-dot ' + (isRunning ? 'running' : 'idle');
        selTitle.textContent = detState?.data?.title || cur.title || '스레드';

        if (!detState || (!detState.loading && !detState.data && Date.now() - detState.at > 4000)) {
          rctEnsureThreadDetailLoaded(cur.id, false);
        }
        if (threadAutoPollTid !== cur.id && rctThreadDetailAutoTimer) {
          clearTimeout(rctThreadDetailAutoTimer);
          rctThreadDetailAutoTimer = null;
          threadAutoPollTid = '';
        }
        if (!paneCollapsed && activePaneTab === 'threads' && document.visibilityState !== 'hidden') {
          if (!rctThreadDetailAutoTimer) {
            threadAutoPollTid = cur.id;
            const pollMs = isRunning ? 2500 : 4000;
            rctThreadDetailAutoTimer = setTimeout(() => {
              rctThreadDetailAutoTimer = null;
              threadAutoPollTid = '';
              if (!paneCollapsed && activePaneTab === 'threads' && selectedThreadId === cur.id && document.visibilityState !== 'hidden') {
                rctEnsureThreadDetailLoaded(cur.id, true, true);
              }
            }, pollMs);
          }
        } else if (rctThreadDetailAutoTimer) {
          clearTimeout(rctThreadDetailAutoTimer);
          rctThreadDetailAutoTimer = null;
          threadAutoPollTid = '';
        }

        if (tabRefreshBtn) {
          tabRefreshBtn.disabled = Boolean(detState?.loading);
          tabRefreshBtn.style.opacity = detState?.loading ? '0.45' : '1';
        }
        syncComposerSlot(true, cur.id);
        const items = detState?.data?.items || [];
        const taskSteps = Array.isArray(detState?.data?.taskSteps) ? detState.data.taskSteps : [];
        const activeAction = String(detState?.data?.activeAction || '').trim();
        const taskSig = taskSteps.map(s => `${s.status}:${s.label}`).join(',');
        const lastItem = items[items.length - 1];
        const sig = `${cur.id}|${detState?.loading ? 1 : 0}|${liveRun}|${items.length}|${lastItem?.kind || ''}|${lastItem?.text?.length || 0}|${lastItem?.text?.slice(-80) || ''}|${taskSig}|${activeAction}|${detState?.error || ''}`;
        if (bodyEl.dataset.agDetailSig !== sig) {
          const prevScroller = bodyEl.querySelector('.ag-thread-scroller');
          const wasSameThread = Boolean(prevScroller && prevScroller.dataset.agThreadId === cur.id);
          const wasNearBottom = !wasSameThread || ((prevScroller.scrollHeight - prevScroller.scrollTop - prevScroller.clientHeight) <= 80);
          const prevScrollTop = wasSameThread ? prevScroller.scrollTop : 0;

          bodyEl.dataset.agDetailSig = sig;
          threadFrameEl = null; threadFrameConvId = '';
          while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

          const wrap = document.createElement('div');
          wrap.style.cssText = 'flex:1 1 auto;min-height:0;display:flex;flex-direction:column;background:#0d1017;color:#e2e8f0;overflow:hidden;';

          if (taskSteps.length) {
            wrap.appendChild(buildChecklistBar(cur.id, taskSteps));
          }

          const scroller = document.createElement('div');
          scroller.className = 'ag-thread-scroller';
          scroller.dataset.agThreadId = cur.id;
          scroller.style.cssText = 'flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:12px;';

          if (!items.length) {
            const emptyMsg = document.createElement('div');
            emptyMsg.style.cssText = 'margin:auto;padding:24px 12px;text-align:center;color:#94a3b8;font-size:12px;line-height:1.6;';
            emptyMsg.textContent = detState?.loading
              ? '스레드 내용을 불러오는 중…'
              : (detState?.error ? `스레드 내용을 불러오지 못했습니다 (${detState.error}).` : '표시할 작업 내역이 아직 없습니다.');
            scroller.appendChild(emptyMsg);
          } else {
            const grouped = groupThreadItems(items);
            for (let gi = 0; gi < grouped.length; gi++) {
              const entry = grouped[gi];
              if (entry.type === 'tool-group') {
                const gKey = `${cur.id}:${entry.key}`;
                let isExp = expandedToolGroups.has(gKey);
                const gWrap = document.createElement('div');
                gWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;align-self:stretch;';
                const toggleBtn = document.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.style.cssText = 'align-self:flex-start;display:inline-flex;align-items:center;gap:5px;padding:2px 0;border:none;background:transparent;color:#9ca3af;font-size:13px;font-weight:500;cursor:pointer;';
                const lblSpan = document.createElement('span');
                lblSpan.textContent = formatToolGroupSummary(entry, isRunning && gi === grouped.length - 1);
                const chevSpan = document.createElement('span');
                chevSpan.style.cssText = 'font-size:14px;opacity:0.8;';
                chevSpan.textContent = isExp ? '⌄' : '›';
                toggleBtn.append(lblSpan, chevSpan);

                const detailList = document.createElement('div');
                detailList.style.cssText = `display:${isExp ? 'flex' : 'none'};flex-direction:column;gap:5px;padding-left:10px;border-left:2px solid rgba(148,163,184,0.22);`;
                for (const tItem of entry.items) {
                  const row = document.createElement('div');
                  row.style.cssText = 'font-size:11.5px;line-height:1.45;color:#94a3b8;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;';
                  row.textContent = `${tItem.label ? `[${tItem.label}] ` : ''}${String(tItem.text || '')}`;
                  detailList.appendChild(row);
                }
                toggleBtn.addEventListener('click', () => {
                  isExp = !isExp;
                  if (isExp) expandedToolGroups.add(gKey);
                  else expandedToolGroups.delete(gKey);
                  detailList.style.display = isExp ? 'flex' : 'none';
                  chevSpan.textContent = isExp ? '⌄' : '›';
                });
                gWrap.append(toggleBtn, detailList);
                scroller.appendChild(gWrap);
              } else if (entry.type === 'instruction') {
                const it = entry.item;
                const rawText = String(it.text || '');
                if (rctIsInternalSystemNotification(rawText)) continue;
                const uWrap = document.createElement('div');
                uWrap.style.cssText = 'align-self:flex-end;max-width:88%;display:flex;flex-direction:column;align-items:flex-end;gap:4px;';
                const bubble = document.createElement('div');
                bubble.style.cssText = 'width:100%;padding:10px 14px;border-radius:16px;background:#1e212b;border:1px solid rgba(255,255,255,0.06);color:#f1f5f9;display:flex;flex-direction:column;gap:6px;box-sizing:border-box;';
                if (rawText.length > 260) {
                  let expanded = false;
                  const bodyBox = document.createElement('div');
                  bodyBox.style.cssText = 'font-size:13px;line-height:1.55;color:#f1f5f9;word-break:break-word;';
                  const previewText = rawText.slice(0, 200).trim() + '…';
                  const togBtn = document.createElement('button');
                  togBtn.type = 'button';
                  togBtn.style.cssText = 'align-self:flex-start;padding:2px 8px;border:1px solid rgba(148,163,184,0.3);border-radius:6px;background:rgba(148,163,184,0.12);color:#cbd5e1;font-size:11px;cursor:pointer;';
                  const syncInst = () => {
                    rctAppendReadableMarkdownNodes(bodyBox, expanded ? rawText : previewText);
                    togBtn.textContent = expanded ? '접기' : '전체 지시 펼치기';
                  };
                  syncInst();
                  togBtn.addEventListener('click', () => { expanded = !expanded; syncInst(); });
                  bubble.append(bodyBox, togBtn);
                } else {
                  const bodyBox = document.createElement('div');
                  bodyBox.style.cssText = 'font-size:13px;line-height:1.55;color:#f1f5f9;word-break:break-word;';
                  rctAppendReadableMarkdownNodes(bodyBox, rawText);
                  bubble.appendChild(bodyBox);
                }
                hydrateRemoteImages(bubble, rawText);
                const uFoot = document.createElement('div');
                uFoot.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 4px;color:#64748b;font-size:11.5px;';
                const uTm = document.createElement('span');
                uTm.style.cssText = 'color:#64748b;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;';
                uTm.textContent = rctFormatDetailTime(it.time);
                const uCopy = document.createElement('button');
                uCopy.type = 'button';
                uCopy.setAttribute('aria-label', '메시지 복사');
                uCopy.title = '복사';
                uCopy.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:2px 4px;border:none;border-radius:6px;background:transparent;color:#94a3b8;font-size:11.5px;cursor:pointer;';
                uCopy.appendChild(makeComposerSvg('copy'));
                uCopy.addEventListener('click', ev => {
                  ev.preventDefault(); ev.stopPropagation();
                  copyTextToClipboard(rawText).then(ok => {
                    if (!ok) return;
                    while (uCopy.firstChild) uCopy.removeChild(uCopy.firstChild);
                    uCopy.textContent = '복사됨 ✓';
                    uCopy.style.color = '#86efac';
                    setTimeout(() => {
                      uCopy.textContent = '';
                      uCopy.style.color = '#94a3b8';
                      uCopy.appendChild(makeComposerSvg('copy'));
                    }, 1500);
                  });
                });
                uFoot.append(uTm, uCopy);
                uWrap.append(bubble, uFoot);
                scroller.appendChild(uWrap);
              } else {
                const it = entry.item;
                const rawText = String(it.text || '');
                const block = document.createElement('div');
                block.style.cssText = 'align-self:stretch;padding:2px 2px 6px;display:flex;flex-direction:column;gap:6px;';
                const txtEl = document.createElement('div');
                txtEl.style.cssText = 'font-size:14px;line-height:1.65;color:#eceff4;word-break:break-word;';
                rctAppendReadableMarkdownNodes(txtEl, rawText);
                block.appendChild(txtEl);
                hydrateRemoteImages(block, rawText);

                const foot = document.createElement('div');
                foot.style.cssText = 'display:flex;align-items:center;gap:10px;padding-top:2px;color:#64748b;font-size:11.5px;';
                const copyBtn = document.createElement('button');
                copyBtn.type = 'button';
                copyBtn.setAttribute('aria-label', '응답 복사');
                copyBtn.title = '복사';
                copyBtn.style.cssText = 'display:inline-flex;align-items:center;gap:4px;padding:2px 4px;border:none;border-radius:6px;background:transparent;color:#94a3b8;font-size:11.5px;cursor:pointer;';
                copyBtn.appendChild(makeComposerSvg('copy'));
                copyBtn.addEventListener('click', ev => {
                  ev.preventDefault(); ev.stopPropagation();
                  copyTextToClipboard(rawText).then(ok => {
                    if (!ok) return;
                    while (copyBtn.firstChild) copyBtn.removeChild(copyBtn.firstChild);
                    copyBtn.textContent = '복사됨 ✓';
                    copyBtn.style.color = '#86efac';
                    setTimeout(() => {
                      copyBtn.textContent = '';
                      copyBtn.style.color = '#94a3b8';
                      copyBtn.appendChild(makeComposerSvg('copy'));
                    }, 1500);
                  });
                });
                const tmEl = document.createElement('span');
                tmEl.style.cssText = 'color:#64748b;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;';
                tmEl.textContent = rctFormatDetailTime(it.time);
                foot.append(copyBtn, tmEl);
                block.appendChild(foot);
                scroller.appendChild(block);
              }
            }
          }

          wrap.appendChild(scroller);
          if (isRunning && activeAction) {
            const liveBar = document.createElement('div');
            liveBar.style.cssText = 'flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:6px 14px;border-top:1px solid rgba(148,163,184,0.1);background:#0f131d;color:#94a3b8;font-size:12px;';
            const liveDot = document.createElement('span');
            liveDot.className = 'ag-rct-dot running';
            const liveTxt = document.createElement('span');
            liveTxt.style.cssText = 'flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            liveTxt.textContent = `${activeAction} 실행 중`;
            const liveChev = document.createElement('span');
            liveChev.style.cssText = 'flex:0 0 auto;opacity:0.75;font-size:13px;';
            liveChev.textContent = '›';
            liveBar.append(liveDot, liveTxt, liveChev);
            wrap.appendChild(liveBar);
          }
          bodyEl.appendChild(wrap);
          setTimeout(() => {
            try { scroller.scrollTop = wasNearBottom ? scroller.scrollHeight : prevScrollTop; } catch {}
          }, 20);
        }
      } else {
        syncComposerSlot(false, '');
        bodyEl.dataset.agDetailSig = '';
        threadFrameEl = null; threadFrameConvId = '';
        while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
        selDot.style.display = 'none'; selTitle.textContent = lbl.noThreads;
        const emp = document.createElement('div');
        emp.style.cssText = 'margin:auto;padding:24px;text-align:center;color:#94a3b8;font-size:12px;line-height:1.6;white-space:pre-line;';
        emp.textContent = '컨트롤 타워에 작업을 지시하면\n생성된 스레드가 여기에 자동으로 표시됩니다.';
        bodyEl.appendChild(emp);
      }
      renderDropdown();
    }

    const SYS_PROMPT_HIDE_RE = /컨트롤 타워\(오케스트레이터\) 세션입니다\.|^\[컨트롤 타워 & 스레드 공통 지침 업데이트\]|Control Tower \(orchestrator\) session\.|^\[Control Tower & Thread Shared Instructions Update\]/;
    function hideControlTowerSystemBubbles() {
      const bubbles = document.querySelectorAll('[data-testid="user-message-bubble"], [data-testid="user-message-content"]');
      for (let i = 0; i < bubbles.length; i++) {
        const el = bubbles[i];
        if (el.classList.contains('ag-ct-hidden-sysmsg')) continue;
        const txt = (el.textContent || '').trim();
        if (!txt || !SYS_PROMPT_HIDE_RE.test(txt)) continue;
        const target = el.closest('[data-testid="user-message-bubble"]') || el;
        target.classList.add('ag-ct-hidden-sysmsg');
      }
    }

    function isVirtualizedSidebarRow(row) {
      let el = row;
      for (let d = 0; d < 3 && el && el !== document.body; d++, el = el.parentElement) {
        const st = el.style;
        if (st && ((st.position === 'absolute') || (st.transform && st.transform.includes('translateY')))) return true;
      }
      return false;
    }

    const SIDEBAR_ANCHOR_RE = /^(?:읽지 않음|대기 중|실행 중|고정됨|Unread|Waiting|Running|Pinned|\[CT(?:-(?:보관|ARCHIVED))?\])/i;

    function findScrollableSidebarAncestor(startEl) {
      let cur = startEl;
      let fallback = null;
      for (let d = 0; d < 14 && cur && cur !== document.body && cur !== document.documentElement; d++, cur = cur.parentElement) {
        if (cur.closest && cur.closest('#ag-rct-group, #ag-rct-pane')) return null;
        const r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
        if (!r || r.width < 140 || r.height < 140) continue;
        if (r.left > 140 || r.width > 460) continue;
        try {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(cur) : null;
          if (cs && /^(?:auto|scroll|overlay)$/i.test(cs.overflowY || '')) return cur;
        } catch {}
        if (cur.tagName === 'ASIDE' || cur.tagName === 'NAV' || cur.getAttribute('role') === 'navigation') return cur;
        if (!fallback && r.height >= 180) fallback = cur;
      }
      return fallback;
    }

    function findSidebarContainer() {
      const list = deepQueryAll('[data-testid="conversation-list-sidebar"]');
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (el.offsetParent !== null || el.getBoundingClientRect().height > 0) return el;
      }
      if (list.length) return list[0];
      const anyRows = deepQueryAll('[data-testid="conversation-row-sidebar"]');
      if (anyRows.length) {
        const anyRow = anyRows[0];
        return findScrollableSidebarAncestor(anyRow) || anyRow.closest('[role="navigation"], aside, nav') || anyRow.parentElement;
      }

      // 텍스트 앵커 기반 범용 탐색(Light DOM + Shadow DOM 모두 지원):
      // [CT] 행이나 섹션 헤더(고정됨/실행 중/대기 중/읽지 않음)가 위치한 좌측 컨테이너를 직접 역추적
      try {
        const roots = collectDomRoots(document, []);
        for (let rIdx = 0; rIdx < roots.length; rIdx++) {
          const root = roots[rIdx];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode())) {
            const tv = (tn.nodeValue || '').trim();
            if (!tv || tv.length > 160 || !SIDEBAR_ANCHOR_RE.test(tv)) continue;
            const pe = tn.parentElement;
            if (!pe || (pe.closest && pe.closest('#ag-rct-group, #ag-rct-pane'))) continue;
            const pr = pe.getBoundingClientRect ? pe.getBoundingClientRect() : null;
            if (!pr || pr.width <= 0 || pr.height <= 0 || pr.left > 360) continue;
            const anc = findScrollableSidebarAncestor(pe);
            if (anc) return anc;
          }
        }
      } catch {}

      // 구조 기반 폴백
      try {
        const cands = deepQueryAll('aside, nav, [role="navigation"], [class*="overflow-y-auto"], [class*="overflow-auto"]');
        let best = null;
        let bestArea = Infinity;
        for (let i = 0; i < cands.length; i++) {
          const el = cands[i];
          if (el.closest('#ag-rct-group, #ag-rct-pane')) continue;
          const r = el.getBoundingClientRect();
          if (r.left > 140 || r.width < 140 || r.width > 460 || r.height < 160) continue;
          const txt = el.textContent || '';
          if (!/(?:읽지 않음|대기 중|실행 중|고정됨|Unread|Waiting|Running|Pinned|\[CT(?:-(?:보관|ARCHIVED))?\])/i.test(txt)) continue;
          const area = r.width * r.height;
          if (area < bestArea) { bestArea = area; best = el; }
        }
        if (best) return best;
      } catch {}
      return null;
    }

    function mountGroupForSidebar(group, sidebar) {
      if (!group || !sidebar) return;
      const parent = sidebar.parentNode;
      let canMountBefore = Boolean(parent && parent !== document.body && parent !== document.documentElement && parent.nodeType === 1);
      if (canMountBefore) {
        try {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
          if (cs && cs.display && cs.display.includes('flex') && cs.flexDirection === 'row') canMountBefore = false;
        } catch {}
      }
      if (canMountBefore) {
        if (group.parentNode !== parent || group.nextSibling !== sidebar) parent.insertBefore(group, sidebar);
      } else if (group.parentNode !== sidebar || sidebar.firstChild !== group) {
        sidebar.insertBefore(group, sidebar.firstChild);
      }
    }

    function findClickableRowAncestor(startEl, boundary) {
      let cur = startEl;
      let bestDiv = null;
      for (let d = 0; d < 8 && cur && cur !== boundary && cur !== document.body && cur !== document.documentElement; d++, cur = cur.parentElement) {
        if (cur.closest && cur.closest('#ag-rct-group, #ag-rct-pane')) return null;
        const r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
        if (r && r.height > 84) break;
        const tag = cur.tagName;
        const role = cur.getAttribute ? cur.getAttribute('role') : '';
        if (tag === 'A' || tag === 'BUTTON' || role === 'button' || role === 'listitem' || tag === 'LI' || cur.hasAttribute('data-cascade-id')) {
          return cur;
        }
        if (r && r.height >= 22 && r.height <= 76 && r.width >= 80 && !bestDiv) bestDiv = cur;
      }
      return bestDiv || startEl;
    }

    function collectSidebarRows() {
      const direct = deepQueryAll('[data-testid="conversation-row-sidebar"][data-cascade-id]');
      if (direct.length) return direct;
      const fallback = deepQueryAll('[data-testid="conversation-row-sidebar"]');
      if (fallback.length) return fallback;
      const sidebar = findSidebarContainer();
      const scopeRoot = sidebar || document;
      if (sidebar) {
        const links = deepQueryAll('a[href*="/c/"]', sidebar);
        if (links.length) return links;
      }

      // data-testid/href 없는 범용 사이드바 폴백: 이미 태깅된 행 + [CT] 텍스트 노드에서 역추적(Light/Shadow DOM 모두)
      const out = [];
      const addCandidate = el => {
        if (!el || (el.closest && el.closest('#ag-rct-group, #ag-rct-pane'))) return;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (r && (r.height > 84 || r.left > 380)) return;
        if (out.some(prev => prev === el || prev.contains(el) || el.contains(prev))) return;
        out.push(el);
      };

      const tagged = deepQueryAll('[data-ag-ct-tag]', scopeRoot);
      for (let i = 0; i < tagged.length; i++) addCandidate(tagged[i]);

      try {
        const roots = collectDomRoots(scopeRoot, []);
        for (let rIdx = 0; rIdx < roots.length; rIdx++) {
          const walker = document.createTreeWalker(roots[rIdx], NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode())) {
            const tv = (tn.nodeValue || '').trim();
            if (!tv || tv.length > 180 || !CT_TAG_RE.test(tv)) continue;
            const pe = tn.parentElement;
            if (!pe || (pe.closest && pe.closest('#ag-rct-group, #ag-rct-pane'))) continue;
            const pr = pe.getBoundingClientRect ? pe.getBoundingClientRect() : null;
            if (pr && (pr.width <= 0 || pr.height <= 0 || pr.left > 380)) continue;
            const rowEl = findClickableRowAncestor(pe, sidebar);
            if (rowEl) addCandidate(rowEl);
          }
        }
      } catch {}
      return out;
    }

    function getRowConvId(row, idx) {
      if (!row) return '';
      const direct = row.getAttribute('data-cascade-id') || '';
      if (UUID_RE.test(direct)) return direct;
      const href = row.getAttribute('href') || row.querySelector?.('a[href*="/c/"]')?.getAttribute('href') || '';
      const m = UUID_RE.exec(href);
      if (m) return m[1];
      if (row.dataset?.agCtSyntheticId) return row.dataset.agCtSyntheticId;
      const meta = extractRowMeta(row);
      if (meta.tag) {
        const syn = `dom-ct:${idx}:${meta.title}`;
        if (row.dataset) row.dataset.agCtSyntheticId = syn;
        return syn;
      }
      return '';
    }

    const STALE_MS = 3 * 24 * 60 * 60 * 1000;
    function isRelativeTimeStale(timeText) {
      const s = String(timeText || '').trim();
      if (!s) return false;
      if (/(?:방금|just\s*now|초|sec|\d+\s*s\b|분|min|\d+\s*m\b|시간|hour|hr|\d+\s*h\b)/i.test(s) && !/(?:일|day|\d+\s*d\b|주|week|\d+\s*w\b|개월|달|month|mo\b|년|year|\d+\s*y\b)/i.test(s)) {
        return false;
      }
      const dKo = /(\d+)\s*일/.exec(s);
      if (dKo) return Number(dKo[1]) >= 3;
      const dEn = /(\d+)\s*(?:d\b|days?\b)/i.exec(s);
      if (dEn) return Number(dEn[1]) >= 3;
      if (/(?:\d+\s*(?:주|개월|달|년|w\b|wks?\b|weeks?\b|mo\b|months?\b|y\b|yrs?\b|years?\b)|어제|yesterday)/i.test(s)) {
        return !/^(?:어제|yesterday)$/i.test(s);
      }
      return false;
    }

    function isTimestampStale(ts, nowMs) {
      if (!ts) return false;
      const ms = typeof ts === 'number' ? ts : Date.parse(String(ts));
      if (!Number.isFinite(ms) || ms <= 0) return false;
      return ((nowMs || Date.now()) - ms) >= STALE_MS;
    }

    // 앱 시작 시 이미 유휴 상태인 CT는 기준선(baseline)으로 'idle' 기록만 하고 초록(미확인 완료)으로 띄우지 않는다.
    // 실제로 running -> idle로 방금 완료됐는데 아직 열어보지 않은 미선택 CT만 'done'(초록 점)으로 표시한다.
    const ctLastLiveState = new Map();
    const ctUnreadDoneIds = new Set();

    function markCtDotSeen(projId) {
      if (projId) ctUnreadDoneIds.delete(String(projId));
    }

    function resolveCtDotState(proj, nowMs) {
      if (!proj) return 'idle';
      const id = String(proj.id || '');
      if (proj.archived) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'idle');
        }
        return 'archived';
      }
      if (proj.waiting) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'waiting');
        }
        return 'waiting';
      }
      if (proj.running) {
        if (id) {
          ctUnreadDoneIds.delete(id);
          ctLastLiveState.set(id, 'running');
        }
        return 'running';
      }
      if (proj.liveStatusUnavailable) {
        if (id) {
          const prevLive = ctLastLiveState.get(id);
          if (prevLive === 'waiting') return 'waiting';
          if (prevLive === 'running') return 'running';
          if (id === activeProjectId) ctUnreadDoneIds.delete(id);
          if (ctUnreadDoneIds.has(id)) return 'done';
        }
        if (isTimestampStale(proj.lastModifiedTime || proj.updateTime, nowMs) || isRelativeTimeStale(proj.timeText)) {
          return 'stale';
        }
        return 'idle';
      }
      if (id) {
        const prevLive = ctLastLiveState.get(id);
        if (id === activeProjectId) {
          ctUnreadDoneIds.delete(id);
        } else if (prevLive === 'running' || prevLive === 'waiting') {
          ctUnreadDoneIds.add(id);
        }
        ctLastLiveState.set(id, 'idle');
        if (ctUnreadDoneIds.has(id)) return 'done';
      }
      if (isTimestampStale(proj.lastModifiedTime || proj.updateTime, nowMs) || isRelativeTimeStale(proj.timeText)) {
        return 'stale';
      }
      return 'idle';
    }

    function isSidebarRowWaiting(row, cid) {
      try {
        if (cid && threadsByProject[cid]) {
          for (const th of Object.values(threadsByProject[cid])) {
            if (th && (th.waiting || th.runState === 'RUN_STATE_WAITING')) return true;
          }
        }
        if (!row) return false;
        if (row.querySelector && row.querySelector('[data-status="waiting"], [data-state="needs_you"], [data-state="waiting_on"], [aria-label*="Waiting" i], [aria-label*="Needs input" i], [aria-label*="입력 대기"], [aria-label*="승인 대기"], [aria-label*="질문"], [class*="bg-yellow"], [class*="bg-amber"]')) {
          return true;
        }
        const rowTxt = String(row.textContent || '');
        if (/(?:입력\s*대기|승인\s*대기|질문\s*대기|확인\s*필요|Needs\s*input|Needs\s*attention|Approval\s*required)/i.test(rowTxt)) {
          return true;
        }
        let cur = row;
        for (let up = 0; up < 4 && cur; up++, cur = cur.parentElement) {
          let prev = cur.previousElementSibling;
          let hops = 0;
          while (prev && hops < 12) {
            hops++;
            const hasRow = prev.matches?.('[data-testid="conversation-row-sidebar"]') || prev.querySelector?.('[data-testid="conversation-row-sidebar"]');
            if (!hasRow) {
              const txt = String(prev.textContent || '').trim();
              if (txt && txt.length <= 28) {
                if (/^(?:입력\s*대기|승인\s*대기|질문\s*대기|확인\s*필요|Needs\s*input|Needs\s*attention|Waiting\s*for\s*(?:user|input|approval))/i.test(txt)) return true;
                if (/^(?:실행\s*중|작업\s*중|Running|대기\s*중|Idle|고정됨|Pinned|최근|Recent)/i.test(txt)) return false;
              }
            }
            prev = prev.previousElementSibling;
          }
        }
      } catch {}
      return false;
    }

    function isSidebarRowRunning(row, cid) {
      try {
        if (cid && threadsByProject[cid]) {
          for (const th of Object.values(threadsByProject[cid])) {
            if (th && th.runState === 'RUN_STATE_RUNNING') return true;
          }
        }
        if (!row) return false;
        if (row.querySelector && row.querySelector('[class*="animate-spin"], [class*="animate-pulse"], [role="progressbar"], [data-status="running"]')) {
          return true;
        }
        let cur = row;
        for (let up = 0; up < 4 && cur; up++, cur = cur.parentElement) {
          let prev = cur.previousElementSibling;
          let hops = 0;
          while (prev && hops < 12) {
            hops++;
            const hasRow = prev.matches?.('[data-testid="conversation-row-sidebar"]') || prev.querySelector?.('[data-testid="conversation-row-sidebar"]');
            if (!hasRow) {
              const txt = String(prev.textContent || '').trim();
              if (txt && txt.length <= 24) {
                if (/^(?:실행\s*중|작업\s*중|Running|In\s*progress)/i.test(txt)) return true;
                if (/^(?:대기\s*중|Idle|고정됨|Pinned|최근|Recent)/i.test(txt)) return false;
              }
            }
            prev = prev.previousElementSibling;
          }
        }
      } catch {}
      return false;
    }

    function scanSidebarForControlTowers() {
      const next = {};
      const rows = collectSidebarRows();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const cid = getRowConvId(row, i);
        if (!cid) continue;
        const meta = extractRowMeta(row);
        if (meta.tag) {
          row.dataset.agCtTag = meta.tag;
          const archived = CT_ARCHIVED_RE.test(meta.tag);
          const waiting = archived ? false : isSidebarRowWaiting(row, cid);
          const running = archived ? false : isSidebarRowRunning(row, cid);
          next[cid] = {
            id: cid,
            title: meta.title || domProjects[cid]?.title || '컨트롤 타워',
            timeText: meta.timeText || '',
            archived,
            waiting,
            running,
            order: i,
            rowEl: row,
          };
          next[cid].dotState = resolveCtDotState(next[cid]);
          rememberKnownCt(cid, next[cid].title);
          stripTagFromTextNodes(row, false);
        }
      }
      if (rows.length > 0) domProjects = next;

      const headers = document.querySelectorAll('[data-main-content-header="true"], header, h1, h2, [data-testid="conversation-title"]');
      let headerWasCt = false;
      for (let i = 0; i < headers.length; i++) {
        if (headers[i].closest && headers[i].closest('#ag-rct-group, #ag-rct-pane')) continue;
        if (stripTagFromTextNodes(headers[i], true) || headers[i].dataset?.agCtHeader === '1') headerWasCt = true;
      }
      if (document.title && CT_TAG_RE.test(document.title)) {
        headerWasCt = true;
        document.title = stripCtTag(document.title);
      }
      if (headerWasCt) {
        const curId = getCurrentConvId();
        if (curId) rememberKnownCt(curId, document.title || '');
      }
      const inputs = document.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="file"])');
      for (let i = 0; i < inputs.length; i++) guardRenameInput(inputs[i]);

      for (let i = 0; i < rows.length; i++) {
        const cid = getRowConvId(rows[i], i);
        if (domProjects[cid] && !isVirtualizedSidebarRow(rows[i])) rows[i].classList.add('ag-rct-hidden');
        else rows[i].classList.remove('ag-rct-hidden');
      }
    }

    function styleSidebar(forceRebuild) {
      injectStyles();
      syncShadowObservers();
      hideControlTowerSystemBubbles();

      if (isRemoteDisconnected()) {
        setRctDiag('disconnected');
        const gs = deepQueryAll('#ag-rct-group');
        for (let i = 0; i < gs.length; i++) gs[i].remove();
        domProjects = {};
        activeProjectId = '';
        window.__agCtActive = false;
        lastGroupSig = '';
        renderPane();
        return;
      }

      scanSidebarForControlTowers();
      const curCid = getCurrentConvId();
      const isCtNow = isKnownOrMarkedCt(curCid);
      const nextActive = isCtNow ? (curCid || '__active_ct__') : '';
      if (nextActive !== activeProjectId) {
        const switchedToProject = Boolean(nextActive);
        activeProjectId = nextActive;
        if (activeProjectId) markCtDotSeen(activeProjectId);
        window.__agCtActive = Boolean(activeProjectId);
        if (!activeProjectId) clearRemoteMainFocusTimers();
        dropdownOpen = false;
        selectedThreadId = '';
        threadFrameEl = null;
        threadFrameConvId = '';
        threadFrameFallback = false;
        if (activeProjectId && RCT_UUID_EXACT_RE.test(activeProjectId)) syncRemoteThreadsForActive(true);
        if (switchedToProject) scheduleRemoteMainComposerFocus();
      }
      if (activeProjectId) scanDomForThreads(activeProjectId);
      renderPane();

      const sidebar = findSidebarContainer();
      if (!sidebar) {
        setRctDiag(`no-sidebar:${Object.keys(domProjects).length}`);
        return;
      }
      const sidebarRoot = sidebar.getRootNode ? sidebar.getRootNode() : document;
      if (sidebarRoot && sidebarRoot !== document) injectStyles(sidebarRoot);

      let group = (sidebarRoot && sidebarRoot.getElementById ? sidebarRoot.getElementById('ag-rct-group') : null)
        || (sidebarRoot && sidebarRoot.querySelector ? sidebarRoot.querySelector('#ag-rct-group') : null)
        || document.getElementById('ag-rct-group');
      let recreated = false;
      if (!group) {
        recreated = true;
        group = document.createElement('div');
        group.id = 'ag-rct-group';
        group.setAttribute('data-ag-ko-skip', '1');
        group.addEventListener('pointerdown', lockGroupPointer, true);
        group.addEventListener('pointerup', unlockGroupPointer, true);
        group.addEventListener('pointercancel', unlockGroupPointer, true);

        const hdr = document.createElement('div'); hdr.className = 'ag-rct-hdr';
        const tw = document.createElement('span'); tw.className = 'ag-rct-title';
        const dt = document.createElement('span'); dt.className = 'ag-rct-dot';
        const tt = document.createElement('span'); tt.textContent = getCtLabels().ct;
        tw.append(dt, tt);
        const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'ag-rct-add-btn';
        addBtn.textContent = getCtLabels().addNew;
        addBtn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); unlockGroupPointer(); openCreateControlTowerModal(); });
        hdr.append(tw, addBtn);
        const ls = document.createElement('div'); ls.className = 'ag-rct-list'; ls.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
        group.append(hdr, ls);
      }
      mountGroupForSidebar(group, sidebar);
      setRctDiag(`mounted:${Object.keys(domProjects).length}`);

      const lbl = getCtLabels();
      const items = Object.values(domProjects)
        .filter(p => !hiddenCts[p.id])
        .map(p => {
          const archived = typeof archOverrides[p.id] === 'boolean' ? archOverrides[p.id] : Boolean(p.archived);
          const np = { ...p, archived };
          np.dotState = resolveCtDotState(np);
          return np;
        })
        .sort((a, b) => a.order - b.order);
      const activeItems = items.filter(p => !p.archived);
      const archivedItems = items.filter(p => p.archived);
      const sig = `${archivedExpanded ? '1' : '0'}|${openActionProjId}|` + items.map(p => `${p.id}:${p.title}:${p.timeText || ''}:${p.archived ? 1 : 0}:${p.dotState || 'idle'}`).join('|');
      const ls = group.querySelector('.ag-rct-list');
      const needRebuild = recreated || forceRebuild || sig !== lastGroupSig || (ls && ls.childElementCount === 0);

      if (needRebuild && (!isGroupPointerActive || recreated || forceRebuild)) {
        lastGroupSig = sig;
        if (ls) {
          while (ls.firstChild) ls.removeChild(ls.firstChild);
          const makeBtn = proj => {
            const wrap = document.createElement('div'); wrap.className = 'ag-rct-item-wrap';
            const row = document.createElement('div');
            row.className = 'ag-rct-item-row ag-rct-item' + (proj.id === activeProjectId ? ' active' : '') + (proj.archived ? ' archived' : '');
            row.setAttribute('data-proj-id', proj.id);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ag-rct-item-main';
            const d = document.createElement('span'); d.className = 'ag-rct-dot ' + (proj.dotState || resolveCtDotState(proj));
            const n = document.createElement('span'); n.className = 'ag-rct-item-name'; n.textContent = proj.title;
            btn.append(d, n);
            if (proj.timeText) {
              const tm = document.createElement('span'); tm.className = 'ag-rct-time'; tm.textContent = proj.timeText;
              btn.appendChild(tm);
            }
            btn.addEventListener('click', ev => {
              ev.preventDefault(); ev.stopPropagation();
              markCtDotSeen(proj.id);
              unlockGroupPointer();
              openRemoteConv(proj.id);
            });
            const moreBtn = document.createElement('button');
            moreBtn.type = 'button'; moreBtn.className = 'ag-rct-more'; moreBtn.textContent = '⋯';
            moreBtn.addEventListener('click', ev => {
              ev.preventDefault(); ev.stopPropagation();
              unlockGroupPointer();
              openActionProjId = openActionProjId === proj.id ? '' : proj.id;
              lastGroupSig = '';
              styleSidebar(true);
            });
            row.append(btn, moreBtn);
            wrap.appendChild(row);
            if (openActionProjId === proj.id) {
              const acts = document.createElement('div'); acts.className = 'ag-rct-actions';
              const archB = document.createElement('button'); archB.type = 'button'; archB.className = 'ag-rct-act-btn';
              archB.textContent = proj.archived ? lbl.restore : lbl.archive;
              archB.addEventListener('click', ev => {
                ev.preventDefault(); ev.stopPropagation();
                archOverrides[proj.id] = !proj.archived;
                try { localStorage.setItem(ARCH_OVERRIDE_KEY, JSON.stringify(archOverrides)); } catch {}
                openActionProjId = '';
                lastGroupSig = '';
                styleSidebar(true);
              });
              const delB = document.createElement('button'); delB.type = 'button'; delB.className = 'ag-rct-act-btn danger';
              delB.textContent = lbl.del;
              delB.addEventListener('click', ev => {
                ev.preventDefault(); ev.stopPropagation();
                if (!window.confirm(lbl.confirmDel(proj.title || lbl.ct))) return;
                hiddenCts[proj.id] = true;
                try { localStorage.setItem(HIDDEN_CTS_KEY, JSON.stringify(hiddenCts)); } catch {}
                delete knownCts[proj.id];
                try { localStorage.setItem(KNOWN_CTS_KEY, JSON.stringify(knownCts)); } catch {}
                openActionProjId = '';
                lastGroupSig = '';
                styleSidebar(true);
              });
              acts.append(archB, delB);
              wrap.appendChild(acts);
            }
            return wrap;
          };
          if (!items.length) {
            const empty = document.createElement('div');
            empty.className = 'ag-rct-empty';
            empty.textContent = lbl.emptyAll;
            ls.appendChild(empty);
          } else {
            if (!activeItems.length) {
              const empty = document.createElement('div');
              empty.className = 'ag-rct-empty';
              empty.textContent = lbl.emptyActive;
              ls.appendChild(empty);
            } else {
              for (const proj of activeItems) ls.appendChild(makeBtn(proj));
            }
            if (archivedItems.length > 0) {
              const tog = document.createElement('button');
              tog.type = 'button';
              tog.className = 'ag-rct-arch-toggle';
              tog.textContent = `${archivedExpanded ? '▾' : '▸'} ${lbl.archived} (${archivedItems.length})`;
              tog.addEventListener('click', ev => {
                ev.preventDefault(); ev.stopPropagation();
                unlockGroupPointer();
                archivedExpanded = !archivedExpanded;
                lastGroupSig = '';
                styleSidebar(true);
              });
              ls.appendChild(tog);
              if (archivedExpanded) {
                for (const proj of archivedItems) ls.appendChild(makeBtn(proj));
              }
            }
          }
        }
      } else if (ls) {
        const cardEls = ls.querySelectorAll('.ag-rct-item[data-proj-id]');
        for (let i = 0; i < cardEls.length; i++) {
          cardEls[i].classList.toggle('active', cardEls[i].getAttribute('data-proj-id') === activeProjectId);
        }
      }
    }

    let styleRaf = false;
    function scheduleStyleSidebar() {
      if (styleRaf) return;
      styleRaf = true;
      requestAnimationFrame(() => {
        styleRaf = false;
        styleSidebar(false);
      });
    }

    function matchThreadForChecklistItem(itemText, isInProgress, threads) {
      if (!Array.isArray(threads) || !threads.length) return '';
      const STOP = new Set(['작업', '단계', '진행', '완료', '예정', '확인', '수정', '처리', '구현', '테스트', '검증', '항목', 'step', 'task', 'done', 'pending']);
      const rawTokens = String(itemText || '').toLowerCase().match(/[가-힣a-z0-9_]{2,}/g) || [];
      const tokens = [];
      const seenTok = new Set();
      for (const tk of rawTokens) {
        if (STOP.has(tk) || seenTok.has(tk)) continue;
        seenTok.add(tk);
        tokens.push(tk);
      }
      const isRun = t => Boolean(t && (t.running === true || t.runState === 'RUN_STATE_RUNNING' || t.status === 'CASCADE_RUN_STATUS_RUNNING'));

      let bestId = '';
      let bestScore = 0;
      let bestRunning = false;
      for (const t of threads) {
        if (!t || !t.id) continue;
        const titleCorpus = `${t.title || ''} ${t.role || ''}`.toLowerCase();
        const actCorpus = String(t.activeAction || t.focus || '').toLowerCase();
        const stepCorpus = Array.isArray(t.steps)
          ? t.steps.map(s => String(s?.label || s?.step || s?.title || s?.text || '')).join(' ').toLowerCase()
          : '';
        let score = 0;
        for (const tk of tokens) {
          const lenBonus = tk.length >= 4 ? 0.5 : 0;
          if (titleCorpus.includes(tk)) score += 3 + lenBonus;
          else if (actCorpus.includes(tk)) score += 2 + lenBonus;
          else if (stepCorpus.includes(tk)) score += 2 + lenBonus;
        }
        const run = isRun(t);
        if (score > bestScore || (score > 0 && score === bestScore && run && !bestRunning)) {
          bestScore = score;
          bestId = t.id;
          bestRunning = run;
        }
      }
      if (bestId && bestScore > 0) return bestId;
      const runningThread = threads.find(isRun);
      if (runningThread && runningThread.id && (isInProgress || runningThread)) return runningThread.id;
      return threads[0]?.id || '';
    }

    function extractChecklistItemFromTarget(target) {
      if (!target || !target.closest) return null;
      if (target.closest('a, button, input, textarea, select, [role="button"], [role="link"]')) return null;
      if (!target.closest('[data-testid="conversation-view"], [data-markdown-root]')) return null;
      const hasCssLoaderIcon = node => {
        if (!node) return false;
        if (node.querySelector && node.querySelector('[class*="animate-"], [class*="spin"], [class*="pulse"], [class*="loader"], [class*="spinner"], [class*="dot"]')) {
          return true;
        }
        const first = node.children && node.children[0];
        if (first && !String(first.textContent || '').trim() && first.children && first.children.length >= 2) {
          return true;
        }
        return false;
      };
      let el = target.nodeType === 1 ? target : target.parentElement;
      for (let depth = 0; el && depth < 5; depth++, el = el.parentElement) {
        if (el.matches && el.matches('[data-testid="conversation-view"], [data-markdown-root], body')) break;
        const svgs = el.querySelectorAll ? el.querySelectorAll('svg') : [];
        const hasRowSvg = svgs.length >= 1 && svgs.length <= 2;
        const hasLoader = !hasRowSvg && hasCssLoaderIcon(el);
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 2 || txt.length > 180) continue;
        if (/^(?:작업\s*목록|Steps|\d+\s*questions?|질문\s*\d+|접기|펼치기)$/i.test(txt)) continue;
        const parent = el.parentElement;
        if (!parent || !parent.children) continue;
        let siblingSvgRows = 0;
        let totalChecklistSiblings = 0;
        for (let i = 0; i < parent.children.length; i++) {
          const sib = parent.children[i];
          const sibSvgs = sib.querySelectorAll ? sib.querySelectorAll('svg') : [];
          const sibTxt = String(sib.textContent || '').replace(/\s+/g, ' ').trim();
          if (sibTxt.length < 2 || sibTxt.length > 180) continue;
          const sibHasSvg = sibSvgs.length >= 1 && sibSvgs.length <= 2;
          if (sibHasSvg) {
            totalChecklistSiblings++;
            if (sib !== el) siblingSvgRows++;
          } else if (hasCssLoaderIcon(sib)) {
            totalChecklistSiblings++;
          }
        }
        const parentBox = parent.parentElement || parent;
        const boxTxt = String(parentBox.textContent || '').slice(0, 120);
        const looksLikeChecklist = hasRowSvg
          ? (totalChecklistSiblings >= 2 || /작업\s*목록|Steps|진행\s*중|예정/i.test(boxTxt) || el.tagName === 'LI')
          : (siblingSvgRows >= 1 && (hasLoader || (el.children && el.children.length >= 2)));
        if (!looksLikeChecklist) continue;
        const svg0 = svgs[0];
        const circles = svg0 && svg0.querySelectorAll ? svg0.querySelectorAll('circle').length : 0;
        const isInProgress = Boolean(
          !hasRowSvg
          || /진행\s*중|in\s*progress/i.test(txt)
          || hasCssLoaderIcon(el)
          || circles >= 3
        );
        return { el, text: txt, isInProgress };
      }
      return null;
    }

    document.addEventListener('pointerover', ev => {
      if (!activeProjectId || !ev || !ev.target) return;
      if (ev.target.closest && ev.target.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-live-ticker, #ag-rct-create-modal, [data-testid="agent-input-box"]')) return;
      const hit = extractChecklistItemFromTarget(ev.target);
      if (hit && hit.el && hit.el.style.cursor !== 'pointer') {
        hit.el.style.cursor = 'pointer';
      }
    }, true);

    document.addEventListener('click', ev => {
      if (!activeProjectId || !ev || !ev.target || !ev.target.closest) return;
      if (ev.target.closest('#ag-rct-group, #ag-rct-pane, #ag-rct-live-ticker, #ag-rct-create-modal, [data-testid="agent-input-box"]')) return;
      if (!ev.target.closest('[data-testid="conversation-view"], [data-markdown-root]')) return;
      const link = ev.target.closest('a, button[data-cascade-id], [role="link"]');
      if (link) {
        const tid = resolveThreadIdFromChatLink(link, activeProjectId, getThreadsForProject(activeProjectId));
        if (!tid) return;
        ev.preventDefault();
        ev.stopPropagation();
        recordThread(activeProjectId, tid, String(link.textContent || '').replace(/^[\s∷•●·]+/, '').replace(/[\s>›»→]+$/, '').trim() || '스레드', 'RUN_STATE_IDLE');
        selectedThreadId = tid;
        activePaneTab = 'threads';
        paneCollapsed = false;
        dropdownOpen = false;
        if (bodyEl) bodyEl.dataset.agDetailSig = '';
        rctEnsureThreadDetailLoaded(tid, true);
        renderPane();
        return;
      }
      if (window.getSelection && String(window.getSelection()).trim()) return;
      const chk = extractChecklistItemFromTarget(ev.target);
      if (!chk) return;
      const enriched = getThreadsForProject(activeProjectId).map(t => {
        const det = rctThreadDetailCache.get(t.id)?.data;
        return {
          ...t,
          title: det?.title || t.title,
          runState: det?.runState || t.runState,
          steps: Array.isArray(det?.taskSteps) ? det.taskSteps : [],
          activeAction: det?.activeAction || '',
        };
      });
      const matchedTid = matchThreadForChecklistItem(chk.text, chk.isInProgress, enriched);
      if (!matchedTid) return;
      ev.preventDefault();
      ev.stopPropagation();
      selectedThreadId = matchedTid;
      activePaneTab = 'threads';
      paneCollapsed = false;
      dropdownOpen = false;
      try { localStorage.setItem(COLLAPSED_KEY, '0'); } catch {}
      if (bodyEl) bodyEl.dataset.agDetailSig = '';
      rctEnsureThreadDetailLoaded(matchedTid, true);
      renderPane();
    }, true);

    function extractLocalImagePathFromTarget(target) {
      if (!target || !target.closest) return '';
      if (target.closest('#ag-rct-group, #ag-rct-img-modal')) return '';
      const link = target.closest('a[href], [data-href]');
      if (link) {
        const href = String(link.getAttribute('href') || link.getAttribute('data-href') || '').trim();
        if (!href || /^https?:\/\//i.test(href) || /^conversation:\/\//i.test(href)) return '';
        RCT_LOCAL_IMG_RE.lastIndex = 0;
        const lm = RCT_LOCAL_IMG_RE.exec(href);
        if (lm) return lm[0];
        return '';
      }
      const code = target.closest('code');
      if (code && !code.closest('pre')) {
        const txt = String(code.textContent || '').trim();
        if (!txt || /^https?:\/\//i.test(txt)) return '';
        RCT_LOCAL_IMG_RE.lastIndex = 0;
        const lm = RCT_LOCAL_IMG_RE.exec(txt);
        if (lm && lm[0].length >= txt.length - 4) return lm[0];
      }
      return '';
    }

    document.addEventListener('click', ev => {
      const imgPath = extractLocalImagePathFromTarget(ev?.target);
      if (!imgPath) return;
      ev.preventDefault();
      ev.stopPropagation();
      requestRemoteImageViaBridge(imgPath).then(res => {
        if (res && res.ok && res.dataUrl) openRemoteImageModal(res.dataUrl, res.fileName || '시안 이미지');
      });
    }, true);

    document.addEventListener('click', () => { if (dropdownOpen) { dropdownOpen = false; renderDropdown(); } });
    document.addEventListener('focusin', ev => {
      if (ev && ev.target && ev.target.tagName === 'INPUT') guardRenameInput(ev.target);
    }, true);

    if (window !== window.top) {
      window.addEventListener('message', ev => {
        if (ev && ev.data && ev.data.type === 'AG_PROXY_READY') {
          if (activeProjectId && RCT_UUID_EXACT_RE.test(activeProjectId)) {
            syncRemoteThreadsForActive(true);
          }
        }
      });
    }

    // ==== PC 원격 보안 로그인 종단간 암호화 릴레이 (RSA-OAEP SHA-256 + AES-256-GCM, Trusted Types 준수) ====
    let rctRemoteHomeDir = '';
    let rctSecLoginPollInFlight = false;
    let rctSecLoginBannerEl = null;
    let rctSecLoginModalEl = null;
    let rctSecLoginActiveReq = null;
    let rctSecLoginWipeFn = null;
    const rctSecLoginDismissed = new Set();

    function rctB64ToBytes(b64) {
      const bin = atob(String(b64 || ''));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    function rctBytesToB64(bytes) {
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }

    function rctB64ToUtf8(b64) {
      return new TextDecoder().decode(rctB64ToBytes(b64));
    }

    async function rctEncryptRelayEnvelope(req, payloadObj) {
      const spkiBytes = rctB64ToBytes(req.publicKeySpkiB64);
      const rsaKey = await crypto.subtle.importKey(
        'spki',
        spkiBytes.buffer,
        { name: 'RSA-OAEP', hash: 'SHA-256' },
        false,
        ['encrypt']
      );
      const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const plainBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
      const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
      const rawAesKey = await crypto.subtle.exportKey('raw', aesKey);
      const encKeyBuf = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaKey, rawAesKey);
      return {
        version: 1,
        requestId: req.requestId,
        encKeyB64: rctBytesToB64(new Uint8Array(encKeyBuf)),
        ivB64: rctBytesToB64(iv),
        ciphertextB64: rctBytesToB64(new Uint8Array(ctBuf)),
      };
    }

    function rctPathToFileUri(rawPath) {
      const norm = String(rawPath || '').replace(/\\/g, '/');
      const parts = norm.split('/').map((seg, idx) => {
        if (!seg) return '';
        if (idx === 0 && /^[A-Za-z]:$/.test(seg)) return seg;
        return encodeURIComponent(seg);
      });
      const encoded = parts.join('/');
      return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
    }

    async function rctWriteRemoteRelayResponse(responseDir, requestId, envelopeObj) {
      const cleanDir = String(responseDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (!cleanDir) return { ok: false, error: 'MISSING_RESPONSE_DIR' };
      const filePath = `${cleanDir}/secure_login_response_${requestId}.json`;
      const uri = rctPathToFileUri(filePath);
      const res = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/WriteFile', {
        uri,
        content: rctUtf8ToB64(JSON.stringify(envelopeObj)),
        overwrite: true,
      }).catch(() => null);
      if (!res) return { ok: false, error: 'WRITE_FILE_FAILED' };
      return { ok: true };
    }

    async function rctDiscoverRemoteHomeDir() {
      if (rctRemoteHomeDir) return rctRemoteHomeDir;
      try {
        const wsRes = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/GetWorkspaceInfos', {}).catch(() => null);
        const infos = wsRes?.workspaceInfos || wsRes?.response?.workspaceInfos || [];
        for (const info of infos) {
          const uri = decodeURIComponent(String(info?.workspaceUri || ''));
          const mWin = /([A-Za-z]:\/Users\/[^/]+)/i.exec(uri.replace(/\\/g, '/'));
          if (mWin) { rctRemoteHomeDir = mWin[1]; return rctRemoteHomeDir; }
          const mUnix = /(\/(?:Users|home)\/[^/]+)/.exec(uri);
          if (mUnix) { rctRemoteHomeDir = mUnix[1]; return rctRemoteHomeDir; }
        }
      } catch {}
      return '';
    }

    function rctCloseSecLoginModal() {
      if (typeof rctSecLoginWipeFn === 'function') {
        try { rctSecLoginWipeFn(); } catch {}
        rctSecLoginWipeFn = null;
      }
      if (rctSecLoginModalEl) {
        rctSecLoginModalEl.remove();
        rctSecLoginModalEl = null;
      }
    }

    function rctHideSecLoginBanner() {
      if (rctSecLoginBannerEl) {
        rctSecLoginBannerEl.remove();
        rctSecLoginBannerEl = null;
      }
    }

    function rctOpenSecLoginModal(req, responseDir) {
      if (!req || !document.body) return;
      rctCloseSecLoginModal();
      const backdrop = document.createElement('div');
      backdrop.setAttribute('data-ag-ko-skip', '1');
      backdrop.style.cssText = 'position:fixed;inset:0;z-index:100010;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,0.72);backdrop-filter:blur(4px);padding:16px;box-sizing:border-box;';

      const dialog = document.createElement('div');
      dialog.style.cssText = 'width:100%;max-width:410px;border-radius:14px;border:1px solid rgba(129,140,248,0.45);background:#0f172a;color:#e2e8f0;box-shadow:0 20px 50px rgba(0,0,0,0.55);padding:18px 20px;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;';

      const hTitle = document.createElement('div');
      hTitle.style.cssText = 'font-size:15px;font-weight:700;color:#f8fafc;';
      hTitle.textContent = `🔒 ${req.label || '로그인'} 원격 보안 로그인`;

      const notice = document.createElement('div');
      notice.style.cssText = 'font-size:11.5px;line-height:1.45;color:#93c5fd;background:rgba(59,130,246,0.12);border:1px solid rgba(59,130,246,0.28);border-radius:8px;padding:8px 10px;';
      notice.textContent = '종단간 암호화(RSA-OAEP + AES-256-GCM)로 전송되며 평문은 채팅이나 네트워크에 남지 않습니다.';

      const userInput = document.createElement('input');
      userInput.type = 'text';
      userInput.autocomplete = 'off';
      userInput.placeholder = '아이디 / 이메일 입력';
      userInput.style.cssText = 'height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.32);background:rgba(15,23,42,0.85);color:#f8fafc;font-size:13px;outline:none;box-sizing:border-box;';

      const passRow = document.createElement('div');
      passRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const passInput = document.createElement('input');
      passInput.type = 'password';
      passInput.autocomplete = 'off';
      passInput.placeholder = '비밀번호 입력';
      passInput.style.cssText = 'flex:1;height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.32);background:rgba(15,23,42,0.85);color:#f8fafc;font-size:13px;outline:none;box-sizing:border-box;';
      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.textContent = '보기';
      eyeBtn.style.cssText = 'height:34px;padding:0 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.8);color:#cbd5e1;font-size:11.5px;font-weight:600;cursor:pointer;';
      eyeBtn.addEventListener('click', () => {
        const show = passInput.type === 'password';
        passInput.type = show ? 'text' : 'password';
        eyeBtn.textContent = show ? '숨기기' : '보기';
      });
      passRow.append(passInput, eyeBtn);

      const saveRow = document.createElement('label');
      saveRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1;cursor:pointer;user-select:none;';
      const saveChk = document.createElement('input');
      saveChk.type = 'checkbox';
      saveChk.checked = true;
      const saveTxt = document.createElement('span');
      saveTxt.textContent = '이후 같은 로그인에 자동 재사용 (Windows DPAPI 암호화 저장)';
      saveRow.append(saveChk, saveTxt);

      const errEl = document.createElement('div');
      errEl.style.cssText = 'display:none;font-size:11.5px;color:#fca5a5;';

      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = '취소';
      cancelBtn.style.cssText = 'height:34px;padding:0 14px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:12.5px;font-weight:600;cursor:pointer;';
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.textContent = '암호화 전송 & 로그인';
      submitBtn.style.cssText = 'height:34px;padding:0 16px;border-radius:8px;border:1px solid rgba(99,102,241,0.7);background:#4f46e5;color:#ffffff;font-size:12.5px;font-weight:600;cursor:pointer;';

      const wipeInputs = () => { userInput.value = ''; passInput.value = ''; };
      rctSecLoginWipeFn = wipeInputs;
      let submitting = false;

      cancelBtn.addEventListener('click', () => {
        if (submitting) return;
        wipeInputs();
        rctSecLoginDismissed.add(req.requestId);
        rctCloseSecLoginModal();
        rctHideSecLoginBanner();
        rctSecLoginActiveReq = null;
        void rctWriteRemoteRelayResponse(responseDir, req.requestId, { version: 1, requestId: req.requestId, cancelled: true });
      });

      const doSubmit = async () => {
        if (submitting) return;
        const u = userInput.value;
        const p = passInput.value;
        if (!p) {
          errEl.textContent = '비밀번호를 입력해 주세요.';
          errEl.style.display = 'block';
          return;
        }
        submitting = true;
        errEl.style.display = 'none';
        submitBtn.disabled = true;
        cancelBtn.disabled = true;
        submitBtn.textContent = '암호화 전송 중...';
        try {
          const envelope = await rctEncryptRelayEnvelope(req, {
            requestId: req.requestId,
            username: u,
            password: p,
            saveForReuse: saveChk.checked,
          });
          wipeInputs();
          const writeRes = await rctWriteRemoteRelayResponse(responseDir, req.requestId, envelope);
          if (writeRes && writeRes.ok) {
            rctSecLoginDismissed.add(req.requestId);
            rctCloseSecLoginModal();
            rctHideSecLoginBanner();
            rctSecLoginActiveReq = null;
          } else {
            errEl.textContent = '원격 PC로 암호화 응답 전송에 실패했습니다.';
            errEl.style.display = 'block';
            submitBtn.disabled = false;
            cancelBtn.disabled = false;
            submitBtn.textContent = '암호화 전송 & 로그인';
          }
        } catch {
          wipeInputs();
          errEl.textContent = '종단간 암호화 처리에 실패했습니다.';
          errEl.style.display = 'block';
          submitBtn.disabled = false;
          cancelBtn.disabled = false;
          submitBtn.textContent = '암호화 전송 & 로그인';
        } finally {
          submitting = false;
        }
      };

      submitBtn.addEventListener('click', () => { void doSubmit(); });
      passInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); void doSubmit(); }
      });

      btnRow.append(cancelBtn, submitBtn);
      dialog.append(hTitle, notice, userInput, passRow, saveRow, errEl, btnRow);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);
      rctSecLoginModalEl = backdrop;
      setTimeout(() => { try { userInput.focus(); } catch {} }, 30);
    }

    function rctShowSecLoginBanner(req, responseDir) {
      if (!req || !document.body) return;
      if (rctSecLoginActiveReq && rctSecLoginActiveReq.requestId === req.requestId && rctSecLoginBannerEl) return;
      if (rctSecLoginActiveReq && rctSecLoginActiveReq.requestId !== req.requestId) {
        rctCloseSecLoginModal();
      }
      rctSecLoginActiveReq = req;
      rctHideSecLoginBanner();

      const wrap = document.createElement('div');
      wrap.setAttribute('data-ag-ko-skip', '1');
      wrap.style.cssText = 'position:fixed;bottom:92px;left:50%;transform:translateX(-50%);z-index:99990;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;border:1px solid rgba(129,140,248,0.55);background:rgba(15,23,42,0.96);color:#f8fafc;box-shadow:0 10px 28px rgba(0,0,0,0.45);backdrop-filter:blur(8px);max-width:520px;box-sizing:border-box;';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.textContent = `🔒 [${req.label || '로그인'}] 보안 로그인 입력`;
      openBtn.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:8px;border:1px solid rgba(99,102,241,0.65);background:#4f46e5;color:#ffffff;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap;';
      openBtn.addEventListener('click', () => rctOpenSecLoginModal(req, responseDir));

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.textContent = '취소';
      dismissBtn.style.cssText = 'padding:6px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.75);color:#cbd5e1;font-size:12px;font-weight:600;cursor:pointer;';
      dismissBtn.addEventListener('click', () => {
        rctSecLoginDismissed.add(req.requestId);
        rctHideSecLoginBanner();
        rctSecLoginActiveReq = null;
        void rctWriteRemoteRelayResponse(responseDir, req.requestId, { version: 1, requestId: req.requestId, cancelled: true });
      });

      wrap.append(openBtn, dismissBtn);
      document.body.appendChild(wrap);
      rctSecLoginBannerEl = wrap;
    }

    async function rctPollRemoteSecureLogin() {
      if (window !== window.top || rctSecLoginPollInFlight) return;
      if (!rctProxySpy.url || !rctProxySpy.uuid) return;
      rctSecLoginPollInFlight = true;
      try {
        const homeDir = await rctDiscoverRemoteHomeDir();
        const cands = [];
        if (homeDir) cands.push(`${homeDir}/.gemini/antigravity/secure_login_pending.json`);
        cands.push('~/.gemini/antigravity/secure_login_pending.json');
        let parsed = null;
        for (const p of cands) {
          const res = await rctCallProxyRpc('/exa.language_server_pb.LanguageServerService/ReadFile', {
            path: p,
            userInitiated: true,
            maxContentBytes: 65536,
          }).catch(() => null);
          const root = res && (res.response || res);
          const b64 = String(root?.content || '').trim();
          if (b64) {
            try { parsed = JSON.parse(rctB64ToUtf8(b64)); break; } catch {}
          }
        }
        const now = Date.now();
        const list = Array.isArray(parsed?.requests)
          ? parsed.requests.filter(r => r && r.requestId && r.publicKeySpkiB64 && (!r.expiresAt || r.expiresAt > now) && !rctSecLoginDismissed.has(r.requestId))
          : [];
        if (list.length > 0) {
          const respDir = parsed.responseDir || (homeDir ? `${homeDir}/.gemini/antigravity` : '');
          rctShowSecLoginBanner(list[0], respDir);
        } else if (rctSecLoginActiveReq) {
          rctSecLoginActiveReq = null;
          rctCloseSecLoginModal();
          rctHideSecLoginBanner();
        }
      } catch {} finally {
        rctSecLoginPollInFlight = false;
      }
    }

    installPassiveThreadSniffer();
    const start = () => {
      if (!document.documentElement || !document.body) { setTimeout(start, 30); return; }
      try { styleSidebar(true); } catch {}
      observeRoot(document.documentElement);
      syncShadowObservers();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !paneCollapsed && activePaneTab === 'threads' && selectedThreadId) {
          rctEnsureThreadDetailLoaded(selectedThreadId, true);
        }
      });
      setInterval(() => {
        if (document.visibilityState === 'visible') {
          try { styleSidebar(false); } catch {}
          if (activeProjectId && RCT_UUID_EXACT_RE.test(activeProjectId)) syncRemoteThreadsForActive(false);
        }
      }, 1500);
      if (window === window.top) {
        setInterval(() => {
          if (document.visibilityState === 'visible') {
            void rctPollRemoteSecureLogin();
          }
        }, 2500);
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  } catch (e) {
    try { console.warn('[ag-ko] remote_project_mode failed', e); } catch {}
  }
})();
