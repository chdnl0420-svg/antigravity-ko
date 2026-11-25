// 번역 묶음(*.ko.json)과 수동 보충 사전을 합쳐 data/dict.json, data/templates.json 을 만든다.
//   node build_dict.js <chunks 폴더>
'use strict';
const fs = require('fs');
const path = require('path');
const chunks = process.argv[2];
const HERE = __dirname;
const dict = {};
let tpl = {};
const isKo = s => typeof s === 'string' && s.trim() && s !== null;

for (const f of fs.readdirSync(chunks).filter(f => f.endsWith('.ko.json')).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(chunks, f), 'utf8'));
  for (const [en, ko] of Object.entries(j)) {
    if (!isKo(ko) || ko === en) continue;
    if (f.startsWith('t')) tpl[en] = ko; else if (!(en in dict)) dict[en] = ko;
  }
}
// 수동 보충 (런타임에 이어 붙여 만들어지는 문구 등) — 우선 적용
const manual = path.join(HERE, 'data', 'manual.json');
if (fs.existsSync(manual)) {
  const m = JSON.parse(fs.readFileSync(manual, 'utf8'));
  Object.assign(dict, m.dict || {});
  Object.assign(tpl, m.templates || {});
}
// 템플릿 검증: 자리표시자 집합이 같아야 함
const ph = s => (s.match(/\{\d+\}/g) || []).sort().join(',');
const tpls = [];
let dropped = 0;
for (const [en, ko] of Object.entries(tpl)) {
  if (ph(en) !== ph(ko)) { dropped++; continue; }
  if (!/\{\d+\}/.test(en)) { if (!(en in dict)) dict[en] = ko; continue; }
  tpls.push([en, ko]);
}
// 고정 문구가 긴 템플릿부터 맞추도록 정렬
tpls.sort((a, b) => b[0].replace(/\{\d+\}/g, '').length - a[0].replace(/\{\d+\}/g, '').length);
fs.mkdirSync(path.join(HERE, 'data'), { recursive: true });
fs.writeFileSync(path.join(HERE, 'data', 'dict.json'), JSON.stringify(dict, null, 1));
fs.writeFileSync(path.join(HERE, 'data', 'templates.json'), JSON.stringify(tpls, null, 1));
console.log('dict', Object.keys(dict).length, 'templates', tpls.length, 'dropped(placeholder mismatch)', dropped);
