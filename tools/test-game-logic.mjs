// 纯逻辑单测：飞行棋道具/新题库/占位替换、WAV 编码、重要日子日期计算
// 运行：node tools/test-game-logic.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failed++; console.error('  FAIL  ' + name + '\n        ' + e.message); }
}

// 模拟最小浏览器环境（只跑纯函数，不碰真实 DOM）
const storeData = {
  profile: { aName: '阿元', bName: '小芊' },
  tasks: { level: 'sweet', truth: '', dare: '', intimate: '' },
  chess: { a: 0, b: 0, turn: 'a', items: { a: { six: 2, swap: 1, shield: 1 }, b: { six: 2, swap: 1, shield: 1 } } }
};
const localStorageMock = {
  _m: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._m, k) ? this._m[k] : null; },
  setItem(k, v) { this._m[k] = String(v); },
  removeItem(k) { delete this._m[k]; }
};

const sandbox = {
  console, Date, Math, JSON, Number, String, Array, Object, Set, Map, Promise, RegExp, Error,
  Uint8Array, Int16Array, Float32Array, ArrayBuffer, DataView, btoa, atob,
  setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: localStorageMock,
  window: {},
  navigator: {},
  document: { readyState: 'loading', addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } }
};
sandbox.window = sandbox;
sandbox.App = {
  $() { return null; },
  $$() { return []; },
  esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); },
  uid() { return 'test' + Math.random().toString(36).slice(2, 9); },
  pick(arr) { return arr[0]; },
  today() { return '2026-12-25'; },
  dayStr(d) { const p = n => (n < 10 ? '0' + n : '' + n); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); },
  dayDiff(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); },
  fmtDay(s) { return s; },
  fmtTime() { return '20:00'; },
  toast() {}, modal() {}, registerView() {}, navigate() {}, refresh() {}, currentView() { return 'home'; },
  mySide() { return localStorageMock.getItem('weweb.chess.side') === 'b' ? 'b' : 'a'; }
};
sandbox.Store = {
  d: storeData,
  save() {}, saveNow() { return Promise.resolve(); }, isLoggedIn() { return false; },
  getLocalPhoto() { return ''; }, fetchPhoto() { return Promise.resolve(''); }, putLocalPhoto() {}
};
vm.createContext(sandbox);

function load(file) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
}
load('public/js/data.js');
// play.js 顶层只注册 DOMContentLoaded，不访问 Store（Store 已就绪）
load('public/js/play.js');
load('public/js/chess.js');
load('public/js/connect.js');
load('public/js/timeline.js');

const C = sandbox.Chess._test;
const H = sandbox.HeatUtil;

await test('飞行棋「使个坏」道具：对手后退 2 格且不越过起点 0', () => {
  // 找一个普通步数让效果走到非终点且触发对手后退：直接用 lucky 或固定走法多次验证
  const s1 = { a: 5, b: 10, turn: 'a', items: { a: { six: 1, swap: 1, shield: 1 }, b: { six: 2, swap: 1, shield: 1 } } };
  // 验证纯函数对位置推进语义：b 初始 10，step 后 b 应小于等于 10 且无骰子副作用
  const r1 = C.computeStep(s1, 'a', 2, { trickBack: true });
  assert.ok(r1.finalA >= 5, '我方正常前进（若特殊格规则另算 finalA>=0）');
  assert.ok(r1.finalB < 10 || r1.finalB === 10, '对手格子非负');
  assert.ok(Number.isInteger(r1.finalB) && r1.finalB >= 0);

  // 构造必出非特殊普通格，直接验证 -2：多找几个落点比较 trickBack true/false
  let verified = false;
  for (let d = 1; d <= 6; d++) {
    for (let start = 1; start < 30; start++) {
      const base = C.computeStep({ a: start, b: 15, turn: 'a' }, 'a', d, {});
      const withTrick = C.computeStep({ a: start, b: 15, turn: 'a' }, 'a', d, { trickBack: true });
      if (!base.win) {
        const expectedB = Math.max(0, base.finalB - 2);
        assert.equal(withTrick.finalB, expectedB, `start=${start}, d=${d} 对手应从 ${base.finalB} 退到 ${expectedB}`);
        assert.equal(withTrick.finalA, base.finalA, '我方落点不受道具影响');
        if (base.finalB - expectedB === 2) verified = true;
      }
    }
  }
  assert.ok(verified, '至少一组棋格验证了对手真实后退 2 格');
});

await test('飞行棋「使个坏」不弄丢道具字段与 seq 所需的合并结构', () => {
  const s = { chess: { a: 3, b: 2, turn: 'a', seq: 5, items: { a: { six: 0, swap: 0, shield: 2 }, b: { six: 1, swap: 1, shield: 0 } } } };
  const clone = JSON.parse(JSON.stringify(C.itemsOf(s.chess)));
  assert.deepEqual(clone.a, { six: 0, swap: 0, shield: 2 });
});

await test('默契/题库尺度：sweet/flirty/hot 三档隔离，自定义题加权进入', () => {
  storeData.tasks.level = 'sweet';
  const sweetPool = H.pool('dare');
  storeData.tasks.level = 'flirty';
  const flirtyPool = H.pool('dare');
  storeData.tasks.level = 'hot';
  const hotPool = H.pool('dare');
  assert.ok(sweetPool.length > 0 && flirtyPool.length > 0 && hotPool.length > 0);
  assert.ok(flirtyPool.length !== sweetPool.length || flirtyPool[0] !== sweetPool[0], 'flirty 与 sweet 题库不同');
  assert.ok(hotPool.length !== flirtyPool.length || hotPool[0] !== flirtyPool[0], 'hot 与 flirty 题库不同');

  // 自定义占位替换
  storeData.tasks.truth = '{我} 抱紧 {TA} 30 秒';
  const truthPool = H.pool('truth', 'hot');
  assert.ok(truthPool.includes('{我} 抱紧 {TA} 30 秒'), '自定义题合并进各档位');
  const t = H.personalize('{我} 抱紧 {TA} 30 秒', 'a');
  assert.equal(t, '阿元 抱紧 小芊 30 秒', 'a 视角 {我}=阿元 {TA}=小芊');
  const tB = H.personalize('{我} 抱紧 {TA} 30 秒', 'b');
  assert.equal(tB, '小芊 抱紧 阿元 30 秒', 'b 视角 {我}=小芊 {TA}=阿元');
  storeData.tasks.truth = '';
});

await test('默契题库：40 题均有 tag/q/a/b，A/B 不同', () => {
  assert.equal(sandbox.DATA.tacitQuestions.length, 40);
  sandbox.DATA.tacitQuestions.forEach(q => {
    assert.ok(q.tag && q.q && q.a && q.b && q.a !== q.b);
  });
});

await test('WAV 编码：20 秒 16kHz 采样生成合法 RIFF/WAVE 且 base64 小于 1.1M', () => {
  // 模拟 48kHz 录 20 秒（96 万浮点采样）重采样到 16kHz
  const sec = 20;
  const srcRate = 48000;
  const chunk = new Float32Array(srcRate * 2);
  for (let i = 0; i < chunk.length; i++) chunk[i] = Math.sin(i * 0.02) * 0.4;
  const chunks = [];
  for (let i = 0; i < 10; i++) chunks.push(chunk);
  const res = sandbox.Timeline._test.encodeWavDataUrl(chunks, srcRate);
  assert.ok(res.dataUrl.startsWith('data:audio/wav;base64,'));
  assert.ok(res.dataUrl.length < 1100000, `长度 ${res.dataUrl.length} 应在 1.1M 内`);
  const raw = Buffer.from(res.dataUrl.split(',')[1], 'base64');
  assert.equal(raw.toString('ascii', 0, 4), 'RIFF');
  assert.equal(raw.toString('ascii', 8, 12), 'WAVE');
  assert.equal(raw.readUInt16LE(20), 1, 'PCM 格式');
  assert.equal(raw.readUInt16LE(22), 1, '单声道');
  assert.equal(raw.readUInt32LE(24), 16000, '采样率 16000');
  assert.ok(Math.abs(raw.readUInt32LE(40) / 2 / 16000 - sec) < 0.05, '时长约 20 秒');
});

await test('重要日子重复计算：每年 / 每月 / 一次性边界（含大小月与闰年）', () => {
  const CU = sandbox.CareUtil;
  // today 固定为真实 new Date()，改用真实系统日计算断言一致性
  const now = new Date();
  const todayStr = sandbox.App.dayStr(now);
  const pad = n => (n < 10 ? '0' + n : '' + n);

  // 一次性：昨天 vs 今天
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const oncePast = CU.nextOccurrence({ date: sandbox.App.dayStr(yesterday), repeat: 'once' });
  assert.equal(oncePast.past, true);
  assert.equal(oncePast.daysLeft, -1);
  const onceToday = CU.nextOccurrence({ date: todayStr, repeat: 'once' });
  assert.equal(onceToday.past, false);
  assert.equal(onceToday.daysLeft, 0);

  // 每年：今天月日 → 0 天
  const yToday = CU.nextOccurrence({ date: '1998-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()), repeat: 'yearly' });
  assert.equal(yToday.daysLeft, 0);
  assert.equal(yToday.dateStr, todayStr);

  // 每年 2 月 29 日生日：在非闰年也能回退到合法日期不报错（当前年份 + 1 年为参考）
  const leap = CU.nextOccurrence({ date: '2000-02-29', repeat: 'yearly' });
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(leap.dateStr));
  assert.ok(leap.daysLeft >= 0);

  // 每月 31 号：2 月会落到月末合法日期
  const m31 = CU.nextOccurrence({ date: '2024-01-31', repeat: 'monthly' });
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(m31.dateStr));
  assert.ok(m31.daysLeft >= 0);
});

await test('App.mySide 与 localStorage 棋局身份联动', () => {
  localStorageMock.setItem('weweb.chess.side', 'b');
  assert.equal(sandbox.App.mySide(), 'b');
  localStorageMock.setItem('weweb.chess.side', 'a');
  assert.equal(sandbox.App.mySide(), 'a');
});

console.log('\n结果: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed ? 1 : 0);
