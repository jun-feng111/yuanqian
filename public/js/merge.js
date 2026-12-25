/* ============================================================
   共享数据合并逻辑：浏览器和 Worker 共用同一份代码
   - 时光轴 / 愿望池：按 id 合并，保留两边新增的条目，用 updatedAt 解冲突，用墓碑防已删条目复活
   - 资料 / 盲盒 / 宠物 / 飞行棋 / 任务库：按板块比较修改时间（_meta）
   - 冷静室 calm：永远不进 shared，只留在各自设备本地
   ============================================================ */
(function (global) {
  const SCALARS = ["profile", "box", "pet", "chess", "tasks"];
  const LISTS = ["entries", "wishes"];
  const PET_SKINS = ["cream", "peach", "mint", "cocoa", "lilac"];
  const GESTURE_KINDS = ["hug", "kiss", "pat", "heart", "spin", "tickle"];

  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function str(v, max) { return String(v == null ? "" : v).slice(0, max || 120); }
  function num(v, def) { const n = Number(v); return Number.isFinite(n) ? n : (def || 0); }
  function stamp(it) { return num(it && (it.updatedAt || it.ts), 0); }
  function metaOf(d, k) { return (d && d._meta && num(d._meta[k], 0)) || 0; }

  function cleanPending(p) {
    if (!isObj(p) || !cleanId(p.id)) return null;
    const pos = v => Math.max(0, Math.min(34, Math.round(num(v, 0))));
    return {
      id: cleanId(p.id),
      creator: str(p.creator, 60),
      who: p.who === "b" ? "b" : "a",
      dice: Math.max(1, Math.min(6, Math.round(num(p.dice, 1)))),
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

  function cleanId(v) {
    const s = String(v || "");
    return /^[A-Za-z0-9_-]{4,80}$/.test(s) ? s : "";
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

  /* 把任意输入整理成干净、定长、绝不含 base64 照片的共享结构 */
  function toShared(raw) {
    raw = isObj(raw) ? raw : {};

    const p = isObj(raw.profile) ? raw.profile : {};
    const b = isObj(raw.box) ? raw.box : {};
    const pet = isObj(raw.pet) ? raw.pet : {};
    const ch = isObj(raw.chess) ? raw.chess : null;
    const t = isObj(raw.tasks) ? raw.tasks : {};

    const entries = (Array.isArray(raw.entries) ? raw.entries : []).slice(-5000).map(e => {
      const id = cleanId(e && e.id) || ("e" + num(e && e.ts, Date.now()) + Math.random().toString(36).slice(2, 8));
      const out = {
        id: id,
        who: e && e.who === "b" ? "b" : "a",
        mood: str(e && e.mood, 12),
        text: str(e && e.text, 500),
        date: str(e && e.date, 10),
        ts: num(e && e.ts, 0),
        updatedAt: num(e && e.updatedAt, 0) || num(e && e.ts, 0)
      };
      const pid = cleanId(e && e.photoId);
      if (pid) out.photoId = pid;
      return out;
    });

    const wishes = (Array.isArray(raw.wishes) ? raw.wishes : []).slice(-5000).map(w => {
      const id = cleanId(w && w.id) || ("w" + num(w && w.ts, Date.now()) + Math.random().toString(36).slice(2, 8));
      return {
        id: id,
        cat: str(w && w.cat, 10) || "想做",
        text: str(w && w.text, 200),
        by: w && w.by === "b" ? "b" : "a",
        liked: !!(w && w.liked),
        done: !!(w && w.done),
        ts: num(w && w.ts, 0),
        updatedAt: num(w && w.updatedAt, 0) || num(w && w.ts, 0)
      };
    });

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
        index: Math.max(0, num(b.index, -1)),
        opened: !!b.opened,
        doneDates: (Array.isArray(b.doneDates) ? b.doneDates : []).slice(-400).map(d => str(d, 10))
      },
      pet: {
        fedDate: str(pet.fedDate, 10),
        feedCount: Math.max(0, num(pet.feedCount, 0)),
        skin: PET_SKINS.indexOf(pet.skin) !== -1 ? pet.skin : "cream",
        petSeq: Math.max(0, num(pet.petSeq, 0)),
        gesture: cleanGesture(pet.gesture)
      },
      wishes: wishes,
      entries: entries,
      tasks: {
        truth: str(t.truth, 30000),
        dare: str(t.dare, 30000),
        intimate: str(t.intimate, 30000)
      },
      _meta: {},
      deleted: {
        entries: {},
        wishes: {}
      }
    };

    if (ch) {
      out.chess = {
        a: Math.max(0, Math.min(34, num(ch.a, 0))),
        b: Math.max(0, Math.min(34, num(ch.b, 0))),
        turn: ch.turn === "b" ? "b" : "a",
        over: !!ch.over,
        winner: ch.winner === "b" ? "b" : ch.winner === "a" ? "a" : undefined,
        log: (Array.isArray(ch.log) ? ch.log : []).slice(-60).map(s => str(s, 300)),
        dice: Math.max(1, Math.min(6, Math.round(num(ch.dice, 1)))),
        seq: num(ch.seq, 0),
        pending: cleanPending(ch.pending)
      };
    } else {
      out.chess = null;
    }

    SCALARS.forEach(k => { out._meta[k] = metaOf(raw, k); });
    LISTS.forEach(k => { out._meta[k] = metaOf(raw, k); });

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
    const out = { _meta: {}, deleted: { entries: {}, wishes: {} } };

    SCALARS.forEach(k => {
      const ta = metaOf(a, k);
      const tb = metaOf(b, k);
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
