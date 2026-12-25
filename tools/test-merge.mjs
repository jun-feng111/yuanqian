import assert from "node:assert/strict";
import "../public/js/merge.js";
import worker from "../worker/index.js";

const M = globalThis.WewebMerge;
let passed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    passed++;
    console.log("PASS  " + name);
  });
}

/* ---------- 内存版 D1 模拟器（只实现 worker 用到的 SQL） ---------- */
function createMockD1() {
  const state = new Map(); // id -> row
  const photos = new Map(); // `${pid}:${idx}` -> {photo_id, idx, data}

  class Stmt {
    constructor(sql) { this.sql = sql; this.args = []; }
    bind(...args) { this.args = args; return this; }
    async first() {
      if (this.sql.includes("SELECT version, data, updated_at FROM couple_state")) {
        return state.get("main") || null;
      }
      return null;
    }
    async all() {
      if (this.sql.includes("FROM photo_chunks")) {
        const pid = this.args[0];
        const rows = [...photos.values()]
          .filter(r => r.photo_id === pid)
          .sort((a, b) => a.idx - b.idx)
          .map(r => ({ data: r.data }));
        return { results: rows, meta: { changes: 0 } };
      }
      return { results: [], meta: { changes: 0 } };
    }
    async run() {
      return execRun(this);
    }
  }

  function execRun(stmt) {
    const q = stmt.sql;
    const a = stmt.args;
    if (q.startsWith("INSERT INTO couple_state")) {
      if (state.has("main")) return { success: true, meta: { changes: 0 } };
      state.set("main", { id: "main", version: 1, data: a[0], updated_at: a[1] });
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith("UPDATE couple_state")) {
      const row = state.get("main");
      if (!row || row.version !== a[3]) return { success: true, meta: { changes: 0 } };
      row.data = a[0]; row.version = a[1]; row.updated_at = a[2];
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith("DELETE FROM photo_chunks")) {
      let changes = 0;
      for (const [k, v] of photos.entries()) {
        if (v.photo_id === a[0]) { photos.delete(k); changes++; }
      }
      return { success: true, meta: { changes: changes } };
    }
    if (q.startsWith("INSERT INTO photo_chunks")) {
      photos.set(a[0] + ":" + a[1], { photo_id: a[0], idx: a[1], data: a[2] });
      return { success: true, meta: { changes: 1 } };
    }
    throw new Error("Mock SQL not implemented: " + q);
  }

  return {
    prepare(sql) { return new Stmt(sql); },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await execRun(s));
      return out;
    }
  };
}

const db = createMockD1();
const env = { DB: db, ROOM_KEY: "test-secret-pass-123", ASSETS: { fetch: async () => new Response("STATIC_OK") } };
const BASE = "http://localhost:8787";

async function api(method, path, body, token, origin) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = "Bearer " + token;
  if (origin) headers["Origin"] = origin;
  const res = await worker.fetch(new Request(BASE + path, {
    method: method,
    headers: headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  }), env);
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch (e) {}
  return { status: res.status, json: j, text: text, headers: res.headers };
}

await test("合并：两台手机各自新增日记，两条都保留且只合并一次", () => {
  const base = { entries: [{ id: "e001", text: "共同起点", ts: 100, updatedAt: 100 }], wishes: [] };
  const a = { ...base, entries: [...base.entries, { id: "ea01", text: "阿哲写的", ts: 200, updatedAt: 200 }] };
  const b = { ...base, entries: [...base.entries, { id: "eb01", text: "小鹿写的", ts: 300, updatedAt: 300 }] };
  const m1 = M.mergeShared(a, b);
  assert.equal(m1.entries.length, 3);
  assert.ok(m1.entries.some(e => e.id === "ea01") && m1.entries.some(e => e.id === "eb01"));
  const m2 = M.mergeShared(m1, a);
  assert.equal(m2.entries.length, 3, "幂等，重复合并不翻倍");
});

await test("合并：已删除的条目不会被另一台旧设备复活", () => {
  const a = { entries: [{ id: "del01", text: "旧内容", ts: 100, updatedAt: 100 }], deleted: { entries: { del01: 500 }, wishes: {} } };
  const b = { entries: [{ id: "del01", text: "旧内容", ts: 100, updatedAt: 100 }] };
  assert.equal(M.mergeShared(a, b).entries.length, 0);
});

await test("合并：同一条目按 updatedAt 新者胜；资料按 _meta 新者胜", () => {
  const a = { profile: { aName: "旧名" }, _meta: { profile: 10 }, entries: [{ id: "same1", text: "旧文本", ts: 100, updatedAt: 100 }] };
  const b = { profile: { aName: "新名" }, _meta: { profile: 20 }, entries: [{ id: "same1", text: "新文本", ts: 100, updatedAt: 200 }] };
  const m = M.mergeShared(a, b);
  assert.equal(m.entries[0].text, "新文本");
  assert.equal(m.profile.aName, "新名");
});

await test("安全：toShared 丢弃 base64 照片与冷静室笔记", () => {
  const s = M.toShared({
    calm: [{ text: "私密冷静笔记" }],
    entries: [{ id: "pic001", text: "带图", photo: "data:image/jpeg;base64,AAAA", photoId: "photo_abc123", ts: 1 }]
  });
  assert.equal(s.calm, undefined);
  assert.equal(s.entries[0].photo, undefined);
  assert.equal(s.entries[0].photoId, "photo_abc123");
});

let token = "";

await test("接口：未授权访问 /api/state 返回 401", async () => {
  const r = await api("GET", "/api/state");
  assert.equal(r.status, 401);
});

await test("接口：错误口令返回 401，正确口令拿到 token", async () => {
  const bad = await api("POST", "/api/login", { password: "wrong" });
  assert.equal(bad.status, 401);
  const good = await api("POST", "/api/login", { password: "test-secret-pass-123" });
  assert.equal(good.status, 200);
  assert.ok(good.json.token);
  token = good.json.token;
});

await test("接口：跨域恶意来源被拒绝", async () => {
  const r = await api("GET", "/api/state", undefined, token, "https://evil.example.com");
  assert.equal(r.status, 403);
});

await test("接口：并发 PUT 状态会合并而不是互相覆盖，version 递增", async () => {
  const r1 = await api("PUT", "/api/state", {
    data: { profile: { aName: "阿哲" }, _meta: { profile: 10 }, entries: [{ id: "phoneA1", text: "A手机", ts: 1000, updatedAt: 1000 }] }
  }, token);
  assert.equal(r1.status, 200);
  assert.equal(r1.json.version, 1);

  const [c1, c2] = await Promise.all([
    api("PUT", "/api/state", { data: { entries: [{ id: "phoneA2", text: "A第二条", ts: 2000, updatedAt: 2000 }] } }, token),
    api("PUT", "/api/state", { data: { entries: [{ id: "phoneB1", text: "B手机", ts: 3000, updatedAt: 3000 }] } }, token)
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);

  const got = await api("GET", "/api/state", undefined, token);
  const ids = got.json.data.entries.map(e => e.id);
  assert.ok(ids.includes("phoneA1") && ids.includes("phoneA2") && ids.includes("phoneB1"));
  assert.ok(got.json.version >= 3);
});

await test("接口：超过单块大小的照片分块存取后字节完全一致", async () => {
  const raw = "A".repeat(150000) + "B".repeat(150000) + "C".repeat(20000);
  const dataUrl = "data:image/jpeg;base64," + raw;
  assert.ok(dataUrl.length > 300000);
  const put = await api("POST", "/api/photo", { id: "photo_test_chunk_1", data: dataUrl }, token);
  assert.equal(put.status, 200);
  const get = await api("GET", "/api/photo/photo_test_chunk_1", undefined, token);
  assert.equal(get.status, 200);
  assert.equal(get.json.data, dataUrl);
});

await test("静态资源：非 /api 路径回落到 ASSETS", async () => {
  const r = await api("GET", "/index.html");
  assert.equal(r.text, "STATIC_OK");
});

await test("飞行棋：toShared 保留 seq 与 pending 卡片字段、剔除多余字段", () => {
  const s = M.toShared({
    chess: {
      a: 2, b: 5, turn: "a", over: false, log: ["开局"], seq: 12, hacker: "drop-me",
      pending: {
        id: "m123abc", creator: "devA", who: "a", dice: 4,
        startA: 2, startB: 5, landA: 6, landB: 5, finalA: 6, finalB: 5,
        hasCard: true, cardEyebrow: "大冒险 · 第 6 格", cardTitle: "夸对方三句", cardKind: "task",
        win: false, winner: null, nextTurn: "b", nextExtra: false,
        logs: ["A 掷出 4"], createdAt: 1700000000000, evil: "drop-too"
      }
    }
  });
  assert.equal(s.chess.seq, 12);
  assert.equal(s.chess.hacker, undefined);
  assert.equal(s.chess.pending.id, "m123abc");
  assert.equal(s.chess.pending.dice, 4);
  assert.equal(s.chess.pending.cardTitle, "夸对方三句");
  assert.equal(s.chess.pending.evil, undefined);
});

await test("飞行棋：mergeShared 优先按 seq 大者胜，即使旧 seq 的时间戳更大也不回滚", () => {
  // A 是旧 pending（seq 10 但时间戳很新 99999），B 是已结算（seq 11 但本地时间戳较小 50000）
  const a = { chess: { a: 0, b: 0, turn: "a", seq: 10, pending: { id: "move001" } }, _meta: { chess: 99999 } };
  const b = { chess: { a: 4, b: 0, turn: "b", seq: 11, pending: null }, _meta: { chess: 50000 } };
  const m1 = M.mergeShared(a, b);
  assert.equal(m1.chess.seq, 11);
  assert.equal(m1.chess.a, 4);
  assert.equal(m1.chess.pending, null);
  const m2 = M.mergeShared(b, a); // 换个顺序也必须收敛到同一结果
  assert.equal(m2.chess.seq, 11);
  assert.equal(m2.chess.a, 4);
});

await test("飞行棋：两台手机同时点「做完了」，服务端结算结果一致且不丢步骤", async () => {
  const seqBase = 500;
  await api("PUT", "/api/state", {
    data: {
      chess: {
        a: 0, b: 0, turn: "a", over: false, log: [], seq: seqBase,
        pending: {
          id: "raceMove01", creator: "devA", who: "a", dice: 6,
          startA: 0, startB: 0, landA: 6, landB: 0, finalA: 6, finalB: 0,
          hasCard: true, cardEyebrow: "真心话", cardTitle: "说出初印象", cardKind: "task",
          win: false, winner: null, nextTurn: "b", nextExtra: false,
          logs: ["A 掷出 6"], createdAt: Date.now()
        }
      },
      _meta: { chess: 1000 }
    }
  }, token);

  const settledShared = M.toShared({
    chess: { a: 6, b: 0, turn: "b", over: false, log: ["A 掷出 6"], seq: seqBase + 1, pending: null }
  });
  // A 推结算，B 这时推自己手里的旧 pending（seq 更小）
  const [rA, rB] = await Promise.all([
    api("PUT", "/api/state", { data: settledShared }, token),
    api("PUT", "/api/state", {
      data: M.toShared({ chess: { a: 0, b: 0, turn: "a", seq: seqBase, pending: { id: "raceMove01" } } })
    }, token)
  ]);
  assert.equal(rA.status, 200);
  assert.equal(rB.status, 200);
  const got = await api("GET", "/api/state", undefined, token);
  assert.equal(got.json.data.chess.pending, null, "旧 pending 不会覆盖已结算结果");
  assert.equal(got.json.data.chess.a, 6);
  assert.equal(got.json.data.chess.turn, "b");
});

await test("宠物：toShared 保留皮肤与隔空动作白名单，过滤非法值", () => {
  const out = M.toShared({
    pet: {
      fedDate: "2026-12-25", feedCount: 5, skin: "lilac", petSeq: 12,
      gesture: { id: "gestTest01", kind: "kiss", from: "b", at: 123456, petSeq: 12, hack: "x" },
      evil: 999
    }
  });
  assert.equal(out.pet.skin, "lilac");
  assert.equal(out.pet.petSeq, 12);
  assert.deepEqual(out.pet.gesture, { id: "gestTest01", kind: "kiss", from: "b", at: 123456, petSeq: 12 });
  assert.equal(out.pet.evil, undefined);

  const bad = M.toShared({ pet: { skin: "neon-green<script>", gesture: { id: "no", kind: "nuke" } } });
  assert.equal(bad.pet.skin, "cream");
  assert.equal(bad.pet.gesture, null);
});

await test("宠物：mergeShared 按 petSeq 合并（不受时钟偏差回滚），并发动作保留较新那条", () => {
  const a = {
    pet: { skin: "cream", petSeq: 20, fedDate: "2026-12-25", gesture: { id: "gestAAAA01", kind: "hug", from: "a", at: 5000, petSeq: 20 } },
    _meta: { pet: 99999999 }
  };
  const b = {
    pet: { skin: "mint", petSeq: 21, fedDate: "2026-12-24", gesture: { id: "gestBBBB02", kind: "pat", from: "b", at: 4000, petSeq: 21 } },
    _meta: { pet: 1 }
  };
  const m = M.mergeShared(a, b);
  assert.equal(m.pet.skin, "mint", "petSeq 大者胜");
  assert.equal(m.pet.gesture.id, "gestBBBB02", "同时两条不同动作选 petSeq 大的那条");
});

await test("接口：服务端 /api/state 保存并下发 pet.skin 与隔空 gesture", async () => {
  await api("PUT", "/api/state", {
    data: {
      pet: { fedDate: "2026-12-25", feedCount: 7, skin: "peach", petSeq: 77, gesture: { id: "srvGest001", kind: "pat", from: "b", at: Date.now(), petSeq: 77 } }
    }
  }, token);
  const got = await api("GET", "/api/state", undefined, token);
  assert.equal(got.json.data.pet.skin, "peach");
  assert.equal(got.json.data.pet.gesture.kind, "pat");
  assert.equal(got.json.data.pet.gesture.from, "b");
});

/* ---------- 新一轮：情感连接 / 默契题 / 猜拳 / 语音 / 胶囊 / 口味档案 ---------- */

await test("新数据：toShared 白名单清洗新列表与 tasks.level、剔除额外字段", () => {
  const s = M.toShared({
    tasks: { truth: "x", level: "hot", bad: 1 },
    misses: [{ id: "m0001", from: "b", ts: 10, hack: "x" }],
    signals: [{ id: "s0001", kind: "comfort", from: "a", reply: "love", ts: 10 }],
    capsules: [{ id: "c0001", title: "一年后的信", text: "亲爱的", openDate: "2027-12-25", from: "a", ts: 10 }],
    careDates: [{ id: "d0001", title: "生理期", date: "2026-12-30", repeat: "monthly", cat: "care", tip: "红糖水", ts: 1 }],
    tastes: [
      { id: "taste-a", like: "潮汕牛肉火锅", avoid: "香菜", drink: "无糖美式" },
      { id: "taste-hack", like: "注入" }
    ]
  });
  assert.equal(s.tasks.level, "hot");
  assert.equal(s.tasks.bad, undefined);
  assert.equal(s.misses[0].from, "b");
  assert.equal(s.misses[0].hack, undefined);
  assert.equal(s.signals[0].reply, "love");
  assert.equal(s.capsules[0].openDate, "2027-12-25");
  assert.equal(s.careDates[0].repeat, "monthly");
  assert.equal(s.tastes.length, 1, "非法 id 的 tastes 行被丢弃");
  assert.equal(s.tastes[0].avoid, "香菜");
  assert.deepEqual(M.toShared({ tasks: { level: "porn<script>" } }).tasks.level, "sweet");
});

await test("信号：两台手机同时发信号不丢，回应写回同一条后旧数据盖不掉回应", () => {
  const base = { signals: [] };
  const a = { signals: [{ id: "sigA001", kind: "hug", from: "a", ts: 100, updatedAt: 100 }] };
  const b = { signals: [{ id: "sigB002", kind: "tired", from: "b", ts: 110, updatedAt: 110 }] };
  const both = M.mergeShared(a, b).signals;
  assert.equal(both.length, 2);

  const bReplied = { signals: [{ id: "sigA001", kind: "hug", from: "a", ts: 100, updatedAt: 200, reply: "hug", replyAt: 200 }] };
  const merged = M.mergeShared(a, bReplied); // a 是旧的未回应版本
  assert.equal(merged.signals.find(x => x.id === "sigA001").reply, "hug");
  assert.ok(base.signals.length === 0);
});

await test("口味档案：A 改自己行、B 改自己行并发保存互不覆盖", () => {
  const a = { tastes: [{ id: "taste-a", like: "螺蛳粉", avoid: "葱", updatedAt: 500, ts: 1 }, { id: "taste-b", like: "旧的", avoid: "", updatedAt: 100, ts: 1 }] };
  const b = { tastes: [{ id: "taste-a", like: "", avoid: "", updatedAt: 100, ts: 1 }, { id: "taste-b", like: "蛋糕", avoid: "香菜", updatedAt: 600, ts: 1 }] };
  const m = M.mergeShared(a, b);
  assert.equal(m.tastes.find(x => x.id === "taste-a").like, "螺蛳粉");
  assert.equal(m.tastes.find(x => x.id === "taste-b").avoid, "香菜");
});

await test("默契题：双方同时作答各自答案都保留；同时结算战绩幂等不翻倍且满足交换律", () => {
  const baseStats = { match: 4, total: 10 };
  const A = { tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 3, aPick: 0, bPick: -1, aGuess: 1, bGuess: -1, seq: 5, stats: baseStats } };
  const B = { tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 3, aPick: -1, bPick: 1, aGuess: -1, bGuess: 0, seq: 5, stats: baseStats } };
  const m1 = M.mergeShared(A, B).tacit;
  const m2 = M.mergeShared(B, A).tacit;
  assert.deepEqual(m1, m2, "mergeTacit 满足交换律");
  assert.equal(m1.aPick, 0);
  assert.equal(m1.bPick, 1);
  assert.equal(m1.aGuess, 1);
  assert.equal(m1.bGuess, 0);

  // 两台看到双方答齐后同时把战绩 +1，合并后只加一次
  const settledA = { tacit: { ...m1, seq: 6, lastCountedDate: "2026-12-25", stats: { match: 5, total: 11 } } };
  const settledB = { tacit: { ...m1, seq: 6, lastCountedDate: "2026-12-25", stats: { match: 5, total: 11 } } };
  const st = M.mergeShared(settledA, settledB).tacit;
  assert.deepEqual(st.stats, { match: 5, total: 11 });
  assert.equal(st.lastCountedDate, "2026-12-25");

  // 换一道新题（不同 rk 且 seq 更大）清空双方作答
  const nextQ = { tacit: { date: "2026-12-25", rk: "2026-12-25#next", qid: 8, aPick: -1, bPick: -1, seq: 7, stats: { match: 5, total: 11 } } };
  const nextM = M.mergeShared(settledA, nextQ).tacit;
  assert.equal(nextM.qid, 8);
  assert.equal(nextM.aPick, -1);
});

await test("选择索引安全：null/空串/布尔值不会被 Number() 当成 0（误选 A 项）", () => {
  const shared = M.toShared({
    tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 3, aPick: null, bPick: "", aGuess: false, bGuess: "0", seq: 2, stats: { match: 1, total: 2 } },
    rps: { round: 1, aPick: null, bPick: "", seq: 2 }
  });
  assert.equal(shared.tacit.aPick, -1);
  assert.equal(shared.tacit.bPick, -1);
  assert.equal(shared.tacit.aGuess, -1);
  assert.equal(shared.rps.aPick, -1);
  assert.equal(shared.rps.bPick, -1);

  // 老数据里如果已经混入 0 也不该覆盖；但正常一方为 -1、另一方选 1 时合并必须为 1 而不是 0
  const a = { tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 3, aPick: -1, bPick: -1, seq: 3 }, rps: { round: 1, aPick: -1, bPick: -1, seq: 3 } };
  const b = { tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 3, aPick: null, bPick: null, seq: 3 }, rps: { round: 1, aPick: null, bPick: 1, seq: 3 } };
  const m = M.mergeShared(a, b);
  assert.equal(m.tacit.aPick, -1);
  assert.equal(m.tacit.bPick, -1);
  assert.equal(m.rps.aPick, -1);
  assert.equal(m.rps.bPick, 1);
});

await test("猜拳：同时出拳双方保留、同时判胜幂等、跨轮合并取轮次大者且交换律成立", () => {
  const A = { rps: { round: 3, aPick: 0, bPick: -1, settledRound: 2, seq: 10, score: { a: 1, b: 1, d: 0 } } };
  const B = { rps: { round: 3, aPick: -1, bPick: 2, settledRound: 2, seq: 10, score: { a: 1, b: 1, d: 0 } } };
  const m = M.mergeShared(A, B).rps;
  assert.equal(m.aPick, 0);
  assert.equal(m.bPick, 2);
  // A 石头(0) 对 B 布(2)：B 赢，双方同时写 score.b + 1
  const sA = { rps: { ...m, settledRound: 3, seq: 11, score: { a: 1, b: 2, d: 0 } } };
  const sB = { rps: { ...m, settledRound: 3, seq: 11, score: { a: 1, b: 2, d: 0 } } };
  assert.equal(M.mergeShared(sA, sB).rps.score.b, 2, "同一局并发结算比分只加 1");

  // A 已开第 4 轮并出拳，B 还在第 3 轮出拳 -> 保留第 4 轮新局
  const r4 = { rps: { round: 4, aPick: 1, bPick: -1, settledRound: 3, seq: 12, score: { a: 1, b: 2, d: 0 } } };
  assert.deepEqual(M.mergeShared(r4, B).rps, M.mergeShared(B, r4).rps);
  assert.equal(M.mergeShared(r4, B).rps.round, 4);
  assert.equal(M.mergeShared(r4, B).rps.aPick, 1);
  assert.equal(M.mergeShared(r4, B).rps.bPick, -1);
});

await test("在线心跳：presence 按 a、b 各自取最新时间戳合并", () => {
  const m = M.mergeShared({ presence: { a: 1000, b: 500 } }, { presence: { a: 800, b: 1200 } }).presence;
  assert.deepEqual(m, { a: 1000, b: 1200 });
});

await test("飞行棋道具：items 清洗保留 0 库存，旧 seq 不能回滚已消耗的道具", () => {
  const s = M.toShared({ chess: { a: 3, b: 2, turn: "b", seq: 20, items: { a: { six: 0, swap: 0, shield: 0 }, b: { six: 2, swap: 1, shield: 1 } } } });
  assert.deepEqual(s.chess.items.a, { six: 0, swap: 0, shield: 0 }, "用完为 0 不能被默认值替换");
  const oldChess = { chess: { a: 0, b: 0, turn: "a", seq: 19, items: { a: { six: 2, swap: 1, shield: 1 }, b: { six: 2, swap: 1, shield: 1 } } } };
  const m = M.mergeShared(oldChess, s);
  assert.equal(m.chess.seq, 20);
  assert.equal(m.chess.items.a.six, 0);
});

await test("接口：新共享字段经 Worker /api/state 读写与并发合并后完整下发", async () => {
  const put = await api("PUT", "/api/state", {
    data: {
      signals: [{ id: "srvSig001", kind: "hug", from: "b", ts: 12345, updatedAt: 12345 }],
      misses: [{ id: "srvMiss01", from: "b", ts: 12346, updatedAt: 12346 }],
      tacit: { date: "2026-12-25", rk: "2026-12-25", qid: 1, aPick: 1, seq: 3, stats: { match: 1, total: 1 } },
      tasks: { level: "flirty" }
    }
  }, token);
  assert.equal(put.status, 200);
  const get = await api("GET", "/api/state", undefined, token);
  assert.equal(get.json.data.signals.some(s => s.id === "srvSig001"), true);
  assert.equal(get.json.data.misses.some(s => s.id === "srvMiss01"), true);
  assert.equal(get.json.data.tacit.aPick, 1);
  assert.equal(get.json.data.tasks.level, "flirty");
});

await test("语音：webm/opus 与 wav 音频 dataURL 可分块上传下载，非媒体类型被拒", async () => {
  const webm = "data:audio/webm;codecs=opus;base64," + "G".repeat(90000);
  const r1 = await api("POST", "/api/photo", { id: "audio_test_webm_01", data: webm }, token);
  assert.equal(r1.status, 200);
  const g1 = await api("GET", "/api/photo/audio_test_webm_01", undefined, token);
  assert.equal(g1.json.data, webm);

  const wav = "data:audio/wav;base64," + "UklGRg==";
  const r2 = await api("POST", "/api/photo", { id: "audio_test_wav_01", data: wav }, token);
  assert.equal(r2.status, 200);

  const bad = await api("POST", "/api/photo", { id: "audio_test_bad_01", data: "data:text/html;base64,PHNjcmlwdD5hd2FpdCg8L3NjcmlwdD4=" }, token);
  assert.equal(bad.status, 400, "脚本内容伪装 dataURL 必须拒绝");

  // 20 秒 16kHz WAV 的 base64 长度约 853,333 字符，必须能分块上传下载
  const wav20s = "data:audio/wav;base64," + Buffer.from(new Uint8Array(640000)).toString("base64");
  assert.ok(wav20s.length > 850000, "测试样本足够接近 20 秒语音体积");
  const rBig = await api("POST", "/api/photo", { id: "audio_test_20s_01", data: wav20s }, token);
  assert.equal(rBig.status, 200, "20 秒语音上传应成功");
  const gBig = await api("GET", "/api/photo/audio_test_20s_01", undefined, token);
  assert.equal(gBig.json.data, wav20s, "20 秒语音完整取回");

  // 超过 1.2MB 上限仍拒绝
  const tooBig = "data:audio/wav;base64," + "A".repeat(1_210_000);
  const rOver = await api("POST", "/api/photo", { id: "audio_test_over_01", data: tooBig }, token);
  assert.equal(rOver.status, 400, "超过 1.2MB 应被服务端拒绝");
});

console.log("\n全部通过：" + passed + " 项测试");


await test("选择清洗：bPick/aPick 为 null、空串、布尔值时绝不误当成选了 A(0)，且双方未选不会自动揭晓", () => {
  for (const bad of [null, "", false, undefined]) {
    const s = M.toShared({ tacit: { aPick: 1, bPick: bad, rk: "x1", seq: 1 }, rps: { aPick: 0, bPick: bad } });
    assert.equal(s.tacit.bPick, -1);
    assert.equal(s.rps.bPick, -1);
    const merged = M.mergeShared({ tacit: { aPick: 1, bPick: bad, rk: "x1", seq: 2 } }, s);
    assert.equal(merged.tacit.bPick, -1, "一方选 B、另一方为 null 时 bPick 必须仍是未作答 -1");
  }
});
