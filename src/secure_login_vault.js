'use strict';

// Antigravity 보안 로그인 암호화 저장소 (Zero-Knowledge + Windows DPAPI safeStorage)
// 아이디·비밀번호 원문은 Electron safeStorage(OS DPAPI)로 암호화해서만 저장하며,
// 외부/렌더러/MCP에는 메타데이터(id, label, domain, updatedAt)만 노출한다.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atomicWriteJson } = require('./computer_use_setup');

const DEFAULT_VAULT_FILE = path.join(os.homedir(), '.gemini', 'antigravity', 'secure_logins.json');
const DEFAULT_PENDING_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_TTL_MS = 5 * 60 * 1000;

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalizeText(val, maxLen = 160) {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function normalizeDomain(val) {
  return normalizeText(val, 200).toLowerCase();
}

function createSecureLoginVault({ filePath = DEFAULT_VAULT_FILE, safeStorage = null, ttlMs = DEFAULT_PENDING_TTL_MS } = {}) {
  const pendingRequests = new Map();

  function assertEncryptionAvailable() {
    if (
      !safeStorage ||
      typeof safeStorage.isEncryptionAvailable !== 'function' ||
      !safeStorage.isEncryptionAvailable() ||
      typeof safeStorage.encryptString !== 'function' ||
      typeof safeStorage.decryptString !== 'function'
    ) {
      throw makeError(
        'ENCRYPTION_UNAVAILABLE',
        'OS 암호화(Windows DPAPI)를 사용할 수 없어 로그인 정보를 평문으로 저장하거나 복호화할 수 없습니다.'
      );
    }
  }

  function readStore() {
    try {
      if (!fs.existsSync(filePath)) return { version: 1, entries: [] };
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.entries)) {
        return { version: 1, entries: parsed.entries };
      }
    } catch {}
    return { version: 1, entries: [] };
  }

  function writeStore(store) {
    atomicWriteJson(filePath, { version: 1, entries: store.entries }, { mode: 0o600 });
  }

  function toMeta(entry) {
    return {
      id: entry.id,
      label: entry.label,
      domain: entry.domain || '',
      updatedAt: entry.updatedAt || '',
    };
  }

  function listMetadata() {
    const store = readStore();
    return store.entries.map(toMeta);
  }

  function saveEntry({ id, label, domain, username, password } = {}) {
    assertEncryptionAvailable();
    const cleanLabel = normalizeText(label, 120);
    const cleanDomain = normalizeDomain(domain);
    const rawUser = typeof username === 'string' ? username : '';
    const rawPass = typeof password === 'string' ? password : '';
    if (!cleanLabel) {
      throw makeError('INVALID_INPUT', '저장할 로그인 이름(label)이 필요합니다.');
    }
    if (!rawPass) {
      throw makeError('INVALID_INPUT', '비밀번호가 비어 있습니다.');
    }

    const usernameEnc = safeStorage.encryptString(rawUser).toString('base64');
    const passwordEnc = safeStorage.encryptString(rawPass).toString('base64');
    const updatedAt = new Date().toISOString();

    const store = readStore();
    let idx = -1;
    if (id) {
      idx = store.entries.findIndex(e => e && e.id === id);
    }
    if (idx === -1) {
      const lowLabel = cleanLabel.toLowerCase();
      idx = store.entries.findIndex(e =>
        e &&
        String(e.label || '').toLowerCase() === lowLabel &&
        String(e.domain || '').toLowerCase() === cleanDomain
      );
    }

    const entry = {
      id: idx !== -1 ? store.entries[idx].id : `sl_${crypto.randomBytes(8).toString('hex')}`,
      label: cleanLabel,
      domain: cleanDomain,
      usernameEnc,
      passwordEnc,
      updatedAt,
    };

    if (idx !== -1) store.entries[idx] = entry;
    else store.entries.push(entry);

    writeStore(store);
    return toMeta(entry);
  }

  function getDecryptedEntry(vaultId) {
    if (!vaultId || typeof vaultId !== 'string') return null;
    assertEncryptionAvailable();
    const store = readStore();
    const entry = store.entries.find(e => e && e.id === vaultId);
    if (!entry || !entry.passwordEnc) return null;
    const username = entry.usernameEnc
      ? safeStorage.decryptString(Buffer.from(entry.usernameEnc, 'base64'))
      : '';
    const password = safeStorage.decryptString(Buffer.from(entry.passwordEnc, 'base64'));
    return {
      id: entry.id,
      label: entry.label,
      domain: entry.domain || '',
      username,
      password,
    };
  }

  function deleteEntry(vaultId) {
    if (!vaultId || typeof vaultId !== 'string') return { ok: true, deleted: false };
    const store = readStore();
    const before = store.entries.length;
    store.entries = store.entries.filter(e => e && e.id !== vaultId);
    const deleted = store.entries.length !== before;
    if (deleted) writeStore(store);
    return { ok: true, deleted };
  }

  function purgeExpiredPending() {
    const now = Date.now();
    for (const [reqId, item] of pendingRequests.entries()) {
      if (item.expiresAt <= now) {
        if (item.timer) clearTimeout(item.timer);
        pendingRequests.delete(reqId);
        try {
          item.resolve({
            ok: false,
            error: 'TIMEOUT',
            message: '보안 로그인 입력 시간이 초과되었습니다.',
          });
        } catch {}
      }
    }
  }

  function createPendingRequest(spec = {}) {
    purgeExpiredPending();
    const requestId = `slr_${crypto.randomBytes(8).toString('hex')}`;
    const cleanLabel = normalizeText(spec.label || spec.domain || '로그인', 120);
    const cleanDomain = normalizeDomain(spec.domain || '');
    const requestedMs = typeof spec.timeoutMs === 'number' && Number.isFinite(spec.timeoutMs)
      ? Math.round(spec.timeoutMs)
      : ttlMs;
    const effectiveTtl = Math.min(MAX_PENDING_TTL_MS, Math.max(20, requestedMs));
    const createdAt = Date.now();
    const expiresAt = createdAt + effectiveTtl;

    let resolveFn;
    const promise = new Promise(resolve => { resolveFn = resolve; });

    const fillSpec = {
      usernameX: typeof spec.usernameX === 'number' && Number.isFinite(spec.usernameX) ? Math.round(spec.usernameX) : undefined,
      usernameY: typeof spec.usernameY === 'number' && Number.isFinite(spec.usernameY) ? Math.round(spec.usernameY) : undefined,
      passwordX: typeof spec.passwordX === 'number' && Number.isFinite(spec.passwordX) ? Math.round(spec.passwordX) : undefined,
      passwordY: typeof spec.passwordY === 'number' && Number.isFinite(spec.passwordY) ? Math.round(spec.passwordY) : undefined,
      submitX: typeof spec.submitX === 'number' && Number.isFinite(spec.submitX) ? Math.round(spec.submitX) : undefined,
      submitY: typeof spec.submitY === 'number' && Number.isFinite(spec.submitY) ? Math.round(spec.submitY) : undefined,
      pressEnter: spec.pressEnter !== false,
    };

    const timer = setTimeout(() => {
      const cur = pendingRequests.get(requestId);
      if (!cur) return;
      pendingRequests.delete(requestId);
      try {
        cur.resolve({
          ok: false,
          error: 'TIMEOUT',
          message: '보안 로그인 입력 시간이 초과되었습니다.',
        });
      } catch {}
    }, effectiveTtl);

    const record = {
      requestId,
      label: cleanLabel,
      domain: cleanDomain,
      fillSpec,
      createdAt,
      expiresAt,
      resolve: resolveFn,
      timer,
    };
    pendingRequests.set(requestId, record);

    return {
      requestId,
      publicRequest: {
        requestId,
        label: cleanLabel,
        domain: cleanDomain,
        createdAt,
        expiresAt,
      },
      promise,
    };
  }

  function listPendingRequests() {
    purgeExpiredPending();
    const out = [];
    for (const item of pendingRequests.values()) {
      out.push({
        requestId: item.requestId,
        label: item.label,
        domain: item.domain,
        createdAt: item.createdAt,
        expiresAt: item.expiresAt,
      });
    }
    return out;
  }

  function takePendingRequest(requestId) {
    purgeExpiredPending();
    const item = pendingRequests.get(requestId);
    if (!item) return null;
    if (item.timer) clearTimeout(item.timer);
    pendingRequests.delete(requestId);
    return item;
  }

  function cancelPendingRequest(requestId, reason) {
    const item = takePendingRequest(requestId);
    if (!item) return false;
    try {
      item.resolve({
        ok: false,
        error: 'CANCELLED',
        message: reason || '사용자가 보안 로그인 입력을 취소했습니다.',
      });
    } catch {}
    return true;
  }

  function dispose() {
    for (const [reqId, item] of pendingRequests.entries()) {
      if (item.timer) clearTimeout(item.timer);
      pendingRequests.delete(reqId);
      try {
        item.resolve({
          ok: false,
          error: 'APP_CLOSING',
          message: '앱이 종료되어 보안 로그인 요청이 취소되었습니다.',
        });
      } catch {}
    }
  }

  return {
    filePath,
    listMetadata,
    saveEntry,
    getDecryptedEntry,
    deleteEntry,
    createPendingRequest,
    listPendingRequests,
    takePendingRequest,
    cancelPendingRequest,
    dispose,
  };
}

module.exports = {
  DEFAULT_VAULT_FILE,
  DEFAULT_PENDING_TTL_MS,
  createSecureLoginVault,
};
