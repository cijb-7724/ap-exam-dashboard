/* 画面の組み立てと操作。データは GitHub 上の Markdown と config.json から読み、保存も GitHub API で行う */
(function () {
'use strict';

var C = window.APCore, G = window.APGitHub;
var FULL = C.FULL, FIELDS = C.FIELDS, rateOf = C.rateOf, examLabel = C.examLabel, examShort = C.examShort;
var fieldById = C.fieldById, validateRecord = C.validateRecord, parseMarkdown = C.parseMarkdown, buildMarkdown = C.buildMarkdown;

var REPO = { owner: 'cijb-7724', name: 'ap-exam-dashboard', branch: 'main' };
var MD_PATH = '応用情報_科目B_採点記録.md';
var CFG_PATH = 'config.json';
var DRAFT_KEY = 'apkb-draft-v2';
var TOKEN_KEY = 'apkb-token';

/* ---- 小さな道具 ---- */
function $(s, r) { return (r || document).querySelector(s); }
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function fmt(n) { if (n == null || isNaN(n)) return '—'; var v = Math.round(n * 10) / 10; return v % 1 === 0 ? v.toFixed(0) : v.toFixed(1); }
function sign(n) { if (n == null) return '—'; var v = Math.round(n * 10) / 10; return (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(v)); }
function cls(n) { if (n == null) return ''; var v = Math.round(n * 10) / 10; return v > 0 ? 'pos' : v < 0 ? 'neg' : ''; }
function md(d) { var p = d.split('-'); return Number(p[1]) + '/' + Number(p[2]); }
function todayJST() { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date()); } catch (e) { return new Date().toISOString().slice(0, 10); } }
function nowJST() { try { return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' }).format(new Date()); } catch (e) { return ''; } }
function clamp(n, lo, hi, d) { n = Number(n); if (!isFinite(n)) return d; return Math.min(hi, Math.max(lo, n)); }
function r2(n) { return Math.round(n * 100) / 100; }
function store(kind) { try { return window[kind]; } catch (e) { return null; } }
function sGet(kind, k) { try { var s = store(kind); return s ? s.getItem(k) : null; } catch (e) { return null; } }
function sSet(kind, k, v) { try { var s = store(kind); if (s) s.setItem(k, v); } catch (e) { /* 保存できない環境では何もしない */ } }
function sDel(kind, k) { try { var s = store(kind); if (s) s.removeItem(k); } catch (e) { /* 同上 */ } }
function sameConfig(a, b) { return a.ref === b.ref && FIELDS.every(function (f) { return a.targets[f.id] === b.targets[f.id]; }); }
function copyConfig(c) { return { targets: Object.assign({}, c.targets), ref: c.ref }; }

/* ---- 状態 ---- */
var base = null;          // GitHubから読んだ最新 {md, mdSha, cfgText, cfgSha, config, source, at}
var draft = null;         // 編集中 {markdown, config}
var doc = null;           // draft.markdown を解析した結果
var view = null;          // 表示の設定（閲覧者ごと、保存しない）
var token = null, loginName = '';
var saving = false, editIdx = -1, delIdx = -1, mdBroken = false, discardAsk = false;
var curView = location.hash === '#admin' ? 'admin' : 'dash';

/* ---- 読み込み ---- */
function fetchText(url) {
  return fetch(url, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); });
}
function loadAll(withToken) {
  var tk = withToken ? token : null;
  return Promise.all([G.getFile(REPO, MD_PATH, tk), G.getFile(REPO, CFG_PATH, tk)])
    .then(function (r) { return { md: r[0].text, mdSha: r[0].sha, cfgText: r[1].text, cfgSha: r[1].sha, source: 'api' }; })
    .catch(function (err) {
      /* APIが使えないとき（回数制限など）は、Pagesに公開中のファイルを読む。数分遅れることがある */
      var t = '?t=' + Date.now();
      return Promise.all([fetchText('./' + encodeURIComponent(MD_PATH) + t), fetchText('./' + CFG_PATH + t)])
        .then(function (r) { return { md: r[0], mdSha: null, cfgText: r[1], cfgSha: null, source: 'pages', apiError: err }; });
    })
    .then(function (b) {
      var cfg; try { cfg = C.normConfig(JSON.parse(b.cfgText)); } catch (e) { cfg = C.normConfig(null); }
      b.config = cfg; b.at = nowJST();
      return b;
    });
}

/* ---- 骨組み ---- */
function buildShell() {
  $('#app').innerHTML =
    '<header class="top"><div class="wrap">' +
      '<div class="brand"><h1>応用情報 科目B 成績</h1><p id="meta"></p></div>' +
      '<nav class="tabs" aria-label="ページ"><a href="#" id="tab-dash">成績</a><a href="#admin" id="tab-admin" hidden>記録の管理</a></nav>' +
    '</div></header>' +
    '<main class="wrap">' +
      '<div class="banner" id="restore" hidden><p>保存していない下書きが残っています。</p><button type="button" class="btn small" id="restore-yes">下書きを戻す</button><button type="button" class="btn small" id="restore-no">捨てる</button></div>' +
      '<div class="banner" id="conflict" hidden><p id="conflict-msg"></p><button type="button" class="btn small" id="conflict-load">最新を読み込む</button></div>' +
      '<section class="view" id="view-dash">' +
        '<section class="panel" aria-labelledby="sum-h"><h2 id="sum-h">総合サマリー</h2><div id="summary"></div></section>' +
        '<details class="settings" id="settings"><summary>表示の設定（目標・基準線・分野・期間・平均の範囲）</summary><div class="set-body" id="set-body"></div></details>' +
        '<div class="legend" id="legend"></div>' +
        '<div class="cards" id="cards"></div>' +
      '</section>' +
      '<section class="view" id="view-admin" hidden></section>' +
      '<footer class="foot"><span id="src"></span><a href="https://github.com/' + REPO.owner + '/' + REPO.name + '" rel="noopener">GitHubのリポジトリ</a><a href="#admin" id="admin-link">管理者用</a></footer>' +
    '</main>' +
    '<div class="savebar" id="savebar" hidden><div class="wrap"><p class="st" id="save-st"></p><span id="discard-box"></span><button type="button" class="btn primary" id="save-btn">保存する</button></div></div>';

  $('#tab-dash').addEventListener('click', function (e) { e.preventDefault(); go('dash'); });
  $('#tab-admin').addEventListener('click', function (e) { e.preventDefault(); go('admin'); });
  $('#admin-link').addEventListener('click', function (e) { e.preventDefault(); go('admin'); window.scrollTo(0, 0); });
  window.addEventListener('hashchange', function () { curView = location.hash === '#admin' ? 'admin' : 'dash'; route(); });
  $('#discard-box').addEventListener('click', onDiscardClick);
  $('#save-btn').addEventListener('click', save);
  $('#conflict-load').addEventListener('click', reloadLatest);
  $('#restore-no').addEventListener('click', function () { $('#restore').hidden = true; sDel('sessionStorage', DRAFT_KEY); });
  $('#restore-yes').addEventListener('click', restoreDraft);
  window.addEventListener('beforeunload', function (e) { if (token && isDirty() && !saving) { e.preventDefault(); e.returnValue = ''; } });
}
function go(v) {
  curView = v;
  try { if (v === 'admin') { if (location.hash !== '#admin') location.hash = 'admin'; } else if (location.hash) history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 履歴を変えられない環境 */ }
  route();
}
function route() {
  var admin = curView === 'admin';
  $('#view-dash').hidden = admin; $('#view-admin').hidden = !admin;
  $('#tab-dash').setAttribute('aria-current', admin ? 'false' : 'page');
  $('#tab-admin').setAttribute('aria-current', admin ? 'page' : 'false');
  $('#tab-admin').hidden = !token && !admin;
  updateSavebar();
}

/* ---- 設定パネル ---- */
function buildSettings() {
  var tg = FIELDS.map(function (f) {
    return '<div class="tg" style="--c:var(--f-' + f.id + ')"><span class="fname"><span class="dot"></span><span class="qn">' + f.q + '</span>' + esc(f.name) + '</span>' +
      '<input type="number" id="t-' + f.id + '" min="0" max="20" step="0.5" inputmode="decimal" aria-label="' + esc(f.name) + 'の目標得点"><span>/20点</span>' +
      '<input type="number" id="tr-' + f.id + '" min="0" max="100" step="1" inputmode="decimal" aria-label="' + esc(f.name) + 'の目標得点率"><span>%</span></div>';
  }).join('');
  var fc = FIELDS.map(function (f) {
    return '<label class="inl" style="--c:var(--f-' + f.id + ')"><input type="checkbox" id="v-' + f.id + '" checked><span class="dot"></span>' + f.q + ' ' + esc(f.name) + '</label>';
  }).join('');
  $('#set-body').innerHTML =
    '<div class="set-grid">' +
      '<fieldset><legend>分野ごとの目標（得点か得点率のどちらかを入力）</legend>' +
        '<div class="tg tg-head"><span>分野</span><span>目標得点</span><span></span><span>得点率</span><span></span></div>' + tg +
        '<p class="note">目標の合計 <b id="tsum"></b> / 100点（<span id="tsum-r"></span>）</p></fieldset>' +
      '<fieldset><legend>基準線</legend>' +
        '<label class="inl">参考基準 <input type="number" id="s-ref" min="0" max="100" step="1" inputmode="decimal">%</label>' +
        '<label class="inl"><input type="checkbox" id="s-show-ref" checked>参考基準線を表示</label>' +
        '<label class="inl"><input type="checkbox" id="s-show-tgt" checked>目標線を表示</label>' +
      '</fieldset>' +
      '<fieldset><legend>表示する分野</legend>' + fc + '</fieldset>' +
      '<fieldset><legend>期間と平均の範囲</legend>' +
        '<label class="inl">開始 <input type="date" id="s-from"></label>' +
        '<label class="inl">終了 <input type="date" id="s-to"></label>' +
        '<label class="inl">平均 <select id="s-scope"><option value="all">全期間</option><option value="recent">直近N回</option></select></label>' +
        '<label class="inl">N = <input type="number" id="s-n" min="1" max="50" step="1" inputmode="numeric">回（直近の推定にも使う）</label>' +
      '</fieldset>' +
    '</div>' +
    '<div class="set-foot"><p class="note" id="set-note">ここで変えた値はこの画面にだけ反映され、保存はされません。</p>' +
      '<button type="button" class="btn" id="s-reset">保存済みの値に戻す</button>' +
      '<button type="button" class="btn primary" id="s-save" hidden>この目標と基準を保存</button></div>';
  syncSettingsInputs();
  $('#set-body').addEventListener('input', onSettings);
  $('#set-body').addEventListener('change', onSettings);
  $('#s-reset').addEventListener('click', function () {
    view = newView(draft.config); syncSettingsInputs(); renderDash();
  });
  $('#s-save').addEventListener('click', function () {
    draft.config = { targets: Object.assign({}, view.targets), ref: view.ref };
    afterChange(); save();
  });
}
function newView(cfg) { return { targets: Object.assign({}, cfg.targets), ref: cfg.ref, showRef: true, showTgt: true, hidden: {}, from: '', to: '', scope: 'all', n: 3 }; }
function syncSettingsInputs() {
  FIELDS.forEach(function (f) {
    $('#t-' + f.id).value = view.targets[f.id];
    $('#tr-' + f.id).value = r2(rateOf(view.targets[f.id]));
    $('#v-' + f.id).checked = !view.hidden[f.id];
  });
  $('#s-ref').value = view.ref; $('#s-show-ref').checked = view.showRef; $('#s-show-tgt').checked = view.showTgt;
  $('#s-from').value = view.from; $('#s-to').value = view.to; $('#s-scope').value = view.scope; $('#s-n').value = view.n;
  updateTargetSum();
}
function updateTargetSum() {
  var sum = 0;
  FIELDS.forEach(function (f) { sum += view.targets[f.id]; });
  $('#tsum').textContent = fmt(sum) + '点';
  $('#tsum-r').textContent = fmt(sum) + '%';
}
function onSettings(ev) {
  var t = ev.target, id = t.id || '', done = ev.type === 'change';
  if (/^t-/.test(id)) {
    if (t.value === '') return;
    var f = id.slice(2);
    view.targets[f] = r2(clamp(t.value, 0, FULL, view.targets[f]));
    $('#tr-' + f).value = r2(rateOf(view.targets[f]));
    if (done) t.value = view.targets[f];
  } else if (/^tr-/.test(id)) {
    if (t.value === '') return;
    var g = id.slice(3);
    var rate = clamp(t.value, 0, 100, rateOf(view.targets[g]));
    view.targets[g] = C.scoreOfRate(rate);
    $('#t-' + g).value = view.targets[g];
    if (done) t.value = r2(rate);
  } else if (/^v-/.test(id)) view.hidden[id.slice(2)] = !t.checked;
  else if (id === 's-ref') { if (t.value === '') return; view.ref = r2(clamp(t.value, 0, 100, view.ref)); if (done) t.value = view.ref; }
  else if (id === 's-show-ref') view.showRef = t.checked;
  else if (id === 's-show-tgt') view.showTgt = t.checked;
  else if (id === 's-from') view.from = t.value;
  else if (id === 's-to') view.to = t.value;
  else if (id === 's-scope') view.scope = t.value;
  else if (id === 's-n') { if (t.value === '') return; view.n = Math.round(clamp(t.value, 1, 50, view.n)); if (done) t.value = view.n; }
  else return;
  updateTargetSum(); renderDash();
}

/* ---- ダッシュボード ---- */
function renderDash() {
  var recs = doc.records;
  var S = C.summarize(recs, { targets: view.targets, from: view.from, to: view.to, scope: view.scope, n: view.n });
  var last = recs.reduce(function (m, r) { return r.date > m ? r.date : m; }, '');
  $('#meta').textContent = '全' + recs.length + '回' + (last ? ' · 最終演習 ' + last.replace(/-/g, '/') : '') + ' · 各問20点満点';
  $('#src').textContent = base.source === 'api' ? 'GitHub上の最新の記録を表示中（' + base.at + ' 読み込み）' : 'GitHub APIが使えないため、公開中の版を表示しています（数分遅れることがあります）';

  var avgLabel = view.scope === 'recent' ? '直近' + view.n + '回の平均' : '平均';
  var periodNote = (view.from || view.to) ? '（期間 ' + (view.from || '最初') + ' 〜 ' + (view.to || '最新') + '）' : '';
  var miss = S.estMissing, estTile, gapTile;
  if (!miss.length) {
    estTile = '<div class="tile"><span class="k">推定得点（5分野の' + avgLabel + 'の合計）</span><span class="v">' + fmt(S.est) + '<small> / 100点</small></span><span class="s">本番の得点や合格確率ではありません</span></div>';
    gapTile = '<div class="tile"><span class="k">合格基準60点との差</span><span class="v ' + cls(S.est - 60) + '">' + sign(S.est - 60) + '<small>点</small></span><span class="s">科目Bは5問合計100点中60点で合格</span></div>';
  } else {
    var names = miss.map(function (f) { return f.name; }).join('・');
    estTile = '<div class="tile"><span class="k">推定得点（' + avgLabel + 'の合計）</span><span class="v">' + fmt(S.est) + '<small> + 未演習' + miss.length + '分野</small></span><span class="s"><span class="chip">未確定</span> ' + esc(names) + 'は未演習のため0点にしていません</span></div>';
    gapTile = '<div class="tile"><span class="k">合格基準60点との差（未演習分を目標で補った場合）</span><span class="v ' + cls(S.estFilled - 60) + '">' + sign(S.estFilled - 60) + '<small>点</small></span><span class="s">補った合計 ' + fmt(S.estFilled) + '点。本番の得点や合格確率ではありません</span></div>';
  }
  var recentTile = '<div class="tile"><span class="k">直近' + view.n + '回で見た推定得点</span><span class="v">' + fmt(S.recentEst) + (miss.length ? '<small> + 未演習' + miss.length + '分野</small>' : '<small> / 100点</small>') + '</span><span class="s">各分野の新しい' + view.n + '回の平均を合計</span></div>';
  var countTile = '<div class="tile"><span class="k">総演習回数' + esc(periodNote) + '</span><span class="v">' + S.count + '<small>回</small></span><span class="s">目標の合計 ' + fmt(S.targetSum) + '点 / 100点（60点との差 ' + sign(S.targetSum - 60) + '）</span></div>';

  var rows = S.fields.map(function (x) {
    var f = x.field;
    var name = '<span class="fname" style="--c:var(--f-' + f.id + ')"><span class="dot"></span><span class="qn">' + f.q + '</span>' + esc(f.name) + '</span>';
    var tgt = '<td>' + fmt(x.target) + '点 <small>' + fmt(rateOf(x.target)) + '%</small></td>';
    if (!x.n) return '<tr><td>' + name + '</td><td class="none">未演習</td><td class="none">—</td><td class="none">—</td>' + tgt + '<td class="none">—</td><td class="none">—</td></tr>';
    return '<tr><td>' + name + '</td><td>' + x.n + '回</td><td>' + fmt(x.avg) + '点</td><td>' + fmt(x.avgRate) + '%</td>' + tgt + '<td class="' + cls(x.diff) + '">' + sign(x.diff) + '点</td><td>' + fmt(x.recent) + '点</td></tr>';
  }).join('');
  var foot = '<tr><td>合計</td><td>' + S.count + '回</td><td>' + fmt(S.est) + '点' + (miss.length ? ' <span class="chip">未確定</span>' : '') + '</td><td></td><td>' + fmt(S.targetSum) + '点</td><td class="' + (miss.length ? '' : cls(S.est - S.targetSum)) + '">' + (miss.length ? '—' : sign(S.est - S.targetSum) + '点') + '</td><td>' + fmt(S.recentEst) + '点</td></tr>';
  $('#summary').innerHTML =
    '<div class="sum-tiles">' + estTile + gapTile + recentTile + countTile + '</div>' +
    '<div class="tbl-wrap" style="margin-top:12px"><table class="sum"><thead><tr><th>分野</th><th>演習</th><th>' + avgLabel + '</th><th>得点率</th><th>目標</th><th>目標との差</th><th>直近' + view.n + '回</th></tr></thead><tbody>' + rows + '</tbody><tfoot>' + foot + '</tfoot></table></div>' +
    '<p class="note" style="margin-top:8px">推定得点は各分野の平均を足した目安で、本番の得点や合格の見込みを表すものではありません。60%の線は参考で、各分野に合格基準があるわけではありません（合格基準は5問合計の60点）。</p>';

  $('#legend').innerHTML =
    (view.showRef ? '<span><i class="lg-ref"></i>参考基準 ' + fmt(view.ref) + '%（全分野共通）</span>' : '') +
    (view.showTgt ? '<span><i class="lg-tgt"></i>分野ごとの目標得点率</span>' : '') +
    '<span>横軸はすべて0〜100%。上から古い順に、演習した順番で並べています</span>';

  $('#cards').innerHTML = S.fields.filter(function (x) { return !view.hidden[x.field.id]; }).map(card).join('') ||
    '<p class="note">表示する分野が選ばれていません。「表示の設定」で選んでください。</p>';
}
function lines(target) {
  return (view.showRef ? '<span class="ln ref" style="left:' + view.ref + '%"></span>' : '') +
    (view.showTgt ? '<span class="ln tgt" style="left:' + rateOf(target) + '%"></span>' : '');
}
function card(x) {
  var f = x.field;
  var head =
    '<div class="card-h"><div class="card-t"><span class="dot"></span><span class="qn">' + f.q + '</span><h3>' + esc(f.name) + '</h3></div>' +
    '<dl class="kpis">' +
      '<div><dt>' + (view.scope === 'recent' ? '直近' + view.n + '回平均' : '平均得点') + '</dt><dd>' + (x.n ? fmt(x.avg) + '<small>/20点</small>' : '—') + '</dd></div>' +
      '<div><dt>平均得点率</dt><dd>' + (x.n ? fmt(x.avgRate) + '%' : '—') + '</dd></div>' +
      '<div><dt>目標</dt><dd>' + fmt(x.target) + '<small>/20点</small> ' + fmt(rateOf(x.target)) + '%</dd></div>' +
      '<div><dt>目標との差</dt><dd class="' + cls(x.diff) + '">' + (x.n ? sign(x.diff) + '<small>点</small>' : '—') + '</dd></div>' +
      '<div><dt>演習回数</dt><dd>' + (x.n ? x.n + '<small>回</small>' : '<span class="chip">未演習</span>') + '</dd></div>' +
    '</dl></div>';
  if (!x.n) return '<article class="card" style="--c:var(--f-' + f.id + ')">' + head + '<div class="empty"><span class="chip">未演習</span>' + ((view.from || view.to) ? 'この期間の演習記録はありません。' : 'まだ演習記録がありません。') + '</div></article>';
  var scale = '<div class="scale" aria-hidden="true"><span style="left:0">0</span><span style="left:50%">50</span><span class="end" style="left:100%">100%</span>' +
    (view.showTgt ? '<i class="mk" style="left:' + rateOf(x.target) + '%"></i>' : '') + '</div>';
  var rows = x.list.map(function (r) {
    var rt = rateOf(r.score);
    return '<div class="row"><span class="exam" title="' + esc(examLabel(r)) + '">' + esc(examShort(r)) + '</span><span class="date">' + md(r.date) + '</span>' +
      '<span class="score"><b>' + r.score + '</b><small>/20点</small></span>' +
      '<div class="bar" role="img" aria-label="' + esc(examLabel(r)) + ' ' + rt + '%"><i style="width:' + rt + '%"></i>' + lines(x.target) + '</div>' +
      '<span class="rate">' + rt + '%</span></div>';
  }).join('');
  var avgRow = '<div class="row avg"><span class="exam">' + (view.scope === 'recent' ? '直近' + x.used : '平均') + '</span><span class="date">' + x.used + '回</span>' +
    '<span class="score"><b>' + fmt(x.avg) + '</b><small>/20点</small></span>' +
    '<div class="bar" role="img" aria-label="平均 ' + fmt(x.avgRate) + '%"><i style="width:' + x.avgRate + '%"></i>' + lines(x.target) + '</div>' +
    '<span class="rate">' + fmt(x.avgRate) + '%</span></div>';
  return '<article class="card" style="--c:var(--f-' + f.id + ')">' + head +
    '<div class="rows"><div class="row head"><span>出題回</span><span>演習日</span><span class="score">得点</span>' + scale + '<span class="rate">得点率</span></div>' + rows + avgRow + '</div></article>';
}

/* ---- 管理ページ ---- */
function buildAdmin() {
  var opts = FIELDS.map(function (f) { return '<option value="' + f.id + '">' + f.q + ' ' + esc(f.name) + '</option>'; }).join('');
  $('#view-admin').innerHTML =
    '<section class="panel" id="auth"><h2>管理者の確認</h2>' +
      '<div id="auth-in">' +
        '<p class="note">記録の追加・編集・保存は、このリポジトリに書き込める人だけができます。書き込み用のトークンを入力してください。トークンはこのページからGitHub（api.github.com）にだけ送られ、リポジトリや公開ファイルには残りません。</p>' +
        '<form class="auth-row" id="auth-form" autocomplete="off" style="margin-top:10px">' +
          '<input type="password" id="auth-token" placeholder="github_pat_…" aria-label="書き込み用トークン" autocomplete="off" spellcheck="false">' +
          '<button type="submit" class="btn primary">確認する</button>' +
          '<label class="inl note"><input type="checkbox" id="auth-remember">このブラウザに記憶する</label>' +
        '</form>' +
        '<div class="msg" id="auth-msg" role="status"></div>' +
        '<ol class="steps"><li>GitHub の Settings → Developer settings → Fine-grained tokens → Generate new token</li><li>Repository access で <b>' + REPO.owner + '/' + REPO.name + '</b> だけを選ぶ</li><li>Permissions → Repository permissions → <b>Contents: Read and write</b> だけを付ける</li><li>表示されたトークンを上に貼る（記憶しない場合は、ページを閉じると消えます）</li></ol>' +
      '</div>' +
      '<div class="auth-ok" id="auth-ok" hidden><span>書き込みできます（<b id="auth-name"></b>）</span><button type="button" class="btn small" id="auth-out">ログアウト</button></div>' +
    '</section>' +
    '<div id="editor" class="view" hidden>' +
    '<section class="panel"><h2 id="f-title">記録を追加</h2>' +
      '<form id="rec-form" novalidate><div class="form-grid">' +
        '<label class="fld"><span>演習日</span><input type="date" id="f-date" required></label>' +
        '<label class="fld"><span>分野</span><select id="f-field">' + opts + '</select></label>' +
        '<div class="fld"><span id="f-exam-l">出題回（元号・年度・期）</span><div class="exam-in" role="group" aria-labelledby="f-exam-l">' +
          '<select id="f-era" aria-label="元号"><option>令和</option><option>平成</option></select>' +
          '<input type="number" id="f-year" min="1" max="30" step="1" inputmode="numeric" aria-label="年度" placeholder="年">' +
          '<select id="f-season" aria-label="春期・秋期"><option value="春">春期</option><option value="秋">秋期</option></select></div></div>' +
        '<label class="fld"><span>得点（0〜20点）</span><input type="number" id="f-score" min="0" max="20" step="1" inputmode="numeric"></label>' +
        '<div class="fld"><span>得点率（自動計算）</span><output class="rate-out" id="f-rate">—</output></div>' +
      '</div><div class="form-actions"><button type="submit" class="btn primary" id="f-submit">表に追加</button><button type="button" class="btn" id="f-cancel" hidden>編集をやめる</button>' +
      '<span class="note">追加・編集・削除は「保存する」を押すとGitHubに保存されます。</span></div>' +
      '<div class="msg" id="f-msg" role="status"></div></form></section>' +
    '<section class="panel"><h2>記録の一覧（Markdownの行の順）</h2><div class="tbl-wrap"><table class="recs" id="rec-table"></table></div></section>' +
    '<section class="panel"><h2>Markdown</h2>' +
      '<div class="md-tools"><label class="btn" for="md-file">.mdを読み込む</label><input type="file" id="md-file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden>' +
      '<button type="button" class="btn" id="md-copy">全文をコピー</button><button type="button" class="btn" id="md-dl">.mdとして書き出す</button>' +
      '<span class="note">左を直接書き換えると、正しい表のときだけ一覧とグラフに反映します。</span></div>' +
      '<div class="md-grid"><textarea id="md-text" spellcheck="false" aria-label="Markdown本文"></textarea><div class="md-preview" id="md-preview" aria-label="プレビュー"></div></div>' +
      '<div class="msg" id="md-msg" role="status"></div></section>' +
    '</div>';

  $('#auth-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var tk = $('#auth-token').value.trim();
    if (!tk) { setMsg($('#auth-msg'), 'err', 'トークンを入力してください。'); return; }
    login(tk, $('#auth-remember').checked, false);
  });
  $('#auth-out').addEventListener('click', logout);
  resetForm();
  $('#f-score').addEventListener('input', updateFormRate);
  $('#f-era').addEventListener('change', function () { $('#f-year').max = C.maxYear($('#f-era').value); });
  $('#rec-form').addEventListener('submit', onFormSubmit);
  $('#f-cancel').addEventListener('click', function () { editIdx = -1; resetForm(); renderRecTable(); });
  $('#rec-table').addEventListener('click', onTableClick);
  $('#md-text').addEventListener('input', function () { applyMarkdownText($('#md-text').value, false); });
  $('#md-file').addEventListener('change', onImport);
  $('#md-copy').addEventListener('click', onCopy);
  $('#md-dl').addEventListener('click', onDownload);
  $('#md-text').value = draft.markdown;
  renderRecTable(); renderPreview(); showMdIssues(doc);
}

/* ---- 認証（トークンはメモリに置く。記憶を選んだときだけ localStorage） ---- */
function login(tk, remember, silent) {
  if (!silent) setMsg($('#auth-msg'), '', '確認しています…');
  G.getUser(tk).then(function (u) {
    if (!u || String(u.login).toLowerCase() !== REPO.owner.toLowerCase()) {
      var e = new Error('owner'); e.code = 'owner'; throw e;
    }
    token = tk; loginName = u.login;
    if (remember) sSet('localStorage', TOKEN_KEY, tk);
    else if (!silent) sDel('localStorage', TOKEN_KEY);
    $('#auth-token').value = '';
    setMsg($('#auth-msg'), '', '');
    enableEditing();
  }).catch(function (err) {
    if (silent) { sDel('localStorage', TOKEN_KEY); return; }
    var m = err.code === 'owner' ? 'このトークンはリポジトリの持ち主のものではありません。' :
      err.code === 'auth' ? 'トークンが無効か期限切れです。発行し直して貼ってください。' :
      err.code === 'network' ? err.message : 'トークンを確認できませんでした（' + err.message + '）。';
    setMsg($('#auth-msg'), 'err', m);
  });
}
function logout() {
  token = null; loginName = ''; sDel('localStorage', TOKEN_KEY);
  $('#auth-in').hidden = false; $('#auth-ok').hidden = true; $('#editor').hidden = true;
  $('#s-save').hidden = true;
  $('#set-note').textContent = 'ここで変えた値はこの画面にだけ反映され、保存はされません。';
  route();
}
function enableEditing() {
  $('#auth-in').hidden = true; $('#auth-ok').hidden = false; $('#auth-name').textContent = loginName;
  $('#editor').hidden = false;
  $('#s-save').hidden = false;
  $('#set-note').textContent = '目標を変えるとすぐ再計算されます。「この目標と基準を保存」を押すと config.json に保存され、閲覧する人の初期値になります。';
  /* 書き込む前提で、トークン付きでGitHub上の最新を読み直す（SHAを確実に得るため） */
  loadAll(true).then(function (b) {
    if (b.source !== 'api') return;
    var dirty = isDirty();
    var changed = b.md !== base.md || b.cfgText !== base.cfgText;
    base = b;
    if (!dirty && changed) { draft = { markdown: b.md, config: copyConfig(b.config) }; doc = parseMarkdown(draft.markdown); view = newView(draft.config); syncSettingsInputs(); $('#md-text').value = draft.markdown; renderRecTable(); }
    afterChange();
  });
  checkStash();
  route();
}

/* ---- 記録フォーム ---- */
function resetForm() {
  $('#f-title').textContent = '記録を追加';
  $('#f-submit').textContent = '表に追加';
  $('#f-cancel').hidden = true;
  $('#f-date').value = todayJST();
  $('#f-year').value = ''; $('#f-score').value = '';
  updateFormRate();
}
function updateFormRate() {
  var v = $('#f-score').value, n = Number(v);
  $('#f-rate').textContent = v !== '' && Number.isInteger(n) && n >= 0 && n <= FULL ? rateOf(n) + '%' : '—';
}
function formRecord() {
  var y = $('#f-year').value, s = $('#f-score').value;
  return { date: $('#f-date').value, field: $('#f-field').value, era: $('#f-era').value, year: y === '' ? NaN : Number(y), season: $('#f-season').value, score: s === '' ? NaN : Number(s) };
}
function setMsg(el, kind, text, list, html) {
  el.className = 'msg' + (kind ? ' ' + kind : '');
  el.innerHTML = esc(text) + (html || '') + (list && list.length ? '<ul>' + list.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>' : '');
}
function onFormSubmit(ev) {
  ev.preventDefault();
  if (mdBroken) { setMsg($('#f-msg'), 'err', 'Markdownにエラーがあるため追加できません。先にMarkdown欄のエラーを直してください。'); return; }
  var r = formRecord(), errs = validateRecord(r);
  if (errs.length) { setMsg($('#f-msg'), 'err', '入力を確認してください。', errs); return; }
  var recs = doc.records.slice(), text;
  if (editIdx >= 0) { recs[editIdx] = r; text = (editIdx + 1) + '件目を更新しました：'; }
  else { recs.push(r); text = '表の最後に追加しました：'; }
  setRecords(recs);
  setMsg($('#f-msg'), 'ok', text + md(r.date) + ' ' + fieldById(r.field).name + ' ' + examLabel(r) + ' ' + r.score + '/20点（未保存）');
  editIdx = -1; resetForm(); renderRecTable();
}
function setRecords(recs) {
  draft.markdown = buildMarkdown({ prefix: doc.prefix, suffix: doc.suffix, records: recs });
  doc = parseMarkdown(draft.markdown);
  $('#md-text').value = draft.markdown;
  showMdIssues(doc);
  afterChange();
}
function renderRecTable() {
  var t = $('#rec-table'); if (!t) return;
  if (!doc.records.length) { t.innerHTML = '<tbody><tr><td class="note">まだ記録がありません。上のフォームから追加してください。</td></tr></tbody>'; return; }
  t.innerHTML = '<thead><tr><th class="num">#</th><th>演習日</th><th>分野</th><th>出題回</th><th class="num">得点</th><th class="num">得点率</th><th></th></tr></thead><tbody>' +
    doc.records.map(function (r, i) {
      var acts = delIdx === i
        ? '<span class="note">削除しますか？</span><button type="button" class="btn small danger" data-act="del-yes" data-i="' + i + '">削除</button><button type="button" class="btn small" data-act="del-no">やめる</button>'
        : '<button type="button" class="btn small" data-act="edit" data-i="' + i + '">編集</button><button type="button" class="btn small danger" data-act="del" data-i="' + i + '">削除</button>';
      return '<tr' + (editIdx === i ? ' class="editing"' : '') + '><td class="num">' + (i + 1) + '</td><td>' + r.date + '</td><td><span class="fname" style="--c:var(--f-' + r.field + ')"><span class="dot"></span>' + esc(fieldById(r.field).name) + '</span></td><td>' + esc(examLabel(r)) + '</td><td class="num">' + r.score + '/20点</td><td class="num">' + rateOf(r.score) + '%</td><td><div class="acts">' + acts + '</div></td></tr>';
    }).join('') + '</tbody>';
}
function onTableClick(ev) {
  var b = ev.target.closest('button[data-act]'); if (!b) return;
  var i = Number(b.getAttribute('data-i')), act = b.getAttribute('data-act');
  if (mdBroken && act !== 'del-no') { setMsg($('#f-msg'), 'err', 'Markdownにエラーがあるため編集できません。先にMarkdown欄を直してください。'); return; }
  if (act === 'edit') {
    var r = doc.records[i]; editIdx = i; delIdx = -1;
    $('#f-date').value = r.date; $('#f-field').value = r.field; $('#f-era').value = r.era; $('#f-year').value = r.year; $('#f-season').value = r.season; $('#f-score').value = r.score;
    updateFormRate();
    $('#f-title').textContent = (i + 1) + '件目を編集'; $('#f-submit').textContent = '更新する'; $('#f-cancel').hidden = false;
    setMsg($('#f-msg'), '', '');
    $('#rec-form').scrollIntoView({ block: 'start' });
  } else if (act === 'del') delIdx = i;
  else if (act === 'del-no') delIdx = -1;
  else if (act === 'del-yes') {
    var gone = doc.records[i], recs = doc.records.slice(); recs.splice(i, 1);
    delIdx = -1; if (editIdx === i) { editIdx = -1; resetForm(); } else if (editIdx > i) editIdx--;
    setRecords(recs);
    setMsg($('#f-msg'), 'ok', (i + 1) + '件目（' + md(gone.date) + ' ' + fieldById(gone.field).name + ' ' + examLabel(gone) + '）を削除しました（未保存）');
  }
  renderRecTable();
}

/* ---- Markdown 直接編集 ---- */
function applyMarkdownText(text, setArea) {
  var p = parseMarkdown(text);
  showMdIssues(p);
  if (p.errors.length) { mdBroken = true; renderPreview(text); updateSavebar(); return false; }
  mdBroken = false;
  draft.markdown = text; doc = p;
  if (setArea) $('#md-text').value = text;
  editIdx = -1; delIdx = -1; resetForm(); renderRecTable(); afterChange(true);
  return true;
}
function showMdIssues(p) {
  var el = $('#md-msg'); if (!el) return;
  if (p.errors.length) setMsg(el, 'err', 'Markdownにエラーがあるため、一覧とグラフには反映していません。', p.errors.map(function (e) { return (e.line ? e.line + '行目：' : '') + e.msg; }));
  else if (p.warnings.length) setMsg(el, '', '読み取れました（' + p.records.length + '件）。注意：', p.warnings.map(function (e) { return e.line + '行目：' + e.msg; }));
  else setMsg(el, 'ok', '正しく読み取れています（' + p.records.length + '件）。');
}
function onImport(ev) {
  var file = ev.target.files && ev.target.files[0]; if (!file) return;
  var rd = new FileReader();
  rd.onload = function () {
    var text = String(rd.result);
    var ok = applyMarkdownText(text, true);
    if (!ok) $('#md-text').value = text;
    setMsg($('#f-msg'), ok ? 'ok' : 'err', ok ? '「' + file.name + '」を読み込みました（未保存）。' : '「' + file.name + '」の表にエラーがあります。Markdown欄で直してください。');
    ev.target.value = '';
  };
  rd.onerror = function () { setMsg($('#md-msg'), 'err', 'ファイルを読めませんでした。もう一度選んでください。'); };
  rd.readAsText(file, 'utf-8');
}
function onCopy() {
  var text = $('#md-text').value;
  var done = function () { setMsg($('#md-msg'), 'ok', 'Markdownの全文をコピーしました。'); };
  var fallback = function () { var ta = $('#md-text'); ta.focus(); ta.select(); setMsg($('#md-msg'), '', 'コピーできなかったので全文を選択しました。⌘C（Ctrl+C）でコピーしてください。'); };
  try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
}
function onDownload() {
  var url = URL.createObjectURL(new Blob([$('#md-text').value], { type: 'text/markdown;charset=utf-8' }));
  var a = document.createElement('a');
  a.href = url; a.download = MD_PATH;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}
/* 簡易プレビュー（見出し・表・段落のみ） */
function renderPreview(text) {
  var el = $('#md-preview'); if (!el) return;
  var ls = String(text == null ? draft.markdown : text).replace(/\r\n?/g, '\n').split('\n');
  var html = '', i = 0;
  while (i < ls.length) {
    var l = ls[i], h = /^(#{1,3})\s+(.*)$/.exec(l);
    if (h) { html += '<h' + h[1].length + '>' + esc(h[2]) + '</h' + h[1].length + '>'; i++; continue; }
    if (l.trim().charAt(0) === '|') {
      var rows = []; while (i < ls.length && ls[i].trim().charAt(0) === '|') rows.push(ls[i++]);
      var hasSep = rows.length > 1 && C.SEP_RE.test(rows[1]);
      var aligns = hasSep ? C.splitRow(rows[1]).map(function (c) { return /:$/.test(c) ? ' class="r"' : ''; }) : [];
      html += '<table>' + rows.map(function (r, k) {
        if (hasSep && k === 1) return '';
        var tag = hasSep && k === 0 ? 'th' : 'td';
        return '<tr>' + C.splitRow(r).map(function (c, j) { return '<' + tag + (tag === 'td' ? (aligns[j] || '') : '') + '>' + esc(c) + '</' + tag + '>'; }).join('') + '</tr>';
      }).join('') + '</table>';
      continue;
    }
    if (l.trim() === '') { i++; continue; }
    var para = []; while (i < ls.length && ls[i].trim() !== '' && ls[i].trim().charAt(0) !== '|' && !/^#{1,3}\s/.test(ls[i])) para.push(ls[i++]);
    html += '<p>' + para.map(esc).join('<br>') + '</p>';
  }
  el.innerHTML = html || '<p class="note">（空です）</p>';
}

/* ---- 保存 ---- */
function isDirty() { return draft.markdown !== base.md || !sameConfig(draft.config, base.config); }
function afterChange(keepText) {
  renderDash();
  if (token) {
    if (!keepText && $('#md-text') && document.activeElement !== $('#md-text')) $('#md-text').value = draft.markdown;
    renderPreview();
    if (isDirty()) sSet('sessionStorage', DRAFT_KEY, JSON.stringify(draft)); else sDel('sessionStorage', DRAFT_KEY);
  }
  updateSavebar();
}
function setSaveStatus(kind, text, html) { var st = $('#save-st'); st.className = 'st' + (kind ? ' ' + kind : ''); st.innerHTML = esc(text) + (html || ''); }
function updateSavebar() {
  if (!token) { $('#savebar').hidden = true; return; }
  var dirty = isDirty();
  $('#savebar').hidden = !dirty && !saving && curView !== 'admin';
  if (!saving && !$('#save-st').dataset.keep) {
    if (mdBroken) setSaveStatus('err', 'Markdownにエラーがあるため保存できません。');
    else if (dirty) setSaveStatus('dirty', '保存していない変更があります。');
    else setSaveStatus('', '変更はすべてGitHubに保存済みです。');
  }
  $('#save-btn').disabled = saving || !dirty || mdBroken;
  var box = $('#discard-box');
  if (!dirty || saving) { box.innerHTML = ''; discardAsk = false; }
  else box.innerHTML = discardAsk
    ? '<span class="note">変更を捨てますか？</span> <button type="button" class="btn small danger" id="discard-yes">捨てる</button> <button type="button" class="btn small" id="discard-no">やめる</button>'
    : '<button type="button" class="btn" id="discard">変更を破棄</button>';
}
function keepStatus(on) { if (on) $('#save-st').dataset.keep = '1'; else delete $('#save-st').dataset.keep; }
function onDiscardClick(ev) {
  var id = ev.target.id;
  keepStatus(false);
  if (id === 'discard') discardAsk = true;
  else if (id === 'discard-no') discardAsk = false;
  else if (id === 'discard-yes') {
    discardAsk = false; resetDraftToBase();
    setSaveStatus('', '変更を破棄しました。'); keepStatus(true);
    return;
  }
  updateSavebar();
}
function resetDraftToBase() {
  draft = { markdown: base.md, config: copyConfig(base.config) }; doc = parseMarkdown(draft.markdown); mdBroken = false;
  view.targets = Object.assign({}, base.config.targets); view.ref = base.config.ref; syncSettingsInputs();
  if ($('#md-text')) { $('#md-text').value = draft.markdown; showMdIssues(doc); editIdx = delIdx = -1; resetForm(); renderRecTable(); }
  afterChange();
}
function changeSummary(before, after) {
  var a = parseMarkdown(before).records.length, b = parseMarkdown(after).records.length;
  return b > a ? (b - a) + '件追加' : b < a ? (a - b) + '件削除' : '記録を修正';
}
function save() {
  if (!token || saving) return;
  keepStatus(false);
  var p = parseMarkdown(draft.markdown);
  if (p.errors.length) { mdBroken = true; showMdIssues(p); updateSavebar(); return; }
  var mdText = buildMarkdown(p);
  var cfgText = C.configText(draft.config);
  var steps = Promise.resolve(), commits = [];
  saving = true; updateSavebar();
  setSaveStatus('', 'GitHubに保存しています…');
  sSet('sessionStorage', DRAFT_KEY, JSON.stringify(draft));
  if (mdText !== base.md) {
    steps = steps.then(function () {
      if (!base.mdSha) throw Object.assign(new Error('GitHub上の最新を確認できていません。'), { code: 'nosha' });
      return G.saveFile({ repo: REPO, path: MD_PATH, token: token, baseSha: base.mdSha, text: mdText, message: '成績記録を更新（' + changeSummary(base.md, mdText) + '）' })
        .then(function (r) { base.md = mdText; base.mdSha = r.sha; if (r.url) commits.push(r.url); });
    });
  }
  if (cfgText !== base.cfgText) {
    steps = steps.then(function () {
      if (!base.cfgSha) throw Object.assign(new Error('GitHub上の最新を確認できていません。'), { code: 'nosha' });
      return G.saveFile({ repo: REPO, path: CFG_PATH, token: token, baseSha: base.cfgSha, text: cfgText, message: '目標と参考基準を更新' })
        .then(function (r) { base.cfgText = cfgText; base.config = C.normConfig(JSON.parse(cfgText)); base.cfgSha = r.sha; if (r.url) commits.push(r.url); });
    });
  }
  steps.then(function () {
    saving = false;
    draft.markdown = mdText; doc = parseMarkdown(mdText);
    base.at = nowJST(); base.source = 'api';
    sDel('sessionStorage', DRAFT_KEY);
    if ($('#md-text')) $('#md-text').value = mdText;
    renderRecTable(); afterChange();
    var link = commits.length ? ' <a href="' + esc(commits[commits.length - 1]) + '" target="_blank" rel="noopener">コミットを見る</a>' : '';
    setSaveStatus('ok', '保存しました（' + base.at + '）。グラフにも反映済みです。', link); keepStatus(true);
  }, function (err) {
    saving = false;
    var code = err && err.code, msg;
    if (code === 'conflict' || code === 'nosha') {
      msg = 'GitHub上の記録が、このページを開いた後に別の場所で更新されています。上書きはしていません。';
      $('#conflict-msg').textContent = msg + '「最新を読み込む」を押すと最新版を表示し、今の変更は下書きとして残します。';
      $('#conflict').hidden = false;
    } else if (code === 'auth') msg = 'トークンが無効か期限切れです。ログアウトして、発行し直したトークンを入れてください。';
    else if (code === 'forbidden') msg = 'このトークンには書き込み権限がありません（Contents: Read and write が必要です）。';
    else if (code === 'rate') msg = 'GitHub APIの回数制限に達しました。少し待ってからもう一度押してください。';
    else if (code === 'network') msg = 'GitHubに接続できませんでした。変更は残っているので、通信を確かめてもう一度押してください。';
    else if (code === 'verify') msg = '保存後の確認で中身が一致しませんでした。「最新を読み込む」で状態を確かめてください。';
    else msg = '保存できませんでした（' + (err && err.message ? err.message : '不明なエラー') + '）。変更は残っています。';
    updateSavebar();
    setSaveStatus('err', msg); keepStatus(true);
  });
}
function reloadLatest() {
  sSet('sessionStorage', DRAFT_KEY, JSON.stringify(draft));
  $('#conflict').hidden = true;
  loadAll(!!token).then(function (b) {
    base = b; resetDraftToBase(); keepStatus(false); checkStash();
  });
}
function checkStash() {
  var raw = sGet('sessionStorage', DRAFT_KEY), st = null;
  try { st = raw ? JSON.parse(raw) : null; } catch (e) { st = null; }
  if (st && typeof st.markdown === 'string' && (st.markdown !== base.md || !sameConfig(C.normConfig(st.config), base.config))) $('#restore').hidden = false;
  else { $('#restore').hidden = true; sDel('sessionStorage', DRAFT_KEY); }
}
function restoreDraft() {
  var st; try { st = JSON.parse(sGet('sessionStorage', DRAFT_KEY)); } catch (e) { st = null; }
  $('#restore').hidden = true;
  if (!st) return;
  draft.config = C.normConfig(st.config);
  view.targets = Object.assign({}, draft.config.targets); view.ref = draft.config.ref; syncSettingsInputs();
  if (!applyMarkdownText(st.markdown, true)) { $('#md-text').value = st.markdown; }
  go('admin');
}

/* ---- 起動 ---- */
loadAll(false).then(function (b) {
  base = b;
  draft = { markdown: b.md, config: copyConfig(b.config) };
  doc = parseMarkdown(draft.markdown);
  view = newView(draft.config);
  buildShell(); buildSettings(); buildAdmin();
  if (doc.errors.length) $('#src').textContent = 'Markdownの表に読めない行があります。管理ページで直してください。';
  renderDash(); route();
  var saved = sGet('localStorage', TOKEN_KEY);
  if (saved) login(saved, true, true);
}).catch(function () {
  $('#app').innerHTML = '<p class="loading wrap">成績データを読み込めませんでした。時間をおいて再読み込みしてください。</p>';
});
})();
