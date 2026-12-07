// 拡張の設定。サイトごとの設定・モデル・知識を data/settings.json に 1 つにまとめて置く
// (data/ は guard.js がコミットされないことを確かめている)。
// 知識は、チームの資料などを置いた手元のフォルダに名前を付けたもの。知識を結び付けたサイトの質問は、
// そのフォルダを作業ディレクトリにした claude が答える (core/claude.js)
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { writeAtomic } = require('./fsutil.js');
const { DEFAULT_ALLOWLIST, FALLBACK_ROOT, patternToRegExp } = require('../extension/lib/allowlist.js');

const ROOT = path.resolve(__dirname, '..');
const MODELS = ['haiku', 'sonnet', 'opus'];
const MAX_NAME = 40;
const MAX_SITES = 100;
const MAX_ROOT = 200;

// ホームの下にある実在のフォルダだけを受け付ける。シンボリックリンクは解いてから比べる
function validDir(dir, { home = os.homedir(), root = ROOT } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('フォルダは絶対パスで書いてください');
  let abs;
  try { abs = fs.realpathSync(dir); } catch { throw new Error('フォルダが見つかりません'); }
  const realHome = fs.realpathSync(home);
  if (!abs.startsWith(realHome + path.sep)) throw new Error('ホームの下のフォルダだけ登録できます');
  if (!fs.statSync(abs).isDirectory()) throw new Error('フォルダではありません');
  const realRoot = fs.realpathSync(root);
  if (abs === realRoot || abs.startsWith(realRoot + path.sep)) throw new Error('ubiqdoc 自身のフォルダは登録できません');
  return abs;
}

function validName(name) {
  const n = String(name || '').trim().slice(0, MAX_NAME);
  if (!n) throw new Error('名前を入れてください');
  return n;
}

class Settings {
  constructor(file, opts = {}) {
    this.file = file;
    this.opts = opts;
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* まだ無い */ }
    this.knowledge = Array.isArray(d.knowledge) ? d.knowledge : [];
    this.sites = Array.isArray(d.sites) ? d.sites : null;   // null は「まだ一度も保存していない」(既定の一覧を使う)
    this.model = MODELS.includes(d.model) ? d.model : 'haiku';
  }

  save() { writeAtomic(this.file, JSON.stringify({ sites: this.sites, model: this.model, knowledge: this.knowledge }, null, 2)); }

  // 拡張に返す形。知識のフォルダのパスは、オプション画面にだけ返す (withDirs)
  view({ withDirs = false } = {}) {
    return {
      sites: this.sites || DEFAULT_ALLOWLIST.map((e) => ({ ...e })),
      model: this.model,
      knowledge: this.knowledge.map(({ id, name, dir }) => (withDirs ? { id, name, dir } : { id, name })),
      saved: !!this.sites,
    };
  }

  getKnowledge(id) { return this.knowledge.find((k) => k.id === id) || null; }

  // サイトの行を確かめて整える。パターンが Chrome の match pattern でなければ断る。無い知識は外す
  cleanSites(list) {
    if (!Array.isArray(list)) throw new Error('サイトの一覧が不正です');
    if (list.length > MAX_SITES) throw new Error(`サイトは ${MAX_SITES} 行までです`);
    return list.map((e) => {
      const pattern = String(e?.pattern || '').trim();
      if (!patternToRegExp(pattern)) throw new Error(`パターンが不正です: ${pattern || '(空)'}`);
      const root = String(e.root || '').trim().slice(0, MAX_ROOT) || FALLBACK_ROOT;
      const out = { pattern, root };
      if (e.knowledge && this.getKnowledge(e.knowledge)) out.knowledge = e.knowledge;
      return out;
    });
  }

  update({ sites, model }) {
    if (sites !== undefined) this.sites = this.cleanSites(sites);
    if (model !== undefined) {
      if (!MODELS.includes(model)) throw new Error('モデルが不正です');
      this.model = model;
    }
    this.save();
  }

  // 前の版は拡張の chrome.storage に置いていた。まだ一度も保存していなければ、それを引き継ぐ
  importOld({ sites, model }) {
    if (this.sites) return false;
    this.update({ sites: sites || DEFAULT_ALLOWLIST, model: MODELS.includes(model) ? model : undefined });
    return true;
  }

  addKnowledge(name, dir) {
    const k = { id: `k_${crypto.randomBytes(4).toString('hex')}`, name: validName(name), dir: validDir(dir, this.opts), addedAt: new Date().toISOString() };
    this.knowledge.push(k);
    this.save();
    return { id: k.id, name: k.name };
  }

  updateKnowledge(id, { name, dir }) {
    const k = this.getKnowledge(id);
    if (!k) throw new Error('知識が見つかりません');
    const next = { name: name === undefined ? k.name : validName(name), dir: dir === undefined ? k.dir : validDir(dir, this.opts) };
    Object.assign(k, next);
    this.save();
    return { id: k.id, name: k.name };
  }

  // 知識を消したら、結び付けていたサイトからも外す
  removeKnowledge(id) {
    const before = this.knowledge.length;
    this.knowledge = this.knowledge.filter((k) => k.id !== id);
    if (this.knowledge.length === before) return false;
    if (this.sites) this.sites = this.sites.map((e) => (e.knowledge === id ? { pattern: e.pattern, root: e.root } : e));
    this.save();
    return true;
  }
}

module.exports = { Settings, validDir, MODELS };
