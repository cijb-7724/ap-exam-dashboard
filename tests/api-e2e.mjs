// 本物の保存先（Apps Script）で「追加 → 保存 → 削除 → 保存」を通し、元の内容へ戻ることを確かめる。
// 使い方: npm run e2e
// 保存先がまだ空なら、最初にリポジトリの Markdown と config.json を書き込む（初期データの投入）。
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const src = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const API = src.match(/var API_URL = '([^']+)'/)[1];

const get = async () => { const r = await fetch(API + '?t=' + Date.now()); const d = await r.json(); if (!d.ok) throw new Error('GET失敗'); return d.state; };
const post = async (body) => { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) }); return r.json(); };

let s = await get();
if (s.version === 0) {
  const md = fs.readFileSync(new URL('../応用情報_科目B_採点記録.md', import.meta.url), 'utf8');
  const cfg = C.configText(JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8')));
  const r = await post({ baseVersion: 0, markdown: md, config: cfg });
  if (!r.ok) throw new Error('初期データの投入に失敗: ' + JSON.stringify(r));
  s = r.state;
  console.log('初期データを投入しました（版', s.version, '）');
}
const start = s;
const before = C.parseMarkdown(start.markdown);
console.log('開始時の件数:', before.records.length, '版', start.version);

const probe = { date: '2000-01-01', field: 'sec', era: '令和', year: 1, season: '春', score: 0 };
const r1 = await post({ baseVersion: start.version, markdown: C.buildMarkdown({ ...before, records: [...before.records, probe] }), config: start.config });
if (!r1.ok) throw new Error('追加の保存に失敗: ' + JSON.stringify(r1));
const mid = await get();
console.log('追加後の件数:', C.parseMarkdown(mid.markdown).records.length, '版', mid.version);

const stale = await post({ baseVersion: start.version, markdown: start.markdown + '\n', config: start.config });
console.log('古い版からの保存は拒否:', stale.ok === false && stale.code === 'conflict');
if (stale.ok !== false || stale.code !== 'conflict') throw new Error('競合を検出できませんでした');

const p = C.parseMarkdown(mid.markdown);
p.records.splice(p.records.findIndex((r) => r.date === '2000-01-01'), 1);
const r2 = await post({ baseVersion: mid.version, markdown: C.buildMarkdown(p), config: mid.config });
if (!r2.ok) throw new Error('削除の保存に失敗: ' + JSON.stringify(r2));
const end = await get();
console.log('削除後の件数:', C.parseMarkdown(end.markdown).records.length, '版', end.version);
console.log('元の内容に戻った:', end.markdown === start.markdown && end.config === start.config);
if (end.markdown !== start.markdown) throw new Error('元の内容と一致しません');
