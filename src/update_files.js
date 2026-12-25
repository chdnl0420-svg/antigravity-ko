'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PATCH_FOLDER = 'ko-patch';
const PATCH_REPO_URL = 'https://github.com/chdnl0420-svg/antigravity-ko.git';
const PATCH_REPO_BRANCH = 'main';
const PATCH_REPO_ZIP = 'https://github.com/chdnl0420-svg/antigravity-ko/archive/refs/heads/main.zip';
const PATCH_INSTALLER_URL = 'https://github.com/chdnl0420-svg/antigravity-ko/releases/latest/download/Antigravity-ko-Installer.exe';
const PATCH_FILES = [
  'patch.js', 'data/dict.json', 'data/templates.json', 'data/models.json',
  'src/renderer_translator.js', 'src/model_info.js', 'src/autoscroll.js', 'src/usage_gauge.js', 'src/ask_question_nav.js', 'src/hide_system_messages.js', 'src/thought_leak_fold.js',
  'src/turbo_approve.js', 'src/turbo_approve_main.js',
  'src/remote_media.js',
  'src/sidebar_tabs.js', 'src/sidebar_tabs_main.js', 'src/project_mode.js', 'src/project_mode_main.js', 'src/ct_compact_guard.js', 'src/ntfy_notifier.js',
  'src/computer_use_main.js', 'src/computer_use_setup.js', 'src/computer_use_mcp.js', 'src/computer_use_stream.js', 'src/secure_login_vault.js', 'src/computer_use_worker.ps1',
  'src/computer_use_launcher.cs', 'assets/antigravity.ico',
  'src/remote_project_mode.js',
  'src/patch_self_update.js', 'src/patch_self_update_main.js', 'src/self_update_worker.ps1',
  'src/ko_main.js',
  'src/update_files.js', 'src/update_patch_main.js', 'src/update_patch_worker.ps1',
  'src/update_patch_launcher.vbs',
  'rules/computer-use.md',
  'rules/ct-persistent-guard.md',
  'rules/korean-response.md',
  'skills/stream-computer-use/SKILL.md',
];

function copyPatch(from, to) {
  for (const name of PATCH_FILES) {
    const destination = path.join(to, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(from, name), destination);
  }
}

module.exports = { PATCH_FOLDER, PATCH_REPO_URL, PATCH_REPO_BRANCH, PATCH_REPO_ZIP, PATCH_INSTALLER_URL, PATCH_FILES, copyPatch };
