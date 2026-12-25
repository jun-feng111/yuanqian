/* ============================================================
   共享数据合并逻辑：浏览器和 Worker 共用同一份代码（worker/merge.js 直接引用本文件）
   - LISTS（时光轴/愿望/想念/小心思信号/时光胶囊/重要日子/口味档案）：
     按 id 合并，updatedAt 新者胜，deleted[k] 墓碑防已删条目复活
   - SCALARS（资料/盲盒/宠物/飞行棋/任务库/默契题/猜拳/在线心跳）：
     默认按 _meta 时间戳；chess 按 seq；pet 按 petSeq；
     tacit / rps / presence 采用无冲突专用合并（同轮并集 + 计数器 max 幂等）
   - 冷静室 calm：永远不进 shared，只留在各自设备本地
   ============================================================ */
(function (global) {
  const SCALARS = ["profile", "box", "pet", "chess", "tasks", "tacit", "rps", "presence"];
  const LISTS = ["entries", "wishes", "misses", "signals", "capsules", "careDates", "tastes"];
  const PET_SKINS = ["cream", "peach", "mint", "cocoa", "lilac"];
  const GESTURE_KINDS = ["hug", "kiss", "pat", "heart", "spin", "tickle"];
  const TASK_LEVELS = ["sweet", "flirty", "hot"];
  const SIGNAL_KINDS = ["hug", "comfort", "talk", "tired"];
  const REPEAT_KINDS = ["once", "yearly", "monthly"];
  const CARE_CATS = ["love", "birthday", "care", "event"];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function str(v, max) { return String(v == null ? "" : v).slice(0, max || 120); }
  function num(v, def) { const n = Number(v); return Number.isFinite(n) ? n : (def === undefined ? 0 : def); }
  function intIn(v, min, max, def) {
    const n = Math.round(num(v, def === undefined ? min : def));
    return Math.max(min, Math.min(max, n));
  }
  function stamp(it) { return num(it && (it.updatedAt || it.ts), 0); }
  function metaOf(d, k) { return (d && d._meta && num(d._meta[k], 0)) || 0; }
  function oneOf(list, v, def) { return list.indexOf(v) !== -1 ? v : def; }

  function cleanId(v) {
    const s = String(v || "");
    return /^[A-Za-z0-9_-]{4,80}$/.test(s) ? s : "";
  }

  function cleanPending(p) {
    if (!isObj(p) || !cleanId(p.id)) return null;
    const pos = v => intIn(v, 0, 34, 0);
    return {
      id: cleanId(p.id),
      creator: str(p.creator, 60),
      who: p.who === "b" ? "b" : "a",
      dice: intIn(p.dice, 1, 6, 1),
      startA: pos(p.startA), startB: pos(p.startB),
      landA: pos(p.landA), landB: pos(p.landB),
      finalA: pos(p.finalA), finalB: pos(p.finalB),
      hasCard: !!p.hasCard,
      cardEyebrow: str(p.cardEyebrow, 80),
      cardTitle: str(p.cardTitle, 300),
      cardKind: str(p.cardKind, 20),
      win: !!p.win,
      winner: p.winner === "b" ? "b" : p.winner === "a" ? "a" : null,
      nextTurn: p.nextTurn === "b" ? "b" : "a",
      nextExtra: !!p.nextExtra,
      logs: (Array.isArray(p.logs) ? p.logs : []).slice(-12).map(s => str(s, 300)),
      createdAt: num(p.createdAt, 0)
    };
  }

  function cleanGesture(g) {
    if (!isObj(g)) return null;
    const id = cleanId(g.id);
    if (!id) return null;
    return {
      id: id,
      kind: GESTURE_KINDS.indexOf(g.kind) !== -1 ? g.kind : "heart",
      from: g.from === "b" ? "b" : "a",
      at: num(g.at, 0),
      petSeq: num(g.petSeq, 0)
    };
  }

  function cleanPropSet(v) {
    const o = isObj(v) ? v : {};
    return {
      six: o.six == null ? 2 : intIn(o.six, 0, 30, 2),
      swap: o.swap == null ? 1 : intIn(o.swap, 0, 30, 1),
      shield: o.shield == null ? 1 : intIn(o.shield, 0, 30, 1)
    };
  }
  function cleanChessItems(items) {
    if (!isObj(items)) return { a: cleanPropSet(null), b: cleanPropSet(null) };
    return { a: cleanPropSet(items.a), b: cleanPropSet(items.b) };
  }

  /* ---------- 各新增列表项清洗（确定性兜底 id，绝不含 base64） ---------- */
  function fallbackId(key, it, idx) {
    const ts = num(it && (it.ts || it.updatedAt), 0);
    return (key.slice(0, 2) + "_" + ts + "_" + idx).replace(/[^A-Za-z0-9_-]/g, "");
  }

  function cleanList(key, arr) {
    arr = Array.isArray(arr) ? arr : [];
    const maxLen = key === "misses" ? 400 : key === "signals" ? 120 : key === "tastes" ? 2 : 1000;
    if (key === "tastes") {
      const m = new Map();
      arr.forEach(it => {
        if (!isObj(it) || (it.id !== "taste-a" && it.id !== "taste-b")) return;
        m.set(it.id, {
          id: it.id,
          like: str(it.like, 140),
          avoid: str(it.avoid, 140),
          drink: str(it.drink, 80),
          ts: num(it.ts, 0),
          updatedAt: stamp(it)
        });
      });
      return ["taste-a", "taste-b"].map(id => m.get(id)).filter(Boolean);
    }

    const sorted = key === "misses"
      ? arr.slice().sort((a, b) => num(a && a.ts, 0) - num(b && b.ts, 0))
      : arr.slice();
    const sliced = sorted.slice(-maxLen);

    return sliced.map((it, idx) => {
      it = isObj(it) ? it : {};
      const id = cleanId(it.id) || fallbackId(key, it, idx);
      const ts = num(it.ts, 0);
      const updatedAt = stamp(it);
      if (key === "entries") {
        const out = {
          id: id,
          who: it.who === "b" ? "b" : "a",
          mood: str(it.mood, 12),
          text: str(it.text, 500),
          date: str(it.date, 10),
          ts: ts,
          updatedAt: updatedAt
        };
        const pid = cleanId(it.photoId);
        if (pid) out.photoId = pid;
        const aid = cleanId(it.audioId);
        if (aid) {
          out.audioId = aid;
          out.audioDur = intIn(it.audioDur, 1, 120, 1);
        }
        return out;
      }
      if (key === "wishes") {
        return {
          id: id,
          cat: str(it.cat, 10) || "想做",
          text: str(it.text, 200),
          by: it.by === "b" ? "b" : "a",
          liked: !!it.liked,
          done: !!it.done,
          ts: ts,
          updatedAt: updatedAt
        };
      }
      if (key === "misses") {
        return { id: id, from: it.from === "b" ? "b" : "a", ts: ts, updatedAt: updatedAt };
      }
      if (key === "signals") {
        return {
          id: id,
          kind: oneOf(SIGNAL_KINDS, it.kind, "hug"),
          from: it.from === "b" ? "b" : "a",
          reply: str(it.reply, 20),
          replyAt: num(it.replyAt, 0),
          ts: ts,
          updatedAt: updatedAt
        };
      }
      if (key === "capsules") {
        const out = {
          id: id,
          title: str(it.title, 60) || "给未来的我们",
          text: str(it.text, 3000),
          from: it.from === "b" ? "b" : "a",
          openDate: str(it.openDate, 10),
          openedAt: num(it.openedAt, 0),
          ts: ts,
          updatedAt: updatedAt
        };
        return out;
      }
      if (key === "careDates") {
        return {
          id: id,
          title: str(it.title, 40) || "特别的日子",
          date: str(it.date, 10),
          repeat: oneOf(REPEAT_KINDS, it.repeat, "once"),
          cat: oneOf(CARE_CATS, it.cat, "love"),
          tip: str(it.tip, 120),
          ts: ts,
          updatedAt: updatedAt
        };
      }
      return null;
    }).filter(Boolean);
  }

  /* ---------- 默契题（tacit）与猜拳（rps）清洗与无冲突合并 ---------- */
  function cleanStats(st) {
    st = isObj(st) ? st : {};
    const total = intIn(st.total, 0, 1000000, 0);
    const match = Math.min(total, intIn(st.match, 0, 1000000, 0));
    return { match: match, total: total };
  }

  function pickIn(v, max) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return -1;
    return intIn(v, -1, max, -1);
  }
  function cleanTacit(t) {
    t = isObj(t) ? t : {};
    return {
      date: str(t.date, 10),
      rk: str(t.rk || t.date, 40),
      qid: intIn(t.qid, 0, 100000, 0),
      aPick: pickIn(t.aPick, 3),
      bPick: pickIn(t.bPick, 3),
      aGuess: pickIn(t.aGuess, 3),
      bGuess: pickIn(t.bGuess, 3),
      lastCountedDate: str(t.lastCountedDate, 10),
      countedRk: str(t.countedRk, 40),
      seq: Math.max(0, num(t.seq, 0)),
      stats: cleanStats(t.stats)
    };
  }

  function cleanScore(sc) {
    sc = isObj(sc) ? sc : {};
    return {
      a: intIn(sc.a, 0, 1000000, 0),
      b: intIn(sc.b, 0, 1000000, 0),
      d: intIn(sc.d, 0, 1000000, 0)
    };
  }

  function cleanRps(r) {
    r = isObj(r) ? r : {};
    return {
      round: Math.max(1, intIn(r.round, 1, 100000000, 1)),
      aPick: pickIn(r.aPick, 2),
      bPick: pickIn(r.bPick, 2),
      settledRound: intIn(r.settledRound, 0, 100000000, 0),
      seq: Math.max(0, num(r.seq, 0)),
      score: cleanScore(r.score)
    };
  }

  function cleanPresence(p) {
    p = isObj(p) ? p : {};
    return { a: num(p.a, 0), b: num(p.b, 0) };
  }

  // 同一字段若一方未填取另一方；若双方填了不同值取确定性较大值（满足交换律与结合律）
  function isValidPick(v) { return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3; }
  function mergeChoice(x, y) {
    const vx = isValidPick(x) ? x : -1, vy = isValidPick(y) ? y : -1;
    if (vx !== -1 && vy !== -1) return vx === vy ? vx : Math.max(vx, vy);
    return vx !== -1 ? vx : vy;
  }
  function maxStr(x, y) { return String(x || "") >= String(y || "") ? String(x || "") : String(y || ""); }

  function mergeTacit(ca, cb) {
    const stats = {
      total: Math.max(ca.stats.total, cb.stats.total),
      match: Math.max(ca.stats.match, cb.stats.match)
    };
    stats.match = Math.min(stats.match, stats.total);

    if (ca.rk !== cb.rk) {
      const takeB = cb.seq !== ca.seq ? (cb.seq > ca.seq) : (cb.rk >= ca.rk);
      const w = clone(takeB ? cb : ca);
      w.seq = Math.max(ca.seq, cb.seq);
      w.stats = stats;
      return w;
    }
    const seq = Math.max(ca.seq, cb.seq);
    const qid = ca.seq !== cb.seq ? (cb.seq > ca.seq ? cb.qid : ca.qid) : Math.max(ca.qid, cb.qid);
    return {
      date: maxStr(ca.date, cb.date),
      rk: ca.rk,
      qid: qid,
      aPick: mergeChoice(ca.aPick, cb.aPick),
      bPick: mergeChoice(ca.bPick, cb.bPick),
      aGuess: mergeChoice(ca.aGuess, cb.aGuess),
      bGuess: mergeChoice(ca.bGuess, cb.bGuess),
      lastCountedDate: maxStr(ca.lastCountedDate, cb.lastCountedDate),
      countedRk: maxStr(ca.countedRk, cb.countedRk),
      seq: seq,
      stats: stats
    };
  }

  function mergeRps(ca, cb) {
    const score = {
      a: Math.max(ca.score.a, cb.score.a),
      b: Math.max(ca.score.b, cb.score.b),
      d: Math.max(ca.score.d, cb.score.d)
    };
    const round = Math.max(ca.round, cb.round);
    const settledRound = Math.max(ca.settledRound, cb.settledRound);
    const seq = Math.max(ca.seq, cb.seq);
    let aPick, bPick;
    if (ca.round !== cb.round) {
      const w = ca.round > cb.round ? ca : cb;
      aPick = w.aPick; bPick = w.bPick;
    } else {
      aPick = mergeChoice(ca.aPick, cb.aPick);
      bPick = mergeChoice(ca.bPick, cb.bPick);
    }
    return {
      round: round,
      aPick: aPick,
      bPick: bPick,
      settledRound: settledRound,
      seq: seq,
      score: score
    };
  }

  /* 把任意输入整理成干净、定长、绝不含 base64 媒体文件的共享结构 */
  function toShared(raw) {
    raw = isObj(raw) ? raw : {};

    const p = isObj(raw.profile) ? raw.profile : {};
    const b = isObj(raw.box) ? raw.box : {};
    const pet = isObj(raw.pet) ? raw.pet : {};
    const ch = isObj(raw.chess) ? raw.chess : null;
    const t = isObj(raw.tasks) ? raw.tasks : {};

    const out = {
      profile: {
        aName: str(p.aName, 24) || "我",
        bName: str(p.bName, 24) || "TA",
        startDate: str(p.startDate, 10),
        meetDate: str(p.meetDate, 10),
        cityA: p.cityA === undefined ? "深圳" : str(p.cityA, 40),
        cityB: p.cityB === undefined ? "南宁" : str(p.cityB, 40),
        petName: str(p.petName, 24) || "小团子"
      },
      box: {
        date: str(b.date, 10),
        index: num(b.index, -1) < 0 ? -1 : Math.floor(num(b.index, 0)),
        opened: !!b.opened,
        doneDates: (Array.isArray(b.doneDates) ? b.doneDates : []).slice(-400).map(d => str(d, 10))
      },
      pet: {
        fedDate: str(pet.fedDate, 10),
        feedCount: Math.max(0, num(pet.feedCount, 0)),
        skin: oneOf(PET_SKINS, pet.skin, "cream"),
        petSeq: Math.max(0, num(pet.petSeq, 0)),
        gesture: cleanGesture(pet.gesture)
      },
      wishes: cleanList("wishes", raw.wishes),
      entries: cleanList("entries", raw.entries),
      misses: cleanList("misses", raw.misses),
      signals: cleanList("signals", raw.signals),
      capsules: cleanList("capsules", raw.capsules),
      careDates: cleanList("careDates", raw.careDates),
      tastes: cleanList("tastes", raw.tastes),
      tasks: {
        truth: str(t.truth, 30000),
        dare: str(t.dare, 30000),
        intimate: str(t.intimate, 30000),
        level: oneOf(TASK_LEVELS, t.level, "sweet")
      },
      tacit: cleanTacit(raw.tacit),
      rps: cleanRps(raw.rps),
      presence: cleanPresence(raw.presence),
      _meta: {},
      deleted: {}
    };

    if (ch) {
      out.chess = {
        a: intIn(ch.a, 0, 34, 0),
        b: intIn(ch.b, 0, 34, 0),
        turn: ch.turn === "b" ? "b" : "a",
        over: !!ch.over,
        winner: ch.winner === "b" ? "b" : ch.winner === "a" ? "a" : undefined,
        log: (Array.isArray(ch.log) ? ch.log : []).slice(-60).map(s => str(s, 300)),
        dice: intIn(ch.dice, 1, 6, 1),
        seq: num(ch.seq, 0),
        items: cleanChessItems(ch.items),
        pending: cleanPending(ch.pending)
      };
    } else {
      out.chess = null;
    }

    SCALARS.forEach(k => { out._meta[k] = metaOf(raw, k); });
    LISTS.forEach(k => { out._meta[k] = metaOf(raw, k); out.deleted[k] = {}; });

    const del = isObj(raw.deleted) ? raw.deleted : {};
    LISTS.forEach(k => {
      const src = isObj(del[k]) ? del[k] : {};
      Object.keys(src).slice(-10000).forEach(id => {
        const cid = cleanId(id);
        const ts = num(src[id], 0);
        if (cid && ts > 0) out.deleted[k][cid] = ts;
      });
    });

    return out;
  }

  function mergeList(listA, listB, tomb) {
    const map = new Map();
    (Array.isArray(listA) ? listA : []).forEach(it => {
      if (it && it.id) map.set(String(it.id), it);
    });
    (Array.isArray(listB) ? listB : []).forEach(it => {
      if (!it || !it.id) return;
      const id = String(it.id);
      const prev = map.get(id);
      if (!prev || stamp(it) >= stamp(prev)) map.set(id, it);
    });

    const out = [];
    map.forEach((it, id) => {
      const delAt = tomb && tomb[id] ? num(tomb[id], 0) : 0;
      if (delAt > 0 && delAt >= stamp(it)) return; // 已删除的条目不许复活
      out.push(it);
    });
    out.sort((x, y) => (num(y.ts, 0) - num(x.ts, 0)) || String(y.id).localeCompare(String(x.id)));
    return out;
  }

  function mergeShared(aRaw, bRaw) {
    const a = toShared(aRaw);
    const b = toShared(bRaw);
    const out = { _meta: {}, deleted: {} };
    LISTS.forEach(k => { out.deleted[k] = {}; });

    SCALARS.forEach(k => {
      const ta = metaOf(a, k);
      const tb = metaOf(b, k);
      if (k === "tacit") {
        out.tacit = mergeTacit(a.tacit, b.tacit);
        out._meta.tacit = Math.max(ta, tb);
        return;
      }
      if (k === "rps") {
        out.rps = mergeRps(a.rps, b.rps);
        out._meta.rps = Math.max(ta, tb);
        return;
      }
      if (k === "presence") {
        out.presence = cleanPresence({ a: Math.max(a.presence.a, b.presence.a), b: Math.max(a.presence.b, b.presence.b) });
        out._meta.presence = Math.max(ta, tb);
        return;
      }
      if (k === "chess") {
        // 棋局优先按逻辑序号 seq 合并（防两台手机时间偏差导致旧棋步覆盖新棋步），seq 相同再比时间戳
        if (a.chess && !b.chess) {
          out.chess = clone(a.chess); out._meta.chess = ta;
        } else if (!a.chess || !b.chess) {
          out.chess = clone(b.chess || null); out._meta.chess = b.chess ? tb : ta;
        } else {
          const sa = num(a.chess.seq, 0), sb = num(b.chess.seq, 0);
          const takeB = sa !== sb ? (sb > sa) : (tb >= ta);
          out.chess = clone(takeB ? b.chess : a.chess);
          out._meta.chess = takeB ? tb : ta;
        }
        return;
      }
      if (k === "pet") {
        const pa = a.pet || {}, pb = b.pet || {};
        const sa = num(pa.petSeq, 0), sb = num(pb.petSeq, 0);
        const takeB = sa !== sb ? (sb > sa) : (tb >= ta);
        const base = clone(takeB ? pb : pa);
        const ga = cleanGesture(pa.gesture), gb = cleanGesture(pb.gesture);
        if (ga && gb && ga.id !== gb.id) {
          const takeGB = ga.petSeq !== gb.petSeq ? (gb.petSeq > ga.petSeq) : (gb.at >= ga.at);
          base.gesture = clone(takeGB ? gb : ga);
        } else {
          base.gesture = ga || gb || null;
        }
        out.pet = base;
        out._meta.pet = takeB ? tb : ta;
        return;
      }
      if (b[k] !== null && (tb >= ta || a[k] === undefined || a[k] === null)) {
        out[k] = clone(b[k]);
        out._meta[k] = tb;
      } else {
        out[k] = clone(a[k]);
        out._meta[k] = ta;
      }
    });

    LISTS.forEach(k => {
      const tomb = {};
      [a.deleted[k], b.deleted[k]].forEach(src => {
        Object.keys(src || {}).forEach(id => {
          tomb[id] = Math.max(num(tomb[id], 0), num(src[id], 0));
        });
      });
      out.deleted[k] = tomb;
      out[k] = mergeList(a[k], b[k], tomb);
      out._meta[k] = Math.max(metaOf(a, k), metaOf(b, k));
    });

    return out;
  }

  global.WewebMerge = {
    SCALARS: SCALARS,
    LISTS: LISTS,
    toShared: toShared,
    mergeShared: mergeShared
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
