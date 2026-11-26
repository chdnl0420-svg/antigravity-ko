'use strict';

const fs = require('node:fs');
const path = require('node:path');

const PATCH_FOLDER = 'ko-patch';
const PATCH_FILES = [
  'patch.js', 'data/dict.json', 'data/templates.json', 'data/models.json',
  'src/renderer_translator.js', 'src/model_info.js', 'src/autoscroll.js', 'src/usage_gauge.js',
  'src/turbo_approve.js', 'src/turbo_approve_main.js', 'src/prompt_prediction.js', 'src/prompt_prediction_main.js', 'src/ko_main.js',
  'src/update_files.js', 'src/update_patch_main.js', 'src/update_patch_worker.ps1',
  'src/update_patch_launcher.vbs',
];

function copyPatch(from, to) {
  for (const name of PATCH_FILES) {
    const destination = path.join(to, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(from, name), destination);
  }
}

module.exports = { PATCH_FOLDER, copyPatch };
