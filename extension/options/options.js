const { FALLBACK_ROOT } = self.ubqAllowlist;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 設定の正本は host の data/settings.json。読み書きは background 経由で host に頼む
const port = chrome.runtime.connect({ name: 'ubq' });
const waiting = new Map();
let seq = 0;
port.onMessage.addListener((m) => {
  const w = waiting.get(m.id);
  if (!w || (m.type !== 'result' && m.type !== 'error')) return;
  waiting.delete(m.id);
  m.type === 'result' ? w.resolve(m.data) : w.reject(new Error(m.message));
});
function hostReq(type, payload = {}) {
  return new Promise((resolve, reject) => {
    const id = `o${++seq}`;
    waiting.set(id, { resolve, reject });
    port.postMessage({ ...payload, id, type });
  });
}

let state = null;          // { sites, model, knowledge: { id, name, dir }[] }
let editingSite = -1;      // 編集中のサイトの行 (-1 は無し)
let editingKb = null;      // 編集中の知識の id

// 操作の結果を出す。失敗したら理由を、成功したら消す
function say(where, err) { $(where).textContent = err ? err.message || String(err) : ''; }

// 設定を保存して描き直す。host が断ったら (パターンが不正など) 理由を出して、表は元のまま
async function saveSites(sites, where = '#sites-msg') {
  try {
    state = await hostReq('settings-save', { sites });
    editingSite = -1;
    say(where);
  } catch (e) { say(where, e); }
  render();
}

async function load() {
  try {
    state = await hostReq('settings-get');
    say('#sites-msg');
  } catch (e) {
    state = null;
    say('#sites-msg', new Error(`host につながらないので、設定を読めません (${e.message})。下の「native host」を見てください`));
  }
  render();
}

// 描き直しが重なっても行が二重にならないよう、組み終えた最後の回だけを表に入れる
let renderGen = 0;
async function render() {
  const gen = ++renderGen;
  document.body.classList.toggle('offline', !state);
  if (!state) { $('#rows').replaceChildren(); $('#kb-rows').replaceChildren(); return; }
  $('#model').value = state.model;
  const rows = document.createDocumentFragment();
  for (const [i, e] of state.sites.entries()) {
    const granted = await chrome.permissions.contains({ origins: [e.pattern] }).catch(() => false);
    const tr = document.createElement('tr');
    const opts = [{ id: '', name: 'なし' }, ...state.knowledge]
      .map((k) => `<option value="${esc(k.id)}"${(e.knowledge || '') === k.id ? ' selected' : ''}>${esc(k.name)}</option>`).join('');
    if (i === editingSite) {
      tr.innerHTML = `<td><input type="text" data-f="pattern" value="${esc(e.pattern)}"></td>
        <td><input type="text" data-f="root" value="${esc(e.root)}"></td>
        <td><select data-act="kb">${opts}</select></td>
        <td colspan="2"><button data-act="save">保存</button> <button data-act="cancel">やめる</button></td>`;
      tr.querySelector('[data-act=save]').addEventListener('click', async () => {
        const pattern = tr.querySelector('[data-f=pattern]').value.trim();
        const root = tr.querySelector('[data-f=root]').value.trim() || FALLBACK_ROOT;
        // アクセス権の要求はボタンを押した操作の中でしか出せないので、保存より先に求める
        if (pattern !== e.pattern) await chrome.permissions.request({ origins: [pattern] }).catch(() => {});
        const knowledge = tr.querySelector('[data-act=kb]').value || undefined;
        await saveSites(state.sites.map((x, j) => (j === i ? { pattern, root, knowledge } : x)));
      });
      tr.querySelector('[data-act=cancel]').addEventListener('click', () => { editingSite = -1; say('#sites-msg'); render(); });
    } else {
      tr.innerHTML = `<td>${esc(e.pattern)}</td><td>${esc(e.root)}</td>
        <td><select data-act="kb">${opts}</select></td>
        <td>${granted ? '<span class="ok">許可済み</span>' : '<button data-act="grant">許可する</button>'}</td>
        <td><button data-act="edit">編集</button> <button data-act="del">削除</button></td>`;
      tr.querySelector('[data-act=grant]')?.addEventListener('click', async () => {
        await chrome.permissions.request({ origins: [e.pattern] }).catch(() => {});
        render();
      });
      tr.querySelector('[data-act=edit]').addEventListener('click', () => { editingSite = i; render(); });
      tr.querySelector('[data-act=del]').addEventListener('click', () => saveSites(state.sites.filter((_, j) => j !== i)));
      tr.querySelector('[data-act=kb]').addEventListener('change', (ev) => {
        saveSites(state.sites.map((x, j) => (j === i ? { pattern: x.pattern, root: x.root, knowledge: ev.target.value || undefined } : x)));
      });
    }
    rows.appendChild(tr);
  }

  const kbRows = document.createDocumentFragment();
  if (!state.knowledge.length) kbRows.append(Object.assign(document.createElement('tr'), { innerHTML: '<td class="muted" colspan="3">まだありません</td>' }));
  for (const k of state.knowledge) {
    const tr = document.createElement('tr');
    const used = state.sites.filter((e) => e.knowledge === k.id).length;
    if (k.id === editingKb) {
      tr.innerHTML = `<td><input type="text" data-f="name" value="${esc(k.name)}"></td>
        <td><input type="text" data-f="dir" value="${esc(k.dir)}"></td>
        <td><button data-act="save">保存</button> <button data-act="cancel">やめる</button></td>`;
      tr.querySelector('[data-act=save]').addEventListener('click', async () => {
        try {
          state = await hostReq('knowledge-update', { knowledgeId: k.id, name: tr.querySelector('[data-f=name]').value, dir: tr.querySelector('[data-f=dir]').value.trim() });
          editingKb = null;
          say('#kb-msg');
        } catch (e) { say('#kb-msg', e); }
        render();
      });
      tr.querySelector('[data-act=cancel]').addEventListener('click', () => { editingKb = null; say('#kb-msg'); render(); });
    } else {
      tr.innerHTML = `<td>${esc(k.name)}${used ? ` <span class="muted">(${used} サイト)</span>` : ''}</td><td class="path">${esc(k.dir)}</td>
        <td><button data-act="edit">編集</button> <button data-act="del">削除</button></td>`;
      tr.querySelector('[data-act=edit]').addEventListener('click', () => { editingKb = k.id; render(); });
      // 消すと、結び付けていたサイトからも外れる (host が外す)
      tr.querySelector('[data-act=del]').addEventListener('click', async () => {
        try { state = await hostReq('knowledge-remove', { knowledgeId: k.id }); say('#kb-msg'); } catch (e) { say('#kb-msg', e); }
        render();
      });
    }
    kbRows.appendChild(tr);
  }
  if (gen !== renderGen) return;
  $('#rows').replaceChildren(rows);
  $('#kb-rows').replaceChildren(kbRows);
}

$('#add').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!state) return;
  const pattern = $('#pattern').value.trim();
  const root = $('#root').value.trim() || FALLBACK_ROOT;
  // アクセス権の要求はボタンを押した操作の中でしか出せないので、保存より先に求める
  await chrome.permissions.request({ origins: [pattern] }).catch(() => {});
  await saveSites([...state.sites, { pattern, root }]);
  if (!$('#sites-msg').textContent) { $('#pattern').value = ''; $('#root').value = ''; }
});

$('#kb-add').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  try {
    state = await hostReq('knowledge-add', { name: $('#kb-name').value.trim(), dir: $('#kb-dir').value.trim() });
    $('#kb-name').value = '';
    $('#kb-dir').value = '';
    say('#kb-msg');
  } catch (e) { say('#kb-msg', e); }
  render();
});

$('#model').addEventListener('change', async (e) => {
  try { state = await hostReq('settings-save', { model: e.target.value }); say('#sites-msg'); } catch (err) { say('#sites-msg', err); }
  render();
});

// 「起動のしかた」。リポジトリの場所は手元ごとに違うので絶対パスは出さず、コマンドはリポジトリで実行する前提で書く
const NMH = '~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.atsushiootani.ubiqdoc.json';
function renderHowto() {
  $('#cmd-install').textContent = 'bash host/install.sh && node host/check.js';
  const rows = [
    ['登録ファイル', NMH],
    ['起動するもの', '<リポジトリ>/host/run.sh (install.sh が作る)'],
    ['データ', '<リポジトリ>/data/'],
  ];
  $('#where').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-copy]');
  if (!b) return;
  await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent);
  const t = b.textContent;
  b.textContent = 'コピーしました';
  setTimeout(() => { b.textContent = t; }, 1200);
});

(async () => {
  renderHowto();
  load();
  port.onMessage.addListener((m) => {
    if (m.id !== 'hello') return;
    if (m.type === 'result') {
      $('#host').innerHTML = m.data.ok ? '<span class="ok">つながっています</span>' : `<span class="ng">${esc(m.data.reason)}</span>`;
    }
    else if (m.type === 'error') $('#host').innerHTML = `<span class="ng">${esc(m.message)}</span>`;
  });
  port.postMessage({ id: 'hello', type: 'hello' });
})();
