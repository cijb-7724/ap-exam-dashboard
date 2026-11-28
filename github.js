/* GitHub REST API でリポジトリ内のファイルを読み書きする。ブラウザでは window.APGitHub、Node では require で使う。
   トークンは呼び出し側から引数で受け取るだけで、ここでは保存も出力もしない。 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.APGitHub = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var API = 'https://api.github.com';

  function GitHubError(code, message, status) {
    var e = new Error(message);
    e.code = code; e.status = status || 0;
    return e;
  }
  function encPath(p) { return p.split('/').map(encodeURIComponent).join('/'); }
  function b64encode(text) {
    var bytes = new TextEncoder().encode(text), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function request(url, opt) {
    opt = opt || {};
    var headers = { Accept: 'application/vnd.github+json' };
    if (opt.token) headers.Authorization = 'Bearer ' + opt.token;
    if (opt.body) headers['Content-Type'] = 'application/json';
    return fetch(url, { method: opt.method || 'GET', headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined, cache: 'no-store' })
      .catch(function () { throw GitHubError('network', 'GitHubに接続できませんでした。通信状態を確かめてください。'); })
      .then(function (res) {
        return res.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
          if (res.ok) return data;
          var msg = (data && data.message) || res.statusText || 'エラー';
          var code = 'http';
          if (res.status === 401) code = 'auth';
          else if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') code = 'rate';
          else if (res.status === 403 || res.status === 404) code = 'forbidden';
          else if (res.status === 409) code = 'conflict';
          else if (res.status === 422 && /sha/i.test(msg)) code = 'conflict';
          else if (res.status === 422) code = 'invalid';
          throw GitHubError(code, msg, res.status);
        });
      });
  }
  function contentsUrl(repo, path) { return API + '/repos/' + repo.owner + '/' + repo.name + '/contents/' + encPath(path); }

  /* ファイルの最新の中身とSHAを取る */
  function getFile(repo, path, token) {
    return request(contentsUrl(repo, path) + '?ref=' + encodeURIComponent(repo.branch), { token: token })
      .then(function (d) { return { sha: d.sha, text: b64decode(d.content) }; });
  }
  /* トークンの持ち主を確かめる */
  function getUser(token) { return request(API + '/user', { token: token }); }

  /* 安全な保存：
     1. GitHub上の最新とSHAを取る
     2. 読み込んだときのSHA(baseSha)と違えば、他の変更を上書きしないよう conflict で止める
     3. PUT でコミットする（SHAを付けるので、間に別の更新が入ってもGitHub側で拒否される）
     4. もう一度読み直して、保存した中身になっているか確かめる */
  function saveFile(o) {
    var repo = o.repo, path = o.path, token = o.token;
    return getFile(repo, path, token).then(function (cur) {
      if (cur.text === o.text) return { sha: cur.sha, unchanged: true };
      if (o.baseSha && cur.sha !== o.baseSha) throw GitHubError('conflict', '読み込んだ後に、GitHub上の「' + path + '」が別の場所で更新されています。');
      return request(contentsUrl(repo, path), {
        token: token, method: 'PUT',
        body: { message: o.message, content: b64encode(o.text), sha: cur.sha, branch: repo.branch }
      }).then(function (put) {
        return getFile(repo, path, token).then(function (after) {
          if (after.text !== o.text) throw GitHubError('verify', '保存後に読み直した中身が一致しませんでした。');
          return { sha: after.sha, commit: put && put.commit ? put.commit.sha : null, url: put && put.commit ? put.commit.html_url : null };
        });
      });
    });
  }

  return { getFile: getFile, getUser: getUser, saveFile: saveFile, b64encode: b64encode, b64decode: b64decode };
});
