"use strict";
/* ==== Antigravity 한글화 (main process): 네이티브 메뉴·대화상자·알림 ==== */
try {
    const electron = require('electron');
    const path = require('path');
    const fs = require('fs');
    let DICT = new Map();
    try {
        DICT = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_dict.json'), 'utf8'))));
    }
    catch (e) { console.warn('[ag-ko] dict load failed', e); }
    const ROLE_LABELS = {
        undo: '실행 취소', redo: '다시 실행', cut: '잘라내기', copy: '복사', paste: '붙여넣기',
        pasteAndMatchStyle: '서식 없이 붙여넣기', delete: '삭제', selectAll: '모두 선택',
        reload: '새로 고침', forceReload: '강력 새로 고침', toggleDevTools: '개발자 도구 전환',
        resetZoom: '실제 크기', zoomIn: '확대', zoomOut: '축소', togglefullscreen: '전체 화면 전환',
        window: '창', minimize: '최소화', close: '닫기', zoom: '확대/축소', quit: '종료', help: '도움말',
        about: 'Antigravity 정보', hide: '숨기기', hideOthers: '다른 항목 숨기기', unhide: '모두 보기',
        front: '모두 앞으로 가져오기', editMenu: '편집', viewMenu: '보기', windowMenu: '창', fileMenu: '파일',
        services: '서비스', toggleSpellChecker: '맞춤법 검사 전환', startSpeaking: '말하기 시작', stopSpeaking: '말하기 중지',
        showSubstitutions: '대치 보기', toggleSmartQuotes: '스마트 따옴표 전환', toggleSmartDashes: '스마트 대시 전환',
        toggleTextReplacement: '텍스트 대치 전환', shareMenu: '공유', recentDocuments: '최근 문서', clearRecentDocuments: '최근 문서 지우기',
        mergeAllWindows: '모든 창 합치기', moveTabToNewWindow: '탭을 새 창으로 이동', selectNextTab: '다음 탭', selectPreviousTab: '이전 탭',
        showAllTabs: '모든 탭 보기', toggleTabBar: '탭 막대 전환',
    };
    const tr = (s) => {
        if (typeof s !== 'string' || !s) return s;
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
        // 메뉴 가속기 표시(&) 제거 후 조회
        const core = m[2];
        const hit = DICT.get(core) ?? DICT.get(core.replace(/&(?=\w)/g, ''));
        return hit == null ? s : m[1] + hit + m[3];
    };
    const trItem = (it) => {
        if (!it || typeof it !== 'object') return it;
        if (it.label) it.label = tr(it.label);
        else if (it.role && ROLE_LABELS[it.role] && it.type !== 'separator') it.label = ROLE_LABELS[it.role];
        if (it.sublabel) it.sublabel = tr(it.sublabel);
        if (it.toolTip) it.toolTip = tr(it.toolTip);
        if (Array.isArray(it.submenu)) it.submenu.forEach(trItem);
        return it;
    };
    const Menu = electron.Menu;
    const origBuild = Menu.buildFromTemplate.bind(Menu);
    Menu.buildFromTemplate = (template) => {
        try { if (Array.isArray(template)) template.forEach(trItem); } catch (e) { }
        return origBuild(template);
    };
    const trOpts = (o) => {
        if (!o || typeof o !== 'object') return o;
        for (const k of ['title', 'message', 'detail', 'checkboxLabel', 'buttonLabel', 'nameFieldLabel']) if (typeof o[k] === 'string') o[k] = tr(o[k]);
        if (Array.isArray(o.buttons)) o.buttons = o.buttons.map(tr);
        return o;
    };
    const dialog = electron.dialog;
    for (const fn of ['showMessageBox', 'showMessageBoxSync', 'showOpenDialog', 'showOpenDialogSync', 'showSaveDialog', 'showSaveDialogSync']) {
        const orig = dialog[fn].bind(dialog);
        dialog[fn] = (a, b) => (b === undefined ? orig(trOpts(a)) : orig(a, trOpts(b)));
    }
    const origErr = dialog.showErrorBox.bind(dialog);
    dialog.showErrorBox = (t, c) => origErr(tr(t), tr(c));
    // 화면에서 번역하지 못한 문구를 %APPDATA%\Antigravity\ko-missing.json 에 모은다(사전 보강용).
    try {
        let store = null, timer = null;
        const file = () => path.join(electron.app.getPath('userData'), 'ko-missing.json');
        electron.ipcMain.on('ag-ko-missing', (_e, entries) => {
            try {
                if (!store) { try { store = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { store = {}; } }
                if (!Array.isArray(entries)) return;
                for (const [t, ctx] of entries.slice(0, 3000)) {
                    if (typeof t !== 'string' || t.length > 200 || DICT.has(t)) continue;
                    if (!store[t]) store[t] = { ctx: String(ctx || '').slice(0, 80), n: 0 };
                    store[t].n++;
                }
                if (Object.keys(store).length > 20000) return;
                clearTimeout(timer);
                timer = setTimeout(() => { try { fs.writeFileSync(file(), JSON.stringify(store, null, 1)); } catch { } }, 2000);
            }
            catch { }
        });
    }
    catch (e) { /* 수집은 선택 사항 */ }
    const isSuppressedNotification = (o) => {
        if (!o || typeof o !== 'object') return false;
        const ids = global.__agKoPredictionIds;
        if (ids && ids.size) {
            for (const cid of [o.conversationId, o.cascadeId, o.id]) {
                if (typeof cid === 'string' && ids.has(cid)) return true;
            }
        }
        const joined = [o.title, o.body, o.subtitle].filter(x => typeof x === 'string').join('\n');
        if (!joined) return false;
        if (/ag-ko-prediction|아래 대화에서 사용자가 다음에 보낼|suggestion에 넣어라|후속 프롬프트|자동\s*완성|autocomplete|prompt.?prediction/i.test(joined)) return true;
        if (ids && ids.size) {
            for (const id of ids) { if (joined.includes(id)) return true; }
        }
        return false;
    };
    try {
        const origHandle = electron.ipcMain.handle.bind(electron.ipcMain);
        electron.ipcMain.handle = (channel, listener) => {
            if (channel === 'notification:send' && typeof listener === 'function') {
                return origHandle(channel, (event, options, ...rest) => {
                    if (isSuppressedNotification(options)) return false;
                    return listener(event, options, ...rest);
                });
            }
            return origHandle(channel, listener);
        };
    }
    catch (e) { /* 알림 필터는 선택 사항 */ }
    try {
        const N = electron.Notification;
        if (N) {
            const K = class extends N {
                constructor(o) {
                    const suppress = isSuppressedNotification(o);
                    super(trOpts(o && typeof o === 'object' ? Object.assign({}, o, { body: tr(o.body), subtitle: tr(o.subtitle) }) : o));
                    this.__agKoSuppress = suppress;
                }
                show() {
                    if (this.__agKoSuppress) return;
                    return super.show();
                }
            };
            Object.defineProperty(electron, 'Notification', { value: K, configurable: true, writable: true });
        }
    }
    catch (e) { /* 알림 번역은 선택 사항 */ }
    // 유튜브 등 소리 재생 중인 내장 브라우저 탭을 X로 닫을 때
    // WcvBrowserRegistry.isTabEffectivelyAudible / syncAudioMuted 에서
    // 이미 해제된 entry.view.webContents.isDestroyed() 호출로 크래시되는 원본 버그 방어
    try {
        const patchWcvAudioCrash = () => {
            try {
                const mod = require('./wcvBrowserRegistry');
                const proto = mod && mod.WcvBrowserRegistry && mod.WcvBrowserRegistry.prototype;
                if (!proto || proto.__agKoAudiblePatched) return;
                proto.__agKoAudiblePatched = true;
                if (typeof proto.isTabEffectivelyAudible === 'function') {
                    const origAudible = proto.isTabEffectivelyAudible;
                    proto.isTabEffectivelyAudible = function (entry) {
                        const wc = entry && entry.view && entry.view.webContents;
                        if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return false;
                        return origAudible.call(this, entry);
                    };
                }
                if (typeof proto.syncAudioMuted === 'function') {
                    const origSync = proto.syncAudioMuted;
                    proto.syncAudioMuted = function (entry, emitEvent) {
                        const wc = entry && entry.view && entry.view.webContents;
                        if (!wc || typeof wc.isDestroyed !== 'function' || wc.isDestroyed()) return;
                        return origSync.call(this, entry, emitEvent);
                    };
                }
            } catch {}
        };
        if (electron.app && typeof electron.app.once === 'function') {
            electron.app.once('will-finish-launching', patchWcvAudioCrash);
        }
        setImmediate(patchWcvAudioCrash);
    }
    catch (e) { /* 오디오 크래시 가드는 선택 사항 */ }
}
catch (e) {
    console.warn('[ag-ko] main translator failed', e);
}
