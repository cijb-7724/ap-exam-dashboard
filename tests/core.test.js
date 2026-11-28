const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../core.js');
const G = require('../github.js');

const MD = fs.readFileSync(path.join(__dirname, '..', '応用情報_科目B_採点記録.md'), 'utf8');
const CFG = C.normConfig(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8')));

test('18件すべて読め、書き戻すと元の文と一致する', () => {
  const p = C.parseMarkdown(MD);
  assert.strictEqual(p.records.length, 18);
  assert.deepStrictEqual(p.errors, []);
  assert.deepStrictEqual(p.warnings, []);
  assert.strictEqual(C.buildMarkdown(p), MD);
});

test('分野内は演習日順、同じ日は記録順に並ぶ', () => {
  const p = C.parseMarkdown(MD);
  const prog = C.fieldList(p.records, 'prog').map(C.examShort);
  assert.deepStrictEqual(prog, ['R7春', 'H26秋', 'R1秋', 'H27秋', 'R7秋']);
  const db = C.fieldList(p.records, 'db').map(C.examShort);
  assert.deepStrictEqual(db, ['H21秋', 'R6春', 'R4春', 'R2秋', 'R7春']);
});

test('平均・得点率・推定得点の計算', () => {
  const p = C.parseMarkdown(MD);
  const S = C.summarize(p.records, { targets: CFG.targets, scope: 'all', n: 3 });
  const by = Object.fromEntries(S.fields.map((x) => [x.field.id, x]));
  assert.strictEqual(by.sec.n, 0);
  assert.strictEqual(by.sec.avg, null);
  assert.strictEqual(by.prog.avg, 17);
  assert.strictEqual(by.prog.avgRate, 85);
  assert.ok(Math.abs(by.sa.avg - 13.6) < 1e-9);
  assert.strictEqual(by.db.avg, 8);
  assert.ok(Math.abs(by.emb.avg - 52 / 3) < 1e-9);
  assert.strictEqual(S.count, 18);
  assert.deepStrictEqual(S.estMissing.map((f) => f.id), ['sec']);
  assert.ok(Math.abs(S.est - (17 + 13.6 + 8 + 52 / 3)) < 1e-9);
  assert.ok(Math.abs(S.estFilled - (S.est + 4)) < 1e-9);
  assert.strictEqual(S.targetSum, 60);
  const R = C.summarize(p.records, { targets: CFG.targets, scope: 'recent', n: 2 });
  assert.strictEqual(R.fields.find((x) => x.field.id === 'db').avg, 7);
});

test('0点と20点、目標の得点⇔得点率', () => {
  assert.strictEqual(C.rateOf(0), 0);
  assert.strictEqual(C.rateOf(20), 100);
  assert.strictEqual(C.scoreOfRate(72), 14.4);
  assert.strictEqual(C.rateOf(14.4), 72);
  const c = C.normConfig({ targets: { sec: 25, prog: -1, sa: 14.4 }, ref: 150 });
  assert.deepStrictEqual(c.targets, { sec: 20, prog: 0, sa: 14.4, db: 10, emb: 16 });
  assert.strictEqual(c.ref, 100);
});

test('不正な行はエラー、得点率のずれは警告', () => {
  const bad = MD.replace('| 10 | 50% |', '| 21 | 50% |').replace('令和6年春期', '令和6年夏期').replace('| 2026-11-24 | プログラミング', '| 2026-02-30 | ネットワーク');
  const p = C.parseMarkdown(bad);
  assert.strictEqual(p.errors.length, 4);
  const w = C.parseMarkdown(MD.replace('| 4 | 20% |', '| 4 | 25% |'));
  assert.strictEqual(w.errors.length, 0);
  assert.strictEqual(w.warnings.length, 1);
  assert.match(C.buildMarkdown(w), /\| 4 \| 20% \|/);
});

test('追加・削除しても表の前後の文章は残る', () => {
  const withNote = MD + '\nメモ：本番は12/3。\n';
  const p = C.parseMarkdown(withNote);
  p.records.push({ date: '2026-11-29', field: 'sec', era: '令和', year: 1, season: '秋', score: 0 });
  const out = C.buildMarkdown(p);
  assert.match(out, /\| 2026-11-29 \| 情報セキュリティ \| 令和元年秋期 \| 0 \| 0% \|/);
  assert.match(out, /メモ：本番は12\/3。/);
  const q = C.parseMarkdown(out);
  q.records.pop();
  assert.strictEqual(C.buildMarkdown(q), withNote);
});

test('日本語を含む内容の base64 変換', () => {
  assert.strictEqual(G.b64decode(G.b64encode(MD)), MD);
});
