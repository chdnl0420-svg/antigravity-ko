// Antigravity 한글화 패치 적용 / 복원
//   적용: node patch.js
//   복원: node patch.js --restore
// 외부 패키지 없이 app.asar 를 직접 읽고 다시 묶는다.
'use strict';
// Antigravity.exe 를 Node 대신 쓸 때(ELECTRON_RUN_AS_NODE=1) .asar 파일을 일반 파일로 다루게 한다.
process.noAsar = true;
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const { PATCH_FOLDER, copyPatch } = require('./src/update_files');

const HERE = __dirname;
const APP_DIR = process.env.ANTIGRAVITY_DIR || (path.basename(HERE) === PATCH_FOLDER
  ? path.dirname(HERE) : path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity'));
const RES = path.join(APP_DIR, 'resources');
const ASAR = path.join(RES, 'app.asar');
const BACKUP = path.join(RES, 'app.asar.ko-backup');
const MARK = 'dist/ko_main.js';

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms));
  } catch {
    const end = Date.now() + Math.max(1, ms);
    while (Date.now() < end) {}
  }
}

function running() {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq Antigravity.exe" /FO CSV /NH', { encoding: 'utf8' });
    // 이 스크립트를 Antigravity.exe 로 돌리는 경우 자기 자신은 빼고 센다.
    return out.split(/\r?\n/).some(l => {
      const m = /^"Antigravity\.exe","(\d+)"/i.exec(l.trim());
      return m && Number(m[1]) !== process.pid;
    });
  } catch { return false; }
}

function waitUntilNotRunning(maxWaitMs = 2500) {
  const deadline = Date.now() + maxWaitMs;
  while (running()) {
    if (Date.now() >= deadline) return false;
    sleepSync(400);
  }
  return true;
}

function renameWithRetry(srcPath, destPath, maxAttempts = 10, waitMs = 300) {
  let lastErr = null;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      fs.renameSync(srcPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = err && err.code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err;
      if (i + 1 < maxAttempts) sleepSync(waitMs);
    }
  }
  throw lastErr;
}

function readAsar(file) {
  const buf = fs.readFileSync(file);
  const headerPickleSize = buf.readUInt32LE(4);
  const strLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + strLen));
  const base = 8 + headerPickleSize;
  return { buf, header, base };
}

function walk(node, p, cb) {
  for (const [name, v] of Object.entries(node.files || {})) {
    const fp = p ? p + '/' + name : name;
    if (v.files) walk(v, fp, cb); else cb(fp, v);
  }
}

function getNode(header, fp) {
  let n = header;
  for (const part of fp.split('/')) { if (!n.files || !n.files[part]) return null; n = n.files[part]; }
  return n;
}

function integrity(data) {
  const blockSize = 4 * 1024 * 1024;
  const blocks = [];
  for (let i = 0; i < data.length; i += blockSize) blocks.push(crypto.createHash('sha256').update(data.subarray(i, i + blockSize)).digest('hex'));
  if (!blocks.length) blocks.push(crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex'));
  return { algorithm: 'SHA256', hash: crypto.createHash('sha256').update(data).digest('hex'), blockSize, blocks };
}

function writeAsar(out, header, contents /* Map fp -> Buffer */) {
  const order = [];
  let offset = 0;
  walk(header, '', (fp, node) => {
    if (node.unpacked || node.link) return;
    const data = contents.get(fp);
    node.offset = String(offset);
    node.size = data.length;
    if (node.integrity) node.integrity = integrity(data);
    offset += data.length;
    order.push(data);
  });
  const str = Buffer.from(JSON.stringify(header), 'utf8');
  const pad = (4 - (str.length % 4)) % 4;
  const headerPickle = Buffer.alloc(8 + str.length + pad);
  headerPickle.writeUInt32LE(4 + str.length + pad, 0);
  headerPickle.writeUInt32LE(str.length, 4);
  str.copy(headerPickle, 8);
  const sizePickle = Buffer.alloc(8);
  sizePickle.writeUInt32LE(4, 0);
  sizePickle.writeUInt32LE(headerPickle.length, 4);
  const fd = fs.openSync(out, 'w');
  fs.writeSync(fd, sizePickle); fs.writeSync(fd, headerPickle);
  for (const d of order) fs.writeSync(fd, d);
  fs.closeSync(fd);
}

function restore() {
  if (!fs.existsSync(BACKUP)) { console.log('백업이 없어요. 이미 원본 상태일 수 있어요.'); return; }
  fs.copyFileSync(BACKUP, ASAR);
  console.log('원본으로 되돌렸어요:', ASAR);
}

function patchUpdater(contents, dict) {
  const updater = contents.get('dist/updater.js')?.toString('utf8');
  const begin = "if (process.platform === 'win32' && updater.installerPath) {";
  const shutdown = "const { killLanguageServer } = await Promise.resolve().then(() => __importStar(require('./languageServer')));";
  const install = 'electron_updater_1.autoUpdater.quitAndInstall(isSilent, true);';
  const failed = 'if (!launched) {';
  const label = 'item.label = step;';
  const check = 'function checkForUpdates(isManual = false) {';
  if (!updater || ![begin, shutdown, failed, label, check].every(anchor => updater.split(anchor).length === 2) ||
      updater.split(install).length !== 3 ||
      !contents.get('node_modules/electron-updater/out/NsisUpdater.js')?.includes('this.spawnLog(installerPath, args)')) return false;

  const title = '업데이트 & 패치';
  const checkTitle = `${title} 확인`;
  Object.assign(dict, {
    'Update Available': title, 'Restart to Update': title, 'Install Update': title,
    'Update Anyway': title, 'Check for Updates': checkTitle,
  });

  // All native install entry points share this official Windows updater branch.
  const updated = updater.replace(begin, `${begin}\n        let koUpdate;`)
    .replace(shutdown, `koUpdate = !isSilent ? await require('./update_patch_main').prepare(updater, getLastState().update?.version) : null;
            if (!isSilent && !koUpdate) return;
            ${shutdown}`)
    .replace(install, `if (koUpdate) koUpdate.install(); else ${install}`)
    .replace(failed, `${failed}\n                koUpdate?.dispose();`)
    .replace(check, `${check}
    if (isManual && getLastState().type === types_1.UpdateState.Ready && electron_updater_1.autoUpdater.installerPath) {
        void quitAndInstall();
        return;
    }`)
    .replace(label, `item.label = step === MenuUpdateStep.RestartToUpdate ? ${JSON.stringify(title)}
            : step === MenuUpdateStep.CheckForUpdates ? ${JSON.stringify(checkTitle)} : step;`);
  contents.set('dist/updater.js', Buffer.from(updated, 'utf8'));
  return true;
}

function fetchRemoteHeadShaSync() {
  // 구버전 self_update_worker.ps1이 AG_KO_COMMIT_SHA 없이 ZIP에서 patch.js를 호출할 때
  // ko_patch_meta.json이 비어 있지 않도록 GitHub 최신 커밋 SHA를 동기 보완한다(오프라인이면 조용히 빈 문자열 반환).
  try {
    const out = execSync(
      'curl.exe -fsSL --max-time 4 -H "User-Agent: antigravity-ko-patch" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/chdnl0420-svg/antigravity-ko/commits/main"',
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }
    );
    const m = /"sha"\s*:\s*"([a-f0-9]{40})"/i.exec(out || '');
    if (m) return m[1].toLowerCase();
  } catch {}
  return '';
}

function currentCommit() {
  const envSha = String(process.env.AG_KO_COMMIT_SHA || '').trim();
  if (/^[a-f0-9]{7,40}$/i.test(envSha)) return envSha.toLowerCase();
  try {
    const out = execSync('git rev-parse HEAD', { cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (/^[a-f0-9]{40}$/i.test(out)) return out.toLowerCase();
  } catch {}
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(HERE, 'ko_patch_meta.json'), 'utf8'));
    if (typeof meta?.commit === 'string' && /^[a-f0-9]{7,40}$/i.test(meta.commit)) return meta.commit.toLowerCase();
  } catch {}
  return fetchRemoteHeadShaSync();
}

function savePatchCopy(metaJson) {
  const folder = path.join(APP_DIR, PATCH_FOLDER);
  const staging = fs.mkdtempSync(path.join(APP_DIR, '.ko-patch-'));
  const next = path.join(staging, 'next');
  const previous = path.join(staging, 'previous');
  try {
    copyPatch(HERE, next);
    if (metaJson) fs.writeFileSync(path.join(next, 'ko_patch_meta.json'), metaJson, 'utf8');
    if (fs.existsSync(folder)) fs.renameSync(folder, previous);
    try { fs.renameSync(next, folder); }
    catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, folder);
      throw error;
    }
  } finally {
    // Preserve the previous copy if Windows prevented rolling the rename back.
    if (!fs.existsSync(previous) || fs.existsSync(folder)) fs.rmSync(staging, { recursive: true, force: true });
  }
}

function apply() {
  const cur = readAsar(ASAR);
  const patched = !!getNode(cur.header, MARK);
  if (!patched) {
    fs.copyFileSync(ASAR, BACKUP); // 원본(또는 업데이트된 새 원본)을 백업
    console.log('원본 백업:', BACKUP);
  } else if (!fs.existsSync(BACKUP)) {
    throw new Error('이미 패치된 app.asar 인데 백업이 없어요. 앱을 재설치한 뒤 다시 실행하세요.');
  }
  const src = readAsar(BACKUP);
  const contents = new Map();
  walk(src.header, '', (fp, node) => {
    if (node.unpacked || node.link) return;
    const o = src.base + Number(node.offset);
    contents.set(fp, src.buf.subarray(o, o + node.size));
  });

  const dict = JSON.parse(fs.readFileSync(path.join(HERE, 'data', 'dict.json'), 'utf8'));
  const tpls = JSON.parse(fs.readFileSync(path.join(HERE, 'data', 'templates.json'), 'utf8'));
  const autoRepatch = patchUpdater(contents, dict);

  // 1) 화면(preload) 번역 스크립트 덧붙이기 — 샌드박스 preload 라 require 대신 직접 넣는다.
  const models = fs.readFileSync(path.join(HERE, 'data', 'models.json'), 'utf8');
  JSON.parse(models); // 형식 확인
  const rtBase = fs.readFileSync(path.join(HERE, 'src', 'renderer_translator.js'), 'utf8')
    .replace('/*__DICT__*/{}', () => JSON.stringify(dict))
    .replace('/*__TPL__*/[]', () => JSON.stringify(tpls)) + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'model_info.js'), 'utf8')
      .replace('/*__MODELS__*/{ families: [] }', () => models) + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'autoscroll.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'usage_gauge.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'ask_question_nav.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'hide_system_messages.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'thought_leak_fold.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'turbo_approve.js'), 'utf8');
  const rt = rtBase + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'remote_media.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'sidebar_tabs.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'project_mode.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'patch_self_update.js'), 'utf8');
  const pre = contents.get('dist/preload.js');
  if (!pre) throw new Error('dist/preload.js 를 찾지 못했어요. 앱 구조가 바뀌었을 수 있어요.');
  contents.set('dist/preload.js', Buffer.concat([pre, Buffer.from('\n' + rt, 'utf8')]));

  // 2) 메인 프로세스: ko_main.js 를 main.js 맨 앞에서 불러오기
  const main = contents.get('dist/main.js').toString('utf8');
  const inj = 'try { require("./ko_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n' +
    'try { require("./turbo_approve_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n' +
    'try { require("./sidebar_tabs_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n' +
    'try { require("./project_mode_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n' +
    'try { require("./computer_use_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n' +
    'try { require("./patch_self_update_main.js"); } catch (e) { console.warn("[ag-ko]", e); }\n';
  const mainNew = main.replace(/^(["']use strict["'];?\s*\n)?/, m => m + inj);
  contents.set('dist/main.js', Buffer.from(mainNew, 'utf8'));

  // 3) 새 파일 추가
  const header = src.header; // 백업 버퍼에서 새로 읽은 것이라 바로 고쳐도 됨
  const dist = getNode(header, 'dist');
  const addFile = (name, data) => {
    const node = { size: data.length, offset: '0' };
    if (getNode(header, 'dist/main.js').integrity) node.integrity = integrity(data);
    dist.files[name] = node;
    contents.set('dist/' + name, data);
  };
  const metaJson = JSON.stringify({ commit: currentCommit(), builtAt: new Date().toISOString() });
  addFile('ko_main.js', fs.readFileSync(path.join(HERE, 'src', 'ko_main.js')));
  addFile('turbo_approve_main.js', fs.readFileSync(path.join(HERE, 'src', 'turbo_approve_main.js')));
  addFile('sidebar_tabs_main.js', fs.readFileSync(path.join(HERE, 'src', 'sidebar_tabs_main.js')));
  addFile('project_mode_main.js', fs.readFileSync(path.join(HERE, 'src', 'project_mode_main.js')));
  addFile('ct_compact_guard.js', fs.readFileSync(path.join(HERE, 'src', 'ct_compact_guard.js')));
  addFile('ntfy_notifier.js', fs.readFileSync(path.join(HERE, 'src', 'ntfy_notifier.js')));
  addFile('computer_use_main.js', fs.readFileSync(path.join(HERE, 'src', 'computer_use_main.js')));
  addFile('computer_use_setup.js', fs.readFileSync(path.join(HERE, 'src', 'computer_use_setup.js')));
  addFile('computer_use_mcp.js', fs.readFileSync(path.join(HERE, 'src', 'computer_use_mcp.js')));
  addFile('computer_use_stream.js', fs.readFileSync(path.join(HERE, 'src', 'computer_use_stream.js')));
  addFile('secure_login_vault.js', fs.readFileSync(path.join(HERE, 'src', 'secure_login_vault.js')));
  addFile('computer_use_worker.ps1', fs.readFileSync(path.join(HERE, 'src', 'computer_use_worker.ps1')));
  addFile('computer_use_launcher.cs', fs.readFileSync(path.join(HERE, 'src', 'computer_use_launcher.cs')));
  addFile('antigravity.ico', fs.readFileSync(path.join(HERE, 'assets', 'antigravity.ico')));
  const ruleSrcPath = path.join(HERE, 'rules', 'computer-use.md');
  if (fs.existsSync(ruleSrcPath)) {
    addFile('computer-use.md', fs.readFileSync(ruleSrcPath));
  }
  const ctGuardRulePath = path.join(HERE, 'rules', 'ct-persistent-guard.md');
  if (fs.existsSync(ctGuardRulePath)) {
    addFile('ct-persistent-guard.md', fs.readFileSync(ctGuardRulePath));
  }
  const koRespRulePath = path.join(HERE, 'rules', 'korean-response.md');
  if (fs.existsSync(koRespRulePath)) {
    addFile('korean-response.md', fs.readFileSync(koRespRulePath));
  }
  const streamSkillPath = path.join(HERE, 'skills', 'stream-computer-use', 'SKILL.md');
  if (fs.existsSync(streamSkillPath)) {
    addFile('stream-computer-use-SKILL.md', fs.readFileSync(streamSkillPath));
  }
  addFile('patch_self_update_main.js', fs.readFileSync(path.join(HERE, 'src', 'patch_self_update_main.js')));
  addFile('self_update_worker.ps1', fs.readFileSync(path.join(HERE, 'src', 'self_update_worker.ps1')));
  addFile('update_patch_launcher.vbs', fs.readFileSync(path.join(HERE, 'src', 'update_patch_launcher.vbs')));
  addFile('update_files.js', fs.readFileSync(path.join(HERE, 'src', 'update_files.js')));
  const rcPreload = 'window.__agKoRemotePreload = true;\n' + rtBase + '\n' +
    fs.readFileSync(path.join(HERE, 'src', 'remote_project_mode.js'), 'utf8');
  addFile('ko_patch_meta.json', Buffer.from(metaJson, 'utf8'));
  addFile('remote_control_preload.js', Buffer.from(rcPreload, 'utf8'));
  if (autoRepatch) {
    addFile('update_patch_main.js', fs.readFileSync(path.join(HERE, 'src', 'update_patch_main.js')));
  }
  addFile('ko_dict.json', Buffer.from(JSON.stringify(dict), 'utf8'));

  const tmp = ASAR + '.ko-tmp';
  writeAsar(tmp, header, contents);

  // 검증: 다시 읽어 바뀌지 않은 파일과 바뀐 파일을 비교
  const chk = readAsar(tmp);
  let bad = 0;
  walk(chk.header, '', (fp, node) => {
    if (node.unpacked || node.link) return;
    const o = chk.base + Number(node.offset);
    if (!chk.buf.subarray(o, o + node.size).equals(contents.get(fp))) bad++;
  });
  if (bad) { fs.unlinkSync(tmp); throw new Error('검증 실패: 파일 ' + bad + '개가 어긋나요. 적용하지 않았어요.'); }
function installBundledAssets() {
  try {
    const { setupComputerUse } = require('./src/computer_use_setup');
    setupComputerUse({
      homeDir: os.homedir(),
      srcDir: path.join(HERE, 'src'),
      assetsDir: path.join(HERE, 'assets'),
      rulesDir: path.join(HERE, 'rules'),
      skillsDir: path.join(HERE, 'skills'),
      antigravityExe: path.join(APP_DIR, 'Antigravity.exe'),
    });
  } catch (e) {
    console.warn('computer-use 자동 설정 건너뜀:', e && e.message || e);
  }
}

  try {
    savePatchCopy(metaJson);
    renameWithRetry(tmp, ASAR);
    installBundledAssets();
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
  console.log(`적용 완료: 문구 ${Object.keys(dict).length}개, 템플릿 ${tpls.length}개`);
}

if (!waitUntilNotRunning(2500)) {
  console.error('Antigravity 가 실행 중이에요. 완전히 종료한 뒤 다시 실행하세요.');
  process.exit(1);
}
if (process.argv.includes('--restore')) restore(); else apply();
