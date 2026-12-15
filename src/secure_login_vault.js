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

function decryptRelayEnvelope(envelope, privateKeyPem, expectedRequestId) {
  if (!envelope || typeof envelope !== 'object') {
    throw makeError('INVALID_ENVELOPE', '암호화 봉투 형식이 올바르지 않습니다.');
  }
  if (!privateKeyPem || typeof privateKeyPem !== 'string') {
    throw makeError('MISSING_PRIVATE_KEY', '복호화 개인키가 없습니다.');
  }
  if (expectedRequestId && envelope.requestId !== expectedRequestId) {
    throw makeError('REQUEST_ID_MISMATCH', '요청 ID가 일치하지 않습니다.');
  }
  const encKeyBuf = Buffer.from(String(envelope.encKeyB64 || ''), 'base64');
  const ivBuf = Buffer.from(String(envelope.ivB64 || ''), 'base64');
  const ctWithTagBuf = Buffer.from(String(envelope.ciphertextB64 || ''), 'base64');
  if (encKeyBuf.length === 0 || ivBuf.length !== 12 || ctWithTagBuf.length < 17) {
    throw makeError('INVALID_ENVELOPE', '암호화 봉투 길이가 유효하지 않습니다.');
  }
  const aesKey = crypto.privateDecrypt(
    {
      key: privateKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    encKeyBuf
  );
  if (aesKey.length !== 32) {
    throw makeError('INVALID_AES_KEY', '복호화된 세션 키 길이가 올바르지 않습니다.');
  }
  const authTag = ctWithTagBuf.subarray(ctWithTagBuf.length - 16);
  const ciphertext = ctWithTagBuf.subarray(0, ctWithTagBuf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, ivBuf);
  decipher.setAuthTag(authTag);
  const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const parsed = JSON.parse(plainBuf.toString('utf8'));
  if (!parsed || typeof parsed !== 'object') {
    throw makeError('INVALID_PAYLOAD', '복호화된 페이로드 형식이 올바르지 않습니다.');
  }
  if (expectedRequestId && parsed.requestId !== expectedRequestId) {
    throw makeError('REQUEST_ID_MISMATCH', '복호화된 페이로드의 requestId가 일치하지 않습니다.');
  }
  return parsed;
}

function createSecureLoginVault({
  filePath = DEFAULT_VAULT_FILE,
  safeStorage = null,
  ttlMs = DEFAULT_PENDING_TTL_MS,
  relayDir = null,
} = {}) {
  const pendingRequests = new Map();
  const effectiveRelayDir = relayDir || path.dirname(filePath);
  const pendingRelayFile = path.join(effectiveRelayDir, 'secure_login_pending.json');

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
    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      // ENOENT(최초 생성 전)만 빈 저장소로 취급한다. 권한/IO 오류 시 기존 데이터를 덮어쓰지 않도록 즉시 예외를 던진다.
      if (err && err.code === 'ENOENT') {
        return { version: 1, entries: [] };
      }
      throw makeError('VAULT_READ_ERROR', `보안 로그인 저장소를 읽지 못했습니다: ${err?.message || err}`);
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.entries)) {
        return { version: 1, entries: parsed.entries };
      }
    } catch {}
    throw makeError('VAULT_READ_ERROR', '보안 로그인 저장소 JSON이 손상되어 기존 데이터 보호를 위해 쓰기를 중단했습니다.');
  }

  function writeStore(store) {
    atomicWriteJson(filePath, { version: 1, entries: store.entries }, { mode: 0o600 });
  }

  function syncPendingRelayFile() {
    try {
      if (pendingRequests.size === 0) {
        if (fs.existsSync(pendingRelayFile)) fs.unlinkSync(pendingRelayFile);
        return;
      }
      const requests = [];
      for (const item of pendingRequests.values()) {
        requests.push({
          requestId: item.requestId,
          label: item.label,
          domain: item.domain,
          publicKeySpkiB64: item.publicKeySpkiB64,
          createdAt: item.createdAt,
          expiresAt: item.expiresAt,
        });
      }
      atomicWriteJson(pendingRelayFile, {
        version: 1,
        responseDir: effectiveRelayDir.replace(/\\/g, '/'),
        requests,
      }, { mode: 0o600 });
    } catch {}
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
    try {
      const store = readStore();
      return store.entries.map(toMeta);
    } catch {
      return [];
    }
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
    let changed = false;
    for (const [reqId, item] of pendingRequests.entries()) {
      if (item.expiresAt <= now) {
        if (item.timer) clearTimeout(item.timer);
        pendingRequests.delete(reqId);
        changed = true;
        try {
          item.resolve({
            ok: false,
            error: 'TIMEOUT',
            message: '보안 로그인 입력 시간이 초과되었습니다.',
          });
        } catch {}
      }
    }
    if (changed) syncPendingRelayFile();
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

    // 원격(PC 원격/모바일) 종단간 암호화 릴레이용 임시 2048-bit RSA-OAEP 키쌍 (개인키는 메모리에만 보관)
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const publicKeySpkiB64 = Buffer.from(publicKey).toString('base64');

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
      syncPendingRelayFile();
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
      mode: spec.mode === 'chrome' ? 'chrome' : 'desktop',
      fillSpec,
      publicKeySpkiB64,
      privateKeyPem: privateKey,
      createdAt,
      expiresAt,
      resolve: resolveFn,
      timer,
    };
    pendingRequests.set(requestId, record);
    syncPendingRelayFile();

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

  function peekPendingRequest(requestId) {
    purgeExpiredPending();
    return pendingRequests.get(requestId) || null;
  }

  function takePendingRequest(requestId) {
    purgeExpiredPending();
    const item = pendingRequests.get(requestId);
    if (!item) return null;
    if (item.timer) clearTimeout(item.timer);
    pendingRequests.delete(requestId);
    syncPendingRelayFile();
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
    syncPendingRelayFile();
  }

  return {
    filePath,
    relayDir: effectiveRelayDir,
    pendingRelayFile,
    listMetadata,
    saveEntry,
    getDecryptedEntry,
    deleteEntry,
    createPendingRequest,
    listPendingRequests,
    peekPendingRequest,
    takePendingRequest,
    cancelPendingRequest,
    dispose,
  };
}

module.exports = {
  DEFAULT_VAULT_FILE,
  DEFAULT_PENDING_TTL_MS,
  decryptRelayEnvelope,
  createSecureLoginVault,
};
