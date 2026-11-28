// 本物の GitHub API で「追加 → 保存 → 削除 → 保存」を通し、最後に元の内容へ戻ることを確かめる。
// 使い方: GITHUB_TOKEN=$(gh auth token) node tests/github-e2e.mjs
// トークンは環境変数から読むだけで、表示もファイル保存もしない。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const G = require('../github.js');

const REPO = { owner: 'cijb-7724', name: 'ap-exam-dashboard', branch: 'main' };
const PATH = '応用情報_科目B_採点記録.md';
const token = process.env.GITHUB_TOKEN;
if (!token) { console.error('GITHUB_TOKEN がありません'); process.exit(1); }

const start = await G.getFile(REPO, PATH, token);
const before = C.parseMarkdown(start.text);
console.log('開始時の件数:', before.records.length);

// 1. テスト用の行を追加して保存
const probe = { date: '2000-01-01', field: 'sec', era: '令和', year: 1, season: '春', score: 0 };
const added = C.buildMarkdown({ ...before, records: [...before.records, probe] });
const r1 = await G.saveFile({ repo: REPO, path: PATH, token, baseSha: start.sha, text: added, message: '動作テスト：仮の記録を追加（すぐ削除）' });
const mid = await G.getFile(REPO, PATH, token);
const midCount = C.parseMarkdown(mid.text).records.length;
console.log('追加後の件数:', midCount, 'commit', r1.commit);
if (midCount !== before.records.length + 1) throw new Error('追加が反映されていません');

// 2. 古いSHAで保存しようとすると conflict で止まること（上書きしない）
let conflict = false;
try { await G.saveFile({ repo: REPO, path: PATH, token, baseSha: start.sha, text: start.text + '\n', message: 'should not happen' }); }
catch (e) { conflict = e.code === 'conflict'; }
console.log('古いSHAでの保存は拒否:', conflict);
if (!conflict) throw new Error('競合を検出できませんでした');

// 3. 仮の行を削除して保存し、元と同じ文に戻ることを確かめる
const p = C.parseMarkdown(mid.text);
const idx = p.records.findIndex((r) => r.date === '2000-01-01');
p.records.splice(idx, 1);
const removed = C.buildMarkdown(p);
const r2 = await G.saveFile({ repo: REPO, path: PATH, token, baseSha: mid.sha, text: removed, message: '動作テスト：仮の記録を削除' });
const end = await G.getFile(REPO, PATH, token);
console.log('削除後の件数:', C.parseMarkdown(end.text).records.length, 'commit', r2.commit);
console.log('元の内容に戻った:', end.text === start.text);
if (end.text !== start.text) throw new Error('元の内容と一致しません');
