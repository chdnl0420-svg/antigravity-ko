// 앱을 쓰는 동안 모인 미번역 문구 중, 아직 사전에 없는 것만 보여 준다.
//   node missing.js            → 목록 출력
//   node missing.js --json     → data/missing_todo.json 으로 저장(번역 작업용)
'use strict';
const fs = require('fs');
const path = require('path');
const file = path.join(process.env.APPDATA, 'Antigravity', 'ko-missing.json');
if (!fs.existsSync(file)) { console.log('아직 모인 문구가 없어요:', file); process.exit(0); }
const dict = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'dict.json'), 'utf8'));
const all = JSON.parse(fs.readFileSync(file, 'utf8'));
const todo = Object.entries(all).filter(([t]) => !(t in dict)).sort((a, b) => b[1].n - a[1].n);
if (process.argv.includes('--json')) {
  fs.writeFileSync(path.join(__dirname, 'data', 'missing_todo.json'), JSON.stringify(todo.map(([t]) => t), null, 1));
  console.log('저장:', path.join(__dirname, 'data', 'missing_todo.json'), todo.length + '개');
} else {
  for (const [t, v] of todo) console.log(`${String(v.n).padStart(4)}  ${t}  ${v.ctx ? '[' + v.ctx + ']' : ''}`);
  console.log(`\n미번역 ${todo.length}개 (전체 수집 ${Object.keys(all).length}개)`);
}
