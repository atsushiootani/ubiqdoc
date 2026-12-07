// ページごとのベースセッション。本文とリンクの一覧を読ませて「OK」とだけ返させたセッションで、
// 抜き出し・補足書き・質問はどれもここから fork する (本文ぶんがプロンプトキャッシュに乗る)
const { runClaude } = require('../core/claude.js');
const { EXT_SYSTEM_PROMPT, EXT_KB_SYSTEM_PROMPT, basePrompt } = require('../core/prompts.js');
const { textHash } = require('./pages.js');

class Bases {
  constructor({ pages, run = runClaude }) {
    this.pages = pages;
    this.run = run;
    this.creating = new Map();
  }

  // kb (知識) があるときは、作業ディレクトリと system prompt が変わる (core/claude.js)
  opts(kb, extra = {}) {
    return kb ? { systemPrompt: EXT_KB_SYSTEM_PROMPT, kb, ...extra } : { systemPrompt: EXT_SYSTEM_PROMPT, ...extra };
  }

  // ベースの記録。知識なしは今までどおり page 直下、知識ありは page.kbBases[知識の id]。
  // claude の --resume は同じ作業ディレクトリからしか効かないので、知識ごとに別のベースを作る
  baseOf(page, kb) {
    if (!kb) return { sessionId: page.baseSessionId, model: page.baseModel, hash: page.textHash };
    const b = (page.kbBases || {})[kb.id];
    return b && b.dir === kb.dir ? b : {};
  }

  setBase(page, kb, b) {
    if (!kb) {
      page.baseSessionId = b.sessionId;
      page.baseModel = b.model;
      page.textHash = b.hash;
      return;
    }
    page.kbBases = page.kbBases || {};
    if (b.sessionId) page.kbBases[kb.id] = { ...b, dir: kb.dir };
    else delete page.kbBases[kb.id];
  }

  ensure(key, kb) {
    const page = this.pages.get(key);
    const text = this.pages.readText(key);
    const hash = textHash(text);
    const cur = this.baseOf(page, kb);
    if (cur.sessionId && cur.model === page.model && cur.hash === hash) return Promise.resolve(cur.sessionId);
    const ck = `${key}:${kb ? kb.id : '-'}:${hash}:${page.model}`;
    if (this.creating.has(ck)) return this.creating.get(ck);
    const model = page.model;
    const p = this.run(['--model', model], basePrompt(text, page.links), this.opts(kb))
      .then((r) => {
        const pg = this.pages.get(key);
        this.setBase(pg, kb, { sessionId: r.session_id, model, hash });
        this.pages.save(key);
        return r.session_id;
      })
      .finally(() => this.creating.delete(ck));
    this.creating.set(ck, p);
    return p;
  }

  async fork(key, prompt, { onDelta, kb } = {}) {
    const go = async (retry) => {
      const base = await this.ensure(key, kb);
      const page = this.pages.get(key);
      try {
        return await this.run(['--model', page.model, '--resume', base, '--fork-session'], prompt, this.opts(kb, { onDelta }));
      } catch (e) {
        if (retry && /No conversation found/i.test(e.message)) {
          this.setBase(page, kb, { ...this.baseOf(page, kb), sessionId: null });
          this.pages.save(key);
          return go(false);
        }
        throw e;
      }
    };
    return go(true);
  }

  resume(key, sessionId, prompt, { onDelta, kb } = {}) {
    const page = this.pages.get(key);
    return this.run(['--model', page.model, '--resume', sessionId], prompt, this.opts(kb, { onDelta }));
  }
}

module.exports = { Bases };
