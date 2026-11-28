/* 成績データの読み書きと集計（画面に依存しない部分）。ブラウザでは window.APCore、Node では require で使う */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.APCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FULL = 20;
  var FIELDS = [
    { id: 'sec',  q: '問1', name: '情報セキュリティ' },
    { id: 'prog', q: '問3', name: 'プログラミング' },
    { id: 'sa',   q: '問4', name: 'システムアーキテクチャ' },
    { id: 'db',   q: '問6', name: 'データベース' },
    { id: 'emb',  q: '問7', name: '組込みシステム開発' }
  ];
  var DEFAULT_CONFIG = { targets: { sec: 4, prog: 16, sa: 14, db: 10, emb: 16 }, ref: 60 };
  var HEADER = ['演習日', '分野', '出題回', '得点', '得点率'];
  var SEP_LINE = '|---|---|---|---:|---:|';
  var SEP_RE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  var DEFAULT_TITLE = '# 応用情報 科目B 採点記録';

  function fieldById(id) { for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i].id === id) return FIELDS[i]; return null; }
  function fieldByName(name) {
    var n = String(name).trim().replace(/^問\s*\d+\s*[:：]?\s*/, '');
    for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i].name === n) return FIELDS[i];
    return null;
  }
  function maxYear(era) { return era === '平成' ? 31 : 30; }
  function examLabel(r) { return r.era + (r.year === 1 ? '元' : String(r.year)) + '年' + r.season + '期'; }
  function examShort(r) { return (r.era === '令和' ? 'R' : 'H') + r.year + r.season; }
  function parseExam(s) {
    var m = /^(平成|令和)\s*(元|\d{1,2})\s*年\s*(春|秋)期?$/.exec(String(s).trim());
    if (!m) return null;
    return { era: m[1], year: m[2] === '元' ? 1 : Number(m[2]), season: m[3] };
  }
  /* 得点 → 得点率(%)。記録の得点は整数なので結果も整数。目標は小数もあり得る */
  function rateOf(score) { return Math.round(score * 10000 / FULL) / 100; }
  /* 得点率(%) → 得点（小数第2位まで） */
  function scoreOfRate(rate) { return Math.round(rate * FULL) / 100; }
  function validDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }
  /* 1件の記録を検証して、問題点の一覧を返す（空なら正常） */
  function validateRecord(r) {
    var e = [];
    if (!validDate(r.date || '')) e.push('演習日は 2026-11-28 の形の正しい日付にしてください。');
    if (!fieldById(r.field)) e.push('分野は5分野のどれかにしてください。');
    if (r.era !== '平成' && r.era !== '令和') e.push('元号は平成か令和にしてください。');
    else if (!Number.isInteger(r.year) || r.year < 1 || r.year > maxYear(r.era)) e.push('出題年度は ' + r.era + '1〜' + maxYear(r.era) + '年の範囲にしてください。');
    if (r.season !== '春' && r.season !== '秋') e.push('春期か秋期を選んでください。');
    if (!Number.isInteger(r.score) || r.score < 0 || r.score > FULL) e.push('得点は0〜20の整数にしてください。');
    return e;
  }
  function splitRow(line) {
    var s = line.trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }
  function isHeader(line) { return line.trim().charAt(0) === '|' && splitRow(line).join('|') === HEADER.join('|'); }

  /* Markdownから表を読み取る。表の前後の文章はそのまま残す */
  function parseMarkdown(md) {
    var text = String(md == null ? '' : md).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    var lines = text.split('\n');
    var errors = [], warnings = [], records = [];
    var h = -1;
    for (var k = 0; k < lines.length; k++) if (isHeader(lines[k])) { h = k; break; }
    if (h < 0) {
      errors.push({ line: null, msg: '見出しが「| 演習日 | 分野 | 出題回 | 得点 | 得点率 |」の表が見つかりません。' });
      return { errors: errors, warnings: warnings, records: records, prefix: lines, suffix: [] };
    }
    var i = h + 1;
    if (SEP_RE.test(lines[i] || '')) i++;
    else errors.push({ line: h + 2, msg: '見出し行のすぐ下に区切り行「' + SEP_LINE + '」が必要です。' });
    for (; i < lines.length && lines[i].trim().charAt(0) === '|'; i++) {
      var ln = i + 1;
      var c = splitRow(lines[i]);
      if (c.length !== 5) { errors.push({ line: ln, msg: '列が' + c.length + '個あります。5列（演習日・分野・出題回・得点・得点率）にしてください。' }); continue; }
      var f = fieldByName(c[1]);
      var ex = parseExam(c[2]);
      var rec = {
        date: c[0], field: f ? f.id : '',
        era: ex ? ex.era : '', year: ex ? ex.year : NaN, season: ex ? ex.season : '',
        score: /^\d+$/.test(c[3]) ? Number(c[3]) : NaN
      };
      var errs = [];
      if (!f) errs.push('分野「' + c[1] + '」は対象の5分野にありません。');
      if (!ex) errs.push('出題回「' + c[2] + '」は「令和6年春期」の形で書いてください。');
      validateRecord(rec).forEach(function (m) {
        if ((!f && m.indexOf('分野') === 0) || (!ex && /^(元号|出題年度|春期)/.test(m))) return;
        errs.push(m);
      });
      if (errs.length) { errs.forEach(function (m) { errors.push({ line: ln, msg: m }); }); continue; }
      if (c[4] !== '') {
        var rm = /^(\d+(?:\.\d+)?)\s*%?$/.exec(c[4]);
        if (!rm || Math.round(Number(rm[1])) !== rateOf(rec.score)) warnings.push({ line: ln, msg: '得点率「' + c[4] + '」が得点と合いません。保存時に ' + rateOf(rec.score) + '% に直します。' });
      }
      records.push(rec);
    }
    return { errors: errors, warnings: warnings, records: records, prefix: lines.slice(0, h), suffix: lines.slice(i) };
  }
  function recordRow(r) {
    return '| ' + r.date + ' | ' + fieldById(r.field).name + ' | ' + examLabel(r) + ' | ' + r.score + ' | ' + rateOf(r.score) + '% |';
  }
  function buildMarkdown(doc) {
    var pre = doc.prefix && doc.prefix.length ? doc.prefix : [DEFAULT_TITLE, ''];
    var suf = doc.suffix && doc.suffix.length ? doc.suffix : [''];
    var table = ['| ' + HEADER.join(' | ') + ' |', SEP_LINE].concat(doc.records.map(recordRow));
    return pre.concat(table, suf).join('\n');
  }

  /* 設定（目標得点と参考基準）を正規化する */
  function clampNum(n, lo, hi, d) { n = Number(n); if (n === null || !isFinite(n)) return d; return Math.min(hi, Math.max(lo, n)); }
  function normConfig(c) {
    c = c && typeof c === 'object' ? c : {};
    var t = {};
    FIELDS.forEach(function (f) {
      var v = clampNum(c.targets && c.targets[f.id], 0, FULL, DEFAULT_CONFIG.targets[f.id]);
      t[f.id] = Math.round(v * 100) / 100;
    });
    return { targets: t, ref: Math.round(clampNum(c.ref, 0, 100, DEFAULT_CONFIG.ref) * 100) / 100 };
  }
  function configText(c) {
    var n = normConfig(c);
    return JSON.stringify({ targets: n.targets, ref: n.ref }, null, 2) + '\n';
  }

  /* 集計 */
  function fieldList(records, fid, from, to) {
    return records
      .map(function (r, idx) { return { date: r.date, field: r.field, era: r.era, year: r.year, season: r.season, score: r.score, idx: idx }; })
      .filter(function (r) { return r.field === fid && (!from || r.date >= from) && (!to || r.date <= to); })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.idx - b.idx; });
  }
  function mean(list) { if (!list.length) return null; var s = 0; list.forEach(function (r) { s += r.score; }); return s / list.length; }
  function summarize(records, o) {
    var n = Math.max(1, o.n | 0);
    var out = { fields: [], count: 0, est: 0, estMissing: [], estFilled: 0, recentEst: 0, targetSum: 0 };
    FIELDS.forEach(function (f) {
      var list = fieldList(records, f.id, o.from, o.to);
      var used = o.scope === 'recent' ? list.slice(-n) : list;
      var avg = mean(used);
      var recent = mean(list.slice(-n));
      var target = o.targets[f.id];
      out.count += list.length;
      out.targetSum += target;
      if (avg == null) { out.estMissing.push(f); out.estFilled += target; }
      else { out.est += avg; out.estFilled += avg; out.recentEst += recent; }
      out.fields.push({ field: f, list: list, n: list.length, used: used.length, avg: avg, avgRate: avg == null ? null : avg * 100 / FULL, target: target, diff: avg == null ? null : avg - target, recent: recent });
    });
    return out;
  }

  return {
    FULL: FULL, FIELDS: FIELDS, DEFAULT_CONFIG: DEFAULT_CONFIG, SEP_RE: SEP_RE,
    fieldById: fieldById, maxYear: maxYear, examLabel: examLabel, examShort: examShort, parseExam: parseExam,
    rateOf: rateOf, scoreOfRate: scoreOfRate, validateRecord: validateRecord, splitRow: splitRow,
    parseMarkdown: parseMarkdown, buildMarkdown: buildMarkdown, normConfig: normConfig, configText: configText,
    fieldList: fieldList, summarize: summarize
  };
});
