#!/usr/bin/env node
// 登録した native host が、Chrome から呼ばれたときと同じ条件で起動して答えるかを確かめる。
//   node host/check.js
// Chrome と同じく、ログインシェルの PATH を持たない環境から登録ファイルの path を起動し、hello を 1 回送る
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { encode, Decoder } = require('./framing.js');

const NAME = 'com.atsushiootani.ubiqdoc';
const NMH_DIR = process.env.UBIQDOC_NMH_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts');
const REG = path.join(NMH_DIR, `${NAME}.json`);
const TIMEOUT_MS = 10 * 1000;

function fail(msg) {
  console.error(`NG: ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(REG)) fail(`登録ファイルがありません: ${REG}\n    リポジトリで bash host/install.sh を実行してください`);
const reg = JSON.parse(fs.readFileSync(REG, 'utf8'));
console.log(`登録ファイル: ${REG}`);
console.log(`起動するもの: ${reg.path}`);
console.log(`許可した拡張: ${(reg.allowed_origins || []).join(' ')}`);
if (!fs.existsSync(reg.path)) fail(`起動するファイルがありません。bash host/install.sh を実行し直してください`);

const child = spawn(reg.path, [], { env: { HOME: os.homedir(), PATH: '/usr/bin:/bin' } });
let stderr = '';
child.stderr.on('data', (c) => { stderr += c; });
const timer = setTimeout(() => { child.kill(); fail(`${TIMEOUT_MS / 1000} 秒待っても答えませんでした\n${stderr}`); }, TIMEOUT_MS);
child.on('exit', (code) => fail(`host が終了しました (code ${code})\n${stderr}`));
const dec = new Decoder((m) => {
  clearTimeout(timer);
  child.removeAllListeners('exit');
  child.kill();
  const d = m.data || {};
  if (m.type !== 'result') fail(m.message || JSON.stringify(m));
  if (!d.ok) fail(d.reason);
  console.log('OK: host は起動して答えました');
});
child.stdout.on('data', (c) => dec.push(c));
child.stdin.write(encode({ id: 'check', type: 'hello' }));
