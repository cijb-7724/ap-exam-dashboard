/* 応用情報 科目B 成績サイトの保存先。
   GET  … 今の記録（Markdown全文・設定JSON・版番号）を返す
   POST … {baseVersion, markdown, config} を受け取り、版番号が一致したときだけ保存する
   認証はしない（本人の希望）。データはこのスクリプトのプロパティに置く。 */
var CHUNK = 2500;           // 1つのプロパティは約9KBまで。日本語は1文字3バイトなので2500文字ずつに分ける
var MAX_MD = 300000;
var MAX_CFG = 5000;
var KEEP_BACKUPS = 5;       // 直前の版を5つまで残す

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function readChunks_(p, prefix) {
  var n = Number(p.getProperty(prefix + 'N') || 0), s = '';
  for (var i = 0; i < n; i++) s += p.getProperty(prefix + i) || '';
  return s;
}
function writeChunks_(p, prefix, text) {
  var old = Number(p.getProperty(prefix + 'N') || 0);
  var n = Math.max(1, Math.ceil(text.length / CHUNK));
  var props = {};
  for (var i = 0; i < n; i++) props[prefix + i] = text.slice(i * CHUNK, (i + 1) * CHUNK);
  props[prefix + 'N'] = String(n);
  p.setProperties(props);
  for (var j = n; j < old; j++) p.deleteProperty(prefix + j);
}
function readState_() {
  var p = PropertiesService.getScriptProperties();
  return {
    markdown: readChunks_(p, 'md'),
    config: p.getProperty('config') || '',
    version: Number(p.getProperty('version') || 0),
    updatedAt: p.getProperty('updatedAt') || ''
  };
}
function doGet() {
  return json_({ ok: true, state: readState_() });
}
function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, code: 'invalid', message: '送られた内容を読めませんでした。' }); }
  if (typeof body.markdown !== 'string' || body.markdown.length > MAX_MD) return json_({ ok: false, code: 'invalid', message: 'Markdownが空か大きすぎます。' });
  if (typeof body.config !== 'string' || body.config.length > MAX_CFG) return json_({ ok: false, code: 'invalid', message: '設定が大きすぎます。' });
  try { JSON.parse(body.config); } catch (err) { return json_({ ok: false, code: 'invalid', message: '設定がJSONではありません。' }); }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return json_({ ok: false, code: 'busy', message: 'ほかの保存と重なりました。もう一度押してください。' });
  try {
    var p = PropertiesService.getScriptProperties();
    var cur = readState_();
    if (Number(body.baseVersion) !== cur.version) return json_({ ok: false, code: 'conflict', state: cur });
    if (cur.version > 0) {
      for (var k = KEEP_BACKUPS - 1; k >= 1; k--) {
        var prev = readChunks_(p, 'bak' + (k - 1) + '_');
        if (prev) writeChunks_(p, 'bak' + k + '_', prev);
      }
      writeChunks_(p, 'bak0_', cur.markdown);
    }
    writeChunks_(p, 'md', body.markdown);
    p.setProperties({ config: body.config, version: String(cur.version + 1), updatedAt: new Date().toISOString() });
    return json_({ ok: true, state: readState_() });
  } finally {
    lock.releaseLock();
  }
}
