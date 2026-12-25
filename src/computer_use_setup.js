'use strict';

// Antigravity 컴퓨터 사용(Computer Use) 자동 초기 설정 공용 모듈
// patch.js (설치 시점)와 computer_use_main.js (앱 시작 시점) 양쪽에서 공통으로 사용한다.
// Electron에 의존하지 않는 순수 Node 표준 모듈만 사용한다.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function atomicWriteJson(filePath, obj, options = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    const writeOpts = { encoding: 'utf8' };
    if (typeof options.mode === 'number') writeOpts.mode = options.mode;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', writeOpts);
    if (typeof options.mode === 'number') {
      try { fs.chmodSync(tmp, options.mode); } catch {}
    }
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function detectSystemNode() {
  try {
    execFileSync('node', ['-v'], { windowsHide: true, stdio: 'ignore', timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

function resolveMcpRuntime({ mcpScriptPath, antigravityExe, hasNode } = {}) {
  const nodeAvailable = typeof hasNode === 'boolean' ? hasNode : detectSystemNode();
  if (nodeAvailable) {
    return {
      command: 'node',
      args: [mcpScriptPath],
    };
  }
  const exe = String(antigravityExe || '').trim();
  if (exe && fs.existsSync(exe)) {
    return {
      command: exe,
      args: [mcpScriptPath],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    };
  }
  return {
    command: 'node',
    args: [mcpScriptPath],
  };
}

function isSameMcpEntry(a, b) {
  if (!a || !b) return false;
  if (a.command !== b.command) return false;
  const argsA = Array.isArray(a.args) ? a.args : [];
  const argsB = Array.isArray(b.args) ? b.args : [];
  if (argsA.length !== argsB.length) return false;
  for (let i = 0; i < argsA.length; i++) {
    if (argsA[i] !== argsB[i]) return false;
  }
  const envA = a.env && typeof a.env === 'object' ? a.env : {};
  const envB = b.env && typeof b.env === 'object' ? b.env : {};
  const keysA = Object.keys(envA).sort();
  const keysB = Object.keys(envB).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (k !== keysB[i] || envA[k] !== envB[k]) return false;
  }
  return true;
}

function registerMcpInFile(cfgPath, desired) {
  let parsed = {};
  if (fs.existsSync(cfgPath)) {
    try {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      if (raw && raw.trim()) {
        parsed = JSON.parse(raw) || {};
      }
    } catch {
      // 사용자가 손상된 JSON을 갖고 있으면 기존 파일을 망가뜨리지 않고 건너뛴다.
      return false;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || Array.isArray(parsed.mcpServers)) {
    parsed.mcpServers = {};
  }
  const prev = parsed.mcpServers['antigravity-computer-use'];
  if (isSameMcpEntry(prev, desired)) {
    return false;
  }
  parsed.mcpServers['antigravity-computer-use'] = desired;
  atomicWriteJson(cfgPath, parsed);
  return true;
}

function normalizeSettings(raw) {
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    ...base,
    enabled: typeof base.enabled === 'boolean' ? base.enabled : true,
    streamingEnabled: base.streamingEnabled === true,
    geminiApiKey: typeof base.geminiApiKey === 'string' ? base.geminiApiKey.trim() : '',
  };
}

function ensureDefaultSettings(settingsPath) {
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // 기존 enabled, streamingEnabled, geminiApiKey 등 사용자 설정 필드를 그대로 보존한다.
        return normalizeSettings(parsed);
      }
    }
  } catch {}
  const defaults = { enabled: true, streamingEnabled: false, geminiApiKey: '' };
  atomicWriteJson(settingsPath, defaults, { mode: 0o600 });
  return defaults;
}

function copyFileIfChanged(src, dst) {
  if (!src || !fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    if (fs.existsSync(dst)) {
      const a = fs.readFileSync(src);
      const b = fs.readFileSync(dst);
      if (a.equals(b)) return false;
    }
  } catch {}
  fs.copyFileSync(src, dst);
  return true;
}

function syncRuntimeFiles({ runtimeDir, srcDir, assetsDir } = {}) {
  fs.mkdirSync(runtimeDir, { recursive: true });
  const pairs = [
    [path.join(srcDir, 'computer_use_worker.ps1'), path.join(runtimeDir, 'computer_use_worker.ps1')],
    [path.join(srcDir, 'computer_use_mcp.js'), path.join(runtimeDir, 'computer_use_mcp.js')],
    [path.join(srcDir, 'computer_use_stream.js'), path.join(runtimeDir, 'computer_use_stream.js')],
    [path.join(srcDir, 'computer_use_launcher.cs'), path.join(runtimeDir, 'computer_use_launcher.cs')],
    [path.join(srcDir, 'antigravity.ico'), path.join(runtimeDir, 'antigravity.ico')],
  ];
  for (const [src, dst] of pairs) {
    copyFileIfChanged(src, dst);
  }
  const icoDst = path.join(runtimeDir, 'antigravity.ico');
  if (assetsDir) {
    const assetIco = path.join(assetsDir, 'antigravity.ico');
    if (fs.existsSync(assetIco)) copyFileIfChanged(assetIco, icoDst);
  }
}

function syncRulesFile({ homeDir, rulesDir, fallbackFile, lang } = {}) {
  const dstDir = path.join(homeDir, '.gemini', 'config', 'rules');
  const isEnOnly = String(lang || '').trim().toLowerCase().startsWith('en');
  let changed = false;
  const cuCandidates = [];
  if (rulesDir) cuCandidates.push(path.join(rulesDir, 'computer-use.md'));
  if (fallbackFile) cuCandidates.push(fallbackFile);
  const srcRule = cuCandidates.find(p => p && fs.existsSync(p));
  if (srcRule && copyFileIfChanged(srcRule, path.join(dstDir, 'computer-use.md'))) {
    changed = true;
  }
  const ctCandidates = [];
  if (rulesDir) ctCandidates.push(path.join(rulesDir, 'ct-persistent-guard.md'));
  if (fallbackFile) ctCandidates.push(path.join(path.dirname(fallbackFile), 'ct-persistent-guard.md'));
  const srcCtRule = ctCandidates.find(p => p && fs.existsSync(p));
  if (srcCtRule && copyFileIfChanged(srcCtRule, path.join(dstDir, 'ct-persistent-guard.md'))) {
    changed = true;
  }
  const dstKoRule = path.join(dstDir, 'korean-response.md');
  if (!isEnOnly) {
    const koCandidates = [];
    if (rulesDir) koCandidates.push(path.join(rulesDir, 'korean-response.md'));
    if (fallbackFile) koCandidates.push(path.join(path.dirname(fallbackFile), 'korean-response.md'));
    const srcKoRule = koCandidates.find(p => p && fs.existsSync(p));
    if (srcKoRule && copyFileIfChanged(srcKoRule, dstKoRule)) {
      changed = true;
    }
  } else {
    try {
      const st = fs.lstatSync(dstKoRule);
      if (st.isFile() && !st.isSymbolicLink()) {
        fs.unlinkSync(dstKoRule);
        changed = true;
      }
    } catch {}
  }
  return changed;
}

function cleanupLegacyStreamCuSkill(homeDir) {
  if (!homeDir) return { cleaned: false, error: null };
  const legacyDir = path.join(homeDir, '.gemini', 'config', 'skills', 'stream-cu');
  try {
    let dirStat;
    try {
      dirStat = fs.lstatSync(legacyDir);
    } catch (err) {
      if (err && err.code === 'ENOENT') return { cleaned: false, error: null };
      throw err;
    }
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
      return { cleaned: false, skippedReason: 'not_real_directory', error: null };
    }

    let cleaned = false;
    const legacySkillPath = path.join(legacyDir, 'SKILL.md');
    let fileStat = null;
    try {
      fileStat = fs.lstatSync(legacySkillPath);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    if (fileStat && fileStat.isFile() && !fileStat.isSymbolicLink()) {
      const content = fs.readFileSync(legacySkillPath, 'utf8');
      // 배포한 구버전 스킬(name: stream-cu)임을 확인한 뒤에만 삭제해 사용자 커스텀 파일을 보호한다.
      if (/^name:\s*stream-cu\s*$/m.test(content)) {
        fs.unlinkSync(legacySkillPath);
        cleaned = true;
      }
    }

    if (fs.readdirSync(legacyDir).length === 0) {
      fs.rmdirSync(legacyDir);
      cleaned = true;
    }
    return { cleaned, error: null };
  } catch (err) {
    const legacyCleanupError = err && err.message ? err.message : String(err);
    try { console.warn('[ag-ko] legacy stream-cu cleanup failed:', legacyCleanupError); } catch {}
    return { cleaned: false, error: legacyCleanupError };
  }
}

function syncSkillsFile({ homeDir, skillsDir, fallbackFile } = {}) {
  const candidates = [];
  if (skillsDir) candidates.push(path.join(skillsDir, 'stream-computer-use', 'SKILL.md'));
  if (fallbackFile) candidates.push(fallbackFile);
  const srcSkill = candidates.find(p => p && fs.existsSync(p));
  if (!srcSkill) return false;
  const dstSkill = path.join(homeDir, '.gemini', 'config', 'skills', 'stream-computer-use', 'SKILL.md');
  const updated = copyFileIfChanged(srcSkill, dstSkill);
  cleanupLegacyStreamCuSkill(homeDir);
  return updated;
}

function findCscExe() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function ensureLauncherExe(dir) {
  if (process.platform !== 'win32') return null;
  const csPath = path.join(dir, 'computer_use_launcher.cs');
  const icoPath = path.join(dir, 'antigravity.ico');
  const exePath = path.join(dir, 'AntigravityComputerUse.exe');
  const hashFile = path.join(dir, 'launcher.sha256');
  if (!fs.existsSync(csPath)) return null;

  let tmpExe = '';
  try {
    const h = crypto.createHash('sha256');
    h.update(fs.readFileSync(csPath));
    if (fs.existsSync(icoPath)) h.update(fs.readFileSync(icoPath));
    const desiredHash = h.digest('hex');

    if (fs.existsSync(exePath) && fs.existsSync(hashFile)) {
      const prevHash = fs.readFileSync(hashFile, 'utf8').trim();
      if (prevHash === desiredHash) return exePath;
    }

    const csc = findCscExe();
    if (!csc) return fs.existsSync(exePath) ? exePath : null;

    tmpExe = `${exePath}.${process.pid}.tmp.exe`;
    const args = ['/target:winexe', '/nologo', '/optimize+', '/utf8output', '/codepage:65001'];
    if (fs.existsSync(icoPath)) args.push(`/win32icon:${icoPath}`);
    args.push(`/out:${tmpExe}`, csPath);
    execFileSync(csc, args, { windowsHide: true, stdio: 'ignore', timeout: 15000 });
    fs.renameSync(tmpExe, exePath);
    fs.writeFileSync(hashFile, desiredHash + '\n', 'utf8');
    return exePath;
  } catch {
    try { if (tmpExe && fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe); } catch {}
    return fs.existsSync(exePath) ? exePath : null;
  }
}

function setupComputerUse(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const runtimeDir = path.join(homeDir, '.gemini', 'antigravity', 'computer-use');
  const srcDir = opts.srcDir || __dirname;
  const assetsDir = opts.assetsDir || path.join(srcDir, '..', 'assets');
  const rulesDir = opts.rulesDir || path.join(srcDir, '..', 'rules');
  const skillsDir = opts.skillsDir || path.join(srcDir, '..', 'skills');
  const fallbackRuleFile = opts.fallbackRuleFile || path.join(srcDir, 'computer-use.md');
  const fallbackSkillFile = opts.fallbackSkillFile || path.join(srcDir, 'stream-computer-use-SKILL.md');
  const mcpDst = path.join(runtimeDir, 'computer_use_mcp.js');
  const settingsPath = path.join(runtimeDir, 'settings.json');

  try { syncRuntimeFiles({ runtimeDir, srcDir, assetsDir }); } catch {}
  let launcherExe = null;
  if (!opts.skipBuildLauncher) {
    try { launcherExe = ensureLauncherExe(runtimeDir); } catch {}
  }
  let ruleUpdated = false;
  try { ruleUpdated = syncRulesFile({ homeDir, rulesDir, fallbackFile: fallbackRuleFile }); } catch {}
  let skillUpdated = false;
  try { skillUpdated = syncSkillsFile({ homeDir, skillsDir, fallbackFile: fallbackSkillFile }); } catch {}

  const desiredMcp = resolveMcpRuntime({
    mcpScriptPath: mcpDst,
    antigravityExe: opts.antigravityExe,
    hasNode: opts.hasNode,
  });

  const configPrimary = path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const configAlt = path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json');
  let mcpUpdated = false;
  try { mcpUpdated = registerMcpInFile(configPrimary, desiredMcp) || mcpUpdated; } catch {}
  try { mcpUpdated = registerMcpInFile(configAlt, desiredMcp) || mcpUpdated; } catch {}

  let settings = { enabled: true, streamingEnabled: false, geminiApiKey: '' };
  try { settings = ensureDefaultSettings(settingsPath); } catch {}

  return {
    ok: true,
    runtimeDir,
    launcherExe,
    ruleUpdated,
    skillUpdated,
    mcpUpdated,
    mcpConfig: desiredMcp,
    settings,
  };
}

module.exports = {
  atomicWriteJson,
  normalizeSettings,
  detectSystemNode,
  resolveMcpRuntime,
  registerMcpInFile,
  ensureDefaultSettings,
  syncRuntimeFiles,
  syncRulesFile,
  syncSkillsFile,
  cleanupLegacyStreamCuSkill,
  ensureLauncherExe,
  setupComputerUse,
};
