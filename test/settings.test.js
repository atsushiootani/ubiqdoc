const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Settings, validDir } = require('../host/settings.js');
const { DEFAULT_ALLOWLIST } = require('../extension/lib/allowlist.js');

function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ubq-kb-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const kb = path.join(home, 'team-kb');
  const root = path.join(home, 'ubiqdoc');
  fs.mkdirSync(kb);
  fs.mkdirSync(root);
  return { home, kb, root, opts: { home, root } };
}

test('validDir: ホームの下の実在するフォルダだけ、realpath にして受け付ける', (t) => {
  const { home, kb, root, opts } = sandbox(t);
  assert.equal(validDir(kb, opts), fs.realpathSync(kb));
  assert.throws(() => validDir('team-kb', opts), /絶対パス/);
  assert.throws(() => validDir(path.join(home, 'nope'), opts), /見つかりません/);
  assert.throws(() => validDir(home, opts), /ホームの下/);
  assert.throws(() => validDir(os.tmpdir(), opts), /ホームの下/);
  fs.writeFileSync(path.join(home, 'file.txt'), 'x');
  assert.throws(() => validDir(path.join(home, 'file.txt'), opts), /フォルダではありません/);
  assert.throws(() => validDir(path.join(root), opts), /ubiqdoc 自身/);
});

test('validDir: ホームの外を指すシンボリックリンクは断る', (t) => {
  const { home, opts } = sandbox(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ubq-out-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.symlinkSync(outside, path.join(home, 'link'));
  assert.throws(() => validDir(path.join(home, 'link'), opts), /ホームの下/);
});

test('Settings: 知識を足す・直す・外す。パスはオプション画面向け (withDirs) にだけ返す', (t) => {
  const { home, kb, opts } = sandbox(t);
  const file = path.join(home, 'data', 'settings.json');
  const st = new Settings(file, opts);
  const added = st.addKnowledge('  ほしぞら班  ', kb);
  assert.equal(added.name, 'ほしぞら班');
  assert.deepEqual(st.view().knowledge, [{ id: added.id, name: 'ほしぞら班' }]);
  assert.equal(st.view({ withDirs: true }).knowledge[0].dir, fs.realpathSync(kb));
  assert.throws(() => st.addKnowledge('', kb), /名前/);

  const kb2 = path.join(home, 'kb2');
  fs.mkdirSync(kb2);
  st.updateKnowledge(added.id, { name: '班', dir: kb2 });
  const again = new Settings(file, opts);
  assert.deepEqual([again.getKnowledge(added.id).name, again.getKnowledge(added.id).dir], ['班', fs.realpathSync(kb2)]);
  assert.throws(() => again.updateKnowledge(added.id, { dir: '/tmp' }), /ホームの下/);
  assert.throws(() => again.updateKnowledge('k_none', { name: 'x' }), /見つかりません/);
});

test('Settings: サイトの一覧は、保存するまで既定。不正なパターンは断り、無い知識は外す', (t) => {
  const { home, kb, opts } = sandbox(t);
  const st = new Settings(path.join(home, 'data', 'settings.json'), opts);
  assert.equal(st.view().saved, false);
  assert.deepEqual(st.view().sites, DEFAULT_ALLOWLIST);
  const k = st.addKnowledge('班', kb);
  st.update({ sites: [{ pattern: 'https://www.notion.so/*', root: '', knowledge: k.id }, { pattern: 'https://github.com/*', root: '.markdown-body', knowledge: 'k_none' }], model: 'sonnet' });
  assert.deepEqual(st.view().sites, [{ pattern: 'https://www.notion.so/*', root: 'main', knowledge: k.id }, { pattern: 'https://github.com/*', root: '.markdown-body' }]);
  assert.equal(st.view().model, 'sonnet');
  assert.throws(() => st.update({ sites: [{ pattern: 'notion.so', root: 'main' }] }), /パターンが不正/);
  assert.throws(() => st.update({ model: 'gpt' }), /モデル/);

  // 知識を消すと、結び付けていたサイトからも外れる
  st.removeKnowledge(k.id);
  assert.deepEqual(st.view().sites[0], { pattern: 'https://www.notion.so/*', root: 'main' });
});

test('Settings: 前の版の chrome.storage の設定は、まだ保存が無いときだけ引き継ぐ', (t) => {
  const { home, opts } = sandbox(t);
  const st = new Settings(path.join(home, 'data', 'settings.json'), opts);
  const old = [{ pattern: 'https://example.com/*', root: 'article' }];
  assert.equal(st.importOld({ sites: old, model: 'opus' }), true);
  assert.deepEqual([st.view().sites, st.view().model], [old, 'opus']);
  assert.equal(st.importOld({ sites: [], model: 'haiku' }), false);
  assert.deepEqual(st.view().sites, old);
});
