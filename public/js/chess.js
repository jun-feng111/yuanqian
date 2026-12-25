/* ============================================================
   双人飞行棋（支持异地联机对战）：35 格蛇形跑道，任务可自定义
   - 云端存「已结算位置 + 当前进行中的一步 pending」
   - 只有当前回合方（本机身份 = turn）能掷骰子
   - 骰子点数、走格结果、抽中的卡片内容全部由发起方用纯函数算好写进 pending，
     对方手机拉到同一个 pending 后播放相同点数动画并弹出同一张卡片；
     任意一方点「做完了」都会把结果一次性结算并同步给另一方。
   ============================================================ */
window.Chess = (function () {
  const COLS = 7;
  const END = DATA.tiles.length - 1;
  const SIDE_KEY = "weweb.chess.side";
  const DEV_KEY = "weweb.deviceId";
  const STALE_MS = 15000; // 超过 15 秒的 pending 不再重播动画，直接对齐/开卡片

  let mySide = readSide();
  let animatingId = null;
  let animPos = null;
  const playedIds = {};
  const dismissedIds = {};
  const settlingIds = {};
  const notifiedIds = {};
  let modalHandle = null;
  let modalMoveId = null;
  let winShownSeq = -1;
  let selectedProps = { six: false, swap: false };
  let chessInited = false;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function sfx(name) { if (window.SoundFx) SoundFx.play(name); }
  function defaultItems() {
    return { a: { six: 2, swap: 1, shield: 1 }, b: { six: 2, swap: 1, shield: 1 } };
  }
  function itemsOf(s) {
    const def = defaultItems();
    if (!s || !s.items) return def;
    const pick = (o, d) => ({
      six: o && o.six != null ? Math.max(0, Math.min(30, Number(o.six) || 0)) : d.six,
      swap: o && o.swap != null ? Math.max(0, Math.min(30, Number(o.swap) || 0)) : d.swap,
      shield: o && o.shield != null ? Math.max(0, Math.min(30, Number(o.shield) || 0)) : d.shield
    });
    return { a: pick(s.items.a, def.a), b: pick(s.items.b, def.b) };
  }
  function cloneItems(items) { return JSON.parse(JSON.stringify(itemsOf({ items: items }))); }

  function readSide() {
    try {
      const v = localStorage.getItem(SIDE_KEY);
      if (v === "a" || v === "b") return v;
    } catch (e) {}
    return "a";
  }

  function deviceId() {
    try {
      let id = localStorage.getItem(DEV_KEY);
      if (!id) {
        id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(DEV_KEY, id);
      }
      return id;
    } catch (e) {
      return "dev_" + Math.random().toString(36).slice(2, 10);
    }
  }

  function makeMoveId() {
    return ("m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).replace(/[^A-Za-z0-9_-]/g, "");
  }

  /* 只读返回当前棋局，绝不在渲染时改 Store.d.chess（避免误改 _meta 触发覆盖） */
  function state() {
    const s = Store.d && Store.d.chess;
    if (!s) return { a: 0, b: 0, turn: "a", over: false, winner: null, log: [], seq: 0, pending: null };
    return s;
  }

  function seqOf(s) { return Number(s.seq || 0); }
  function logOf(s) { return Array.isArray(s.log) ? s.log : []; }
  function isChessView() { return App.currentView() === "chess"; }

  function nameOf(who) {
    const p = Store.d.profile || {};
    return who === "a" ? (p.aName || "我") : (p.bName || "TA");
  }

  function posText(i) {
    if (i <= 0) return "起点";
    if (i >= END) return "终点";
    return "第 " + i + " 格";
  }

  function tasksFor(type) {
    const level = (Store.d.tasks && Store.d.tasks.level) || "sweet";
    if (window.HeatUtil) return HeatUtil.pool(type, level);
    const custom = ((Store.d.tasks && Store.d.tasks[type]) || "").split("\n").map(s => s.trim()).filter(Boolean);
    const pool = custom.length ? custom : (DATA[type] || []);
    return pool.length ? pool : ["这一格的任务还没写，去设置里加两条吧。"];
  }

  function personalizeCard(text, actorWho) {
    if (window.HeatUtil) return HeatUtil.personalize(text, actorWho);
    return String(text || "");
  }

  /* ---------- 纯计算：一步的所有结果（不碰 DOM、不随机第二次） ---------- */
  function computeStep(s, who, dice, opts) {
    opts = opts || {};
    const startA = Number(s.a || 0), startB = Number(s.b || 0);
    const pos = { a: startA, b: startB };
    const whoName = nameOf(who);
    const posNow = Math.min(END, pos[who] + dice);
    pos[who] = posNow;

    const landA = pos.a, landB = pos.b;
    const logs = ["<b>" + App.esc(whoName) + "</b> 掷出 " + dice + "，走到" + posText(posNow)];
    let hasCard = false, cardEyebrow = "", cardTitle = "", cardKind = "", nextExtra = false;

    if (posNow >= END) {
      logs.push("<b>" + App.esc(whoName) + "</b> 走到了终点，赢啦");
      return pack(true, who);
    }

    const type = DATA.tiles[posNow] || "rest";
    const meta = DATA.tileMeta[type] || DATA.tileMeta.rest;

    if (type === "truth" || type === "dare" || type === "intimate") {
      hasCard = true;
      cardKind = "task";
      cardEyebrow = meta.label + " · 第 " + posNow + " 格";
      const pool = tasksFor(type);
      cardTitle = personalizeCard(App.pick(pool) || pool[0], who);
      logs.push("<b>" + App.esc(whoName) + "</b> 抽到了「" + App.esc(meta.label) + "」任务");
    } else if (type === "moveF") {
      pos[who] = Math.min(END, pos[who] + 2);
      logs.push("<b>" + App.esc(whoName) + "</b> 踩到顺风格，额外前进 2 格");
      if (pos[who] >= END) {
        logs.push("<b>" + App.esc(whoName) + "</b> 走到了终点，赢啦");
        return pack(true, who);
      }
    } else if (type === "moveB") {
      pos[who] = Math.max(0, pos[who] - 2);
      logs.push("<b>" + App.esc(whoName) + "</b> 踩到逆风格，后退 2 格");
    } else if (type === "lucky") {
      hasCard = true;
      cardKind = "lucky";
      cardEyebrow = "幸运卡";
      cardTitle = App.pick(DATA.luckyCards) || DATA.luckyCards[0];
      if (cardTitle.indexOf("前进 1 格") > -1) {
        pos[who] = Math.min(END, pos[who] + 1);
      } else if (cardTitle.indexOf("前进 2 格") > -1) {
        pos[who] = Math.min(END, pos[who] + 2);
      } else if (cardTitle.indexOf("再来一次") > -1) {
        nextExtra = true;
      } else if (cardTitle.indexOf("后退 2 格") > -1) {
        const foe = who === "a" ? "b" : "a";
        pos[foe] = Math.max(0, pos[foe] - 2);
      }
      logs.push("<b>" + App.esc(whoName) + "</b> 抽到幸运卡：" + App.esc(cardTitle));
      if (pos[who] >= END) {
        logs.push("<b>" + App.esc(whoName) + "</b> 走到了终点，赢啦");
        return pack(true, who);
      }
    } else if (type === "rest") {
      logs.push("<b>" + App.esc(whoName) + "</b> 在休息格待了一轮");
    }

    if (opts.trickBack && posNow < END) {
      const foe = who === "a" ? "b" : "a";
      if (pos[foe] > 0) {
        pos[foe] = Math.max(0, pos[foe] - 2);
        logs.push("<b>" + App.esc(whoName) + "</b> 使了个坏：对手后退 2 格到" + posText(pos[foe]));
      }
    }

    return pack(false, null);

    function pack(winFlag, winWho) {
      return {
        startA, startB, landA, landB,
        finalA: pos.a, finalB: pos.b,
        hasCard, cardEyebrow, cardTitle, cardKind,
        win: !!winFlag,
        winner: winFlag ? winWho : null,
        nextTurn: winFlag ? who : (nextExtra ? who : (who === "a" ? "b" : "a")),
        nextExtra,
        logs
      };
    }
  }

  /* ---------- 渲染（纯展示，不触发存储） ---------- */
  /* ---------- 3D 舞台联动（不改变原同步状态机，DOM 照常维护） ---------- */
  function hasChess3D() {
    try { return !!(window.Stage3D && window.Stage3D.hasChess3D && window.Stage3D.hasChess3D()); }
    catch (e) { return false; }
  }

  function ensureChess3D() {
    const mount = App.$("#chess3dStage");
    const wrap = App.$("#chess3dWrap");
    if (!mount || !wrap || !window.Stage3D) return;
    try { Stage3D.ensureChess(mount, DATA); } catch (e) {}
    if (mount.classList.contains("is-3d-ready")) wrap.classList.add("has-3d");
    else if (mount.classList.contains("use-2d-fallback")) wrap.classList.remove("has-3d");
  }

  // 根据卡片文案自动匹配小人动作：抱抱 / 亲亲 / 摸摸头 / 挠痒 / 转圈 / 比心
  function detectGestureFromCard(p) {
    if (!p || !p.hasCard) return null;
    const t = String(p.cardTitle || "");
    if (/挠|痒/.test(t)) return "tickle";
    if (/亲|额头贴额头|贴额头|鼻尖/.test(t)) return "kiss";
    if (/抱/.test(t)) return "hug";
    if (/摸|揉|捏|梳|衣领|头发|肩/.test(t)) return "pat";
    if (/手|牵|转|舞/.test(t)) return "spin";
    if (p.cardKind === "intimate") return "heart";
    return null;
  }

  function showCardGestureDemo(p) {
    if (!p || !p.hasCard || !hasChess3D()) return false;
    const kind = detectGestureFromCard(p);
    if (!kind) return false;
    dismissedIds[p.id] = true;
    render();
    try {
      Stage3D.chessGesture(kind, { giver: p.who, names: [nameOf("a"), nameOf("b")] });
    } catch (e) {}
    const pid = p.id;
    setTimeout(() => {
      const cur = state().pending;
      if (cur && cur.id === pid && dismissedIds[pid] && isChessView() && !state().over) {
        delete dismissedIds[pid];
        openCardModal(cur);
      }
    }, 3500);
    return true;
  }

  function render() {
    const s = state();
    const p = s.pending || null;
    const posA = animPos ? animPos.a : (p ? p.landA : s.a);
    const posB = animPos ? animPos.b : (p ? p.landB : s.b);
    const board = App.$("#board");
    if (!board) return;

    let html = "";
    for (let i = 0; i <= END; i++) {
      const type = DATA.tiles[i] || "rest";
      const meta = DATA.tileMeta[type] || DATA.tileMeta.rest;
      const row = Math.floor(i / COLS);
      const col = row % 2 === 0 ? i % COLS : COLS - 1 - (i % COLS);
      const tokens =
        (posA === i ? '<span class="tk tk-a"></span>' : "") +
        (posB === i ? '<span class="tk tk-b"></span>' : "");
      html += '<div class="tile" data-type="' + type + '" data-i="' + i + '" title="' + App.esc(meta.label) + '"' +
        ' style="grid-row:' + (row + 1) + ";grid-column:" + (col + 1) + '">' +
        '<span class="t-idx">' + i + "</span>" +
        '<span class="t-ico">' + meta.icon + "</span>" +
        (tokens ? '<span class="tokens">' + tokens + "</span>" : "") +
        "</div>";
    }
    board.innerHTML = html;

    App.$("#pAName").textContent = nameOf("a");
    App.$("#pBName").textContent = nameOf("b");
    App.$("#pAPos").textContent = posText(posA || 0);
    App.$("#pBPos").textContent = posText(posB || 0);

    const activeTurn = p ? p.who : (s.turn === "b" ? "b" : "a");
    App.$("#pA").classList.toggle("is-turn", !s.over && activeTurn === "a");
    App.$("#pB").classList.toggle("is-turn", !s.over && activeTurn === "b");

    const linked = Store.isLoggedIn();
    const lineEl = App.$("#turnLine");
    const btn = App.$("#btnRoll");

    if (s.over) {
      lineEl.textContent = nameOf(s.winner || activeTurn) + " 先到终点了，这一局结束";
      btn.disabled = false;
      btn.textContent = "再来一局";
    } else if (p) {
      lineEl.textContent = p.hasCard
        ? ("等「" + nameOf(p.who) + "」的任务卡确认")
        : (nameOf(p.who) + " 正在走棋…");
      btn.disabled = true;
      btn.textContent = animatingId ? "走棋中…" : "等这一步完成";
    } else if (linked) {
      if (s.turn === mySide) {
        lineEl.textContent = "轮到你了（" + nameOf(mySide) + "）";
        btn.disabled = false;
        btn.textContent = "掷 骰 子";
      } else {
        lineEl.textContent = "轮到 " + nameOf(s.turn) + " 掷骰子，等对方出手…";
        btn.disabled = true;
        btn.textContent = "等对方掷骰";
      }
    } else {
      lineEl.textContent = "本机轮流玩：轮到 " + nameOf(s.turn) + "（输口令登录后可异地联机）";
      btn.disabled = false;
      btn.textContent = "掷 骰 子";
    }

    const bA = App.$("#sideA"), bB = App.$("#sideB");
    if (bA && bB) {
      bA.textContent = nameOf("a") + "（蓝棋）";
      bB.textContent = nameOf("b") + "（粉棋）";
      bA.classList.toggle("is-active", mySide === "a");
      bB.classList.toggle("is-active", mySide === "b");
      bA.style.display = bB.style.display = linked ? "" : "none";
      const tip = bA.parentElement && bA.parentElement.querySelector(".side-tip");
      if (tip) tip.style.display = linked ? "" : "none";
    }

    // 待确认卡片横幅（弹窗收起、切回来时都能一键找到）
    if (!animatingId) {
      const dieEl = App.$("#die");
      if (dieEl) dieEl.dataset.face = String(p && p.dice ? p.dice : (s.dice || 1));
    }

    const banner = App.$("#pendingBanner");
    if (banner) {
      const showBanner = !!(p && p.hasCard && playedIds[p.id] && modalMoveId !== p.id);
      const showNonCardStuck = !!(p && !p.hasCard && playedIds[p.id] && Date.now() - Number(p.createdAt || 0) > 12000);
      if ((showBanner || showNonCardStuck) && !s.over) {
        banner.hidden = false;
        App.$("#pendingBannerText").textContent = p.hasCard
          ? ("待完成：" + (p.cardTitle || "任务卡").slice(0, 28))
          : "有一步棋还没结算完";
        App.$("#btnOpenPending").style.display = p.hasCard ? "" : "none";
      } else {
        banner.hidden = true;
      }
    }

    renderItems(s);
    renderHeat();

    const log = App.$("#chessLog");
    log.innerHTML = logOf(s).slice().reverse().map(item => "<li>" + item + "</li>").join("") ||
      '<li class="muted">还没开始，掷第一把吧。</li>';

    ensureChess3D();
    if (window.Stage3D) {
      try {
        Stage3D.chessFrame(posA, posB, {
          names: [nameOf("a"), nameOf("b")],
          dice: p && p.dice ? p.dice : (s.dice || 1)
        });
      } catch (e) {}
    }
  }

  /* ---------- 弹窗管理 ---------- */
  function closeCardModal() {
    if (modalHandle) {
      try { modalHandle.close(); } catch (e) {}
    }
    modalHandle = null;
    modalMoveId = null;
  }

  function openCardModal(p) {
    if (modalMoveId === p.id) return;
    closeCardModal();
    const s = state();

    const otherOpen = !App.$("#modal").hidden;
    if (otherOpen) return; // 用户正看着别的弹窗，不打断，横幅可点开

    const whoLabel = nameOf(p.who);
    const isTask = p.cardKind !== "lucky";
    modalMoveId = p.id;
    const actions = [
      {
        label: "先收起",
        onClick: () => {
          modalHandle = null;
          modalMoveId = null;
          dismissedIds[p.id] = true;
          render();
        }
      }
    ];
    if (hasChess3D() && p.hasCard) {
      actions.push({
        label: "看小人演一下",
        onClick: () => {
          modalHandle = null;
          modalMoveId = null;
          dismissedIds[p.id] = true;
          render();
          const kind = detectGestureFromCard(p) || "heart";
          try {
            Stage3D.chessGesture(kind, { giver: p.who, names: [nameOf("a"), nameOf("b")] });
          } catch (e) {}
          App.toast("小人开始表演啦，点上方横幅「查看」回来完成卡片");
        }
      });
    }
    const shieldLeft = itemsOf(s)[p.who] ? itemsOf(s)[p.who].shield : 0;
    if (isTask && shieldLeft > 0) {
      actions.push({
        label: "🛡️ 用护盾免做（剩 " + shieldLeft + "）",
        onClick: () => {
          modalHandle = null;
          modalMoveId = null;
          settlePending(p.id, true);
        }
      });
    }
    actions.push({
      label: p.cardKind === "lucky" ? "知道了" : "做完了",
      primary: true,
      onClick: () => {
        modalHandle = null;
        modalMoveId = null;
        settlePending(p.id);
      }
    });
    modalHandle = App.modal({
      eyebrow: p.cardEyebrow,
      title: p.cardTitle,
      dismissible: false,
      html: isTask
        ? '<p class="m-text">' + App.esc(whoLabel) + " 的任务卡（两边手机显示的是同一张）。做完点「做完了」，哪边点都行；异地不方便的话也可以收起或点棋盘上的「跳过」。</p>"
        : '<p class="m-text">' + App.esc(whoLabel) + " 抽到的幸运卡（两边手机显示的是同一张）。任意一方点「知道了」，两边一起生效。</p>",
      actions: actions
    });
  }

  function openWinModal(who) {
    if (modalMoveId && modalMoveId.indexOf("win:") === 0) return;
    closeCardModal();
    const key = "win:" + seqOf(state()) + ":" + who;
    modalMoveId = key;
    modalHandle = App.modal({
      eyebrow: "这一局结束",
      big: nameOf(who) + " 赢了",
      title: "输的那位，洗一次碗吧",
      text: "或者换个彩头也行，反正得有点代价才有意思。",
      actions: [
        {
          label: "再来一局",
          primary: true,
          onClick: () => { modalHandle = null; modalMoveId = null; restart(); }
        },
        {
          label: "先不玩了",
          onClick: () => { modalHandle = null; modalMoveId = null; render(); }
        }
      ]
    });
  }

  /* ---------- 走棋动画（两边播放同一份结果） ---------- */
  function setFace(n) {
    const die = App.$("#die");
    if (die) die.dataset.face = String(n);
  }

  async function animateDie(finalFace) {
    sfx("dice");
    const die = App.$("#die");
    if (!die) return;
    die.classList.add("is-rolling");
    for (let i = 0; i < 8; i++) {
      setFace(1 + Math.floor(Math.random() * 6));
      await sleep(65);
    }
    die.classList.remove("is-rolling");
    setFace(finalFace);
  }

  function animStep(curA, curB) {
    animPos = { a: curA, b: curB };
    render();
  }

  async function playPending(p) {
    if (playedIds[p.id] || animatingId === p.id) return;
    animatingId = p.id;
    render();

    try {
      if (window.Stage3D) { try { Stage3D.chessRollDice(p.dice || 1); } catch (e) {} }
      await animateDie(p.dice || 1);

      // 第一阶段：按骰子点数从起点走到落点
      const who = p.who === "b" ? "b" : "a";
      let curWho = p.who === "b" ? p.startB : p.startA;
      const targetLand = who === "b" ? p.landB : p.landA;
      const otherPos = who === "b" ? p.landA : p.landB;
      const dir = targetLand >= curWho ? 1 : -1;
      while (curWho !== targetLand) {
        curWho += dir;
        if (who === "a") animStep(curWho, otherPos);
        else animStep(otherPos, curWho);
        sfx("step");
        await sleep(125);
      }

      // 第二阶段：格子效果位移（自己前进/后退，或对方被退格）
      let aCur = p.landA, bCur = p.landB;
      while (aCur !== p.finalA || bCur !== p.finalB) {
        if (aCur < p.finalA) aCur++; else if (aCur > p.finalA) aCur--;
        if (bCur < p.finalB) bCur++; else if (bCur > p.finalB) bCur--;
        animStep(aCur, bCur);
        await sleep(170);
      }
    } finally {
      animatingId = null;
      animPos = null;
      playedIds[p.id] = true;
      render();
    }

    const s = state();
    if (s.pending && s.pending.id === p.id) {
      if (p.hasCard) {
        if (!dismissedIds[p.id] && isChessView()) {
          // 亲密类任务先让棋盘上的 3D 小人现场演一遍（镜头推近），3.5 秒后再弹出任务卡
          if (!showCardGestureDemo(p)) openCardModal(p);
        }
      } else {
        // 无卡片：发起方立即结算；非发起方等对方，超时兜底
        if (p.creator === deviceId() || Date.now() - Number(p.createdAt || 0) > 8000) {
          settlePending(p.id);
        }
      }
    }
  }

  /* ---------- 结算（幂等：任意一方点一次或同时点都安全） ---------- */
  function settlePending(pid, useShield) {
    const s = state();
    if (!s.pending || s.pending.id !== pid) {
      if (modalMoveId === pid) closeCardModal();
      render();
      return Promise.resolve();
    }
    if (settlingIds[pid]) return settlingIds[pid];

    const p = s.pending;
    const nextItems = cloneItems(s.items);
    const extraLogs = [];
    if (useShield && isTaskPending(p) && nextItems[p.who] && nextItems[p.who].shield > 0) {
      nextItems[p.who].shield--;
      extraLogs.push("<b>" + App.esc(nameOf(p.who)) + "</b> 用了一张免做护盾，免做了这张任务卡");
      sfx("chime");
    }
    // 幸运卡补给护盾
    if (!useShield && Array.isArray(p.logs) && p.logs.some(l => l.indexOf("护盾 +1") !== -1)) {
      nextItems[p.who].shield = Math.min(9, (nextItems[p.who].shield || 0) + 1);
    }
    const next = {
      a: Math.max(0, Math.min(END, Number(p.finalA) || 0)),
      b: Math.max(0, Math.min(END, Number(p.finalB) || 0)),
      turn: p.nextTurn === "b" ? "b" : "a",
      over: !!p.win,
      dice: Math.max(1, Math.min(6, Number(p.dice) || 1)),
      items: nextItems,
      log: logOf(s).concat(p.logs || []).concat(extraLogs).slice(-60),
      seq: seqOf(s) + 1,
      pending: null
    };
    if (p.win && p.winner) next.winner = p.winner;

    // 双人共同完成一张任务卡（非护盾免做）：小团子也蹭一颗甜草莓成长
    if (!useShield && isTaskPending(p) && window.Pet && Pet.reward) {
      try { Pet.reward(true); } catch (e) {}
    }

    Store.d.chess = next;
    closeCardModal();
    render();

    settlingIds[pid] = Store.saveNow().catch(() => {}).finally(() => {
      delete settlingIds[pid];
      render();
    });

    if (p.win) {
      const sseq = next.seq;
      winShownSeq = sseq;
      if (isChessView()) openWinModal(p.winner);
    } else if (p.nextExtra && isChessView()) {
      App.toast("抽到再来一次，还是 " + nameOf(p.who) + " 掷");
    } else if (!p.nextExtra && isChessView()) {
      App.toast("轮到 " + nameOf(next.turn) + " 了");
    }

    return settlingIds[pid];
  }

  /* ---------- 云端同步过来时驱动棋盘流程 ---------- */
  function syncFlow() {
    const s = state();
    const p = s.pending || null;

    // 棋局被重开或这一步已被结算：关掉本机对应的任务卡弹窗
    if (modalMoveId && modalMoveId.indexOf("win:") !== 0) {
      const stillPendingSame = !!(p && p.id === modalMoveId);
      if (!stillPendingSame) {
        closeCardModal();
        if (!p && isChessView() && !s.over) App.toast("这一步已完成，轮到 " + nameOf(s.turn));
      }
    }

    if (p && !s.over) {
      if (!playedIds[p.id] && animatingId !== p.id) {
        const age = Date.now() - Number(p.createdAt || Date.now());
        if (age < STALE_MS) {
          playPending(p);
          return;
        } else {
          // 离线了一段时间再回来：直接对齐位置，不重播动画
          playedIds[p.id] = true;
          if (p.hasCard && !dismissedIds[p.id] && isChessView()) openCardModal(p);
          else if (!p.hasCard) { settlePending(p.id); return; }
        }
      } else if (p.hasCard && playedIds[p.id] && modalMoveId !== p.id && !dismissedIds[p.id]) {
        if (isChessView()) openCardModal(p);
        else if (!notifiedIds[p.id]) {
          notifiedIds[p.id] = true;
          App.toast("飞行棋有新任务卡，点底部「飞行棋」查看");
        }
      } else if (!p.hasCard && playedIds[p.id] && Date.now() - Number(p.createdAt || 0) > 12000) {
        // 对方在没卡片的步骤中途关了页面，12 秒后本机兜底结算（幂等）
        settlePending(p.id);
        return;
      }
    } else if (s.over) {
      const sseq = seqOf(s);
      if (winShownSeq !== sseq && isChessView()) {
        winShownSeq = sseq;
        openWinModal(s.winner || s.turn);
      }
    }

    render();
  }

  function isTaskPending(p) { return !!(p && p.hasCard && p.cardKind !== "lucky"); }

  /* ---------- 道具栏与尺度切换 ---------- */
  function renderItems(s) {
    const box = App.$("#chessItemsBar");
    if (!box) return;
    const curItems = itemsOf(s || state());
    const owner = Store.isLoggedIn() ? mySide : (s && s.turn === "b" ? "b" : "a");
    const inv = curItems[owner] || { six: 0, swap: 0, shield: 0 };
    const lockByTurn = !!(s && !s.over && !s.pending && s.turn !== owner);

    box.innerHTML =
      '<div class="ci-head"><span class="ci-title">🎒 道具卡</span><span class="ci-owner">' + App.esc(nameOf(owner)) + " 的背包（重开补给）</span></div>" +
      '<div class="ci-row">' +
      '<button type="button" class="ci-btn' + (selectedProps.six ? " is-armed" : "") + (inv.six <= 0 ? " is-empty" : "") + '" data-cprop="six" title="下一次掷骰必定出 6 点">' +
      '<span class="ci-ico">🎲</span><span class="ci-name">必出6</span><span class="ci-num">×' + inv.six + "</span></button>" +
      '<button type="button" class="ci-btn' + (selectedProps.swap ? " is-armed" : "") + (inv.swap <= 0 ? " is-empty" : "") + '" data-cprop="swap" title="本步照常掷骰，额外让对手后退 2 格">' +
      '<span class="ci-ico">🌀</span><span class="ci-name">使个坏</span><span class="ci-num">×' + inv.swap + "</span></button>" +
      '<button type="button" class="ci-btn ci-shield" data-cprop="shield" title="抽到任务卡时可用，免做一次任务">' +
      '<span class="ci-ico">🛡️</span><span class="ci-name">免做盾</span><span class="ci-num">×' + inv.shield + "</span></button>" +
      "</div>" +
      ((selectedProps.six || selectedProps.swap) ? '<p class="ci-armed-tip">' + (lockByTurn ? "已装好道具，轮到你掷时自动生效" : (selectedProps.six ? "已装填：下一次必掷 6 点" : "已装填：对手本步后退 2 格")) + "</p>" : "");
  }

  function renderHeat() {
    const bar = App.$("#chessHeatBar");
    if (!bar || !window.HeatUtil) return;
    const cur = HeatUtil.current();
    bar.innerHTML =
      '<div class="chess-heat-left">' + (DATA.heatLevels || []).map(h =>
        '<button type="button" class="heat-pill heat-' + h.k + (cur === h.k ? " is-active" : "") + '" data-cheat="' + h.k + '">' + h.emoji + " " + h.name + "</button>"
      ).join("") + "</div>" +
      '<button type="button" class="btn btn-mini btn-ghost chess-edit-tasks" id="btnChessCustomTasks">✏️ 题库</button>';
    bar.querySelectorAll("[data-cheat]").forEach(b => {
      b.onclick = () => {
        HeatUtil.set(b.getAttribute("data-cheat"), () => { renderHeat(); render(); });
      };
    });
    const ed = bar.querySelector("#btnChessCustomTasks");
    if (ed) ed.onclick = () => { if (window.Play) Play.openTaskEditor(); };
  }

  /* ---------- 本机操作 ---------- */
  function roll() {
    const s = state();
    if (animatingId) return;
    if (s.over) { restart(); return; }
    if (s.pending) { App.toast("这一步还没结算完，先完成任务卡吧"); return; }

    if (Store.isLoggedIn() && s.turn !== mySide) {
      App.toast("现在轮到 " + nameOf(s.turn) + "，点上方「" + nameOf(mySide) + "」切换身份仅限拿错手机时");
      return;
    }

    const who = s.turn === "b" ? "b" : "a";
    const nextItems = cloneItems(s.items);
    const useSix = selectedProps.six && nextItems[who].six > 0;
    const useSwap = selectedProps.swap && nextItems[who].swap > 0;
    if (useSix) nextItems[who].six--;
    if (useSwap) nextItems[who].swap--;
    selectedProps = { six: false, swap: false };

    const dice = useSix ? 6 : (1 + Math.floor(Math.random() * 6));
    const plan = computeStep(s, who, dice, { trickBack: useSwap });
    const pending = Object.assign({
      id: makeMoveId(),
      creator: deviceId(),
      who: who,
      dice: dice,
      createdAt: Date.now()
    }, plan);

    Store.d.chess = Object.assign({}, s, {
      a: s.a || 0, b: s.b || 0, turn: s.turn || "a", over: false,
      items: nextItems,
      log: logOf(s), seq: seqOf(s) + 1, pending: pending
    });
    Store.saveNow().catch(() => {});
    playPending(pending);
  }

  function restart() {
    const s = state();
    closeCardModal();
    selectedProps = { six: false, swap: false };
    Store.d.chess = {
      a: 0, b: 0, turn: "a", over: false,
      items: defaultItems(),
      log: [], seq: seqOf(s) + 1, pending: null
    };
    Object.keys(playedIds).forEach(k => { delete playedIds[k]; });
    winShownSeq = -1;
    sfx("flip");
    render();
    Store.saveNow().catch(() => {});
  }

  function setMySide(side) {
    if (side !== "a" && side !== "b") return;
    mySide = side;
    try { localStorage.setItem(SIDE_KEY, side); } catch (e) {}
    render();
  }

  function bind() {
    App.$("#btnRoll").addEventListener("click", roll);

    const propBar = App.$("#chessItemsBar");
    if (propBar) propBar.addEventListener("click", e => {
      const b = e.target.closest("[data-cprop]");
      if (!b) return;
      const kind = b.getAttribute("data-cprop");
      const owner = Store.isLoggedIn() ? mySide : (state().turn === "b" ? "b" : "a");
      const inv = itemsOf(state())[owner];
      if (kind === "six") {
        if (inv.six <= 0) { App.toast("「必出 6」用完啦，重开一局会补满"); return; }
        selectedProps.six = !selectedProps.six;
        if (selectedProps.six) selectedProps.swap = false;
      } else if (kind === "swap") {
        if (inv.swap <= 0) { App.toast("「使个坏」用完啦，重开一局会补满"); return; }
        selectedProps.swap = !selectedProps.swap;
        if (selectedProps.swap) selectedProps.six = false;
      } else if (kind === "shield") {
        App.toast("免做盾剩 " + inv.shield + " 张：踩到任务格后，在弹出的卡片里点「用护盾免做」");
        renderItems(state());
        return;
      }
      sfx("pop");
      renderItems(state());
    });
    App.$("#btnChessReset").addEventListener("click", () => {
      App.modal({
        title: "重新开一局？",
        text: "两边手机上的棋子都会回到起点。",
        actions: [
          { label: "先不重开", primary: true },
          { label: "重新开", onClick: restart }
        ]
      });
    });

    App.$("#sideA").addEventListener("click", () => setMySide("a"));
    App.$("#sideB").addEventListener("click", () => setMySide("b"));

    const camBtn = App.$("#btnChessCam");
    if (camBtn) camBtn.addEventListener("click", () => {
      try { Stage3D.chessResetCam(); } catch (e) {}
    });
    window.addEventListener("weweb:stage3d-ready", () => { render(); });

    App.$("#btnOpenPending").addEventListener("click", () => {
      const p = state().pending;
      if (!p || !p.hasCard) return;
      delete dismissedIds[p.id];
      openCardModal(p);
      render();
    });

    App.$("#btnSkipPending").addEventListener("click", () => {
      const p = state().pending;
      if (!p) return;
      delete dismissedIds[p.id];
      settlePending(p.id);
    });

    // 云端同步一回来就驱动棋盘（即使弹窗打开也检查是否要关弹窗/对齐位置）
    window.addEventListener("weweb:applied", () => syncFlow());

    // 棋局面板兜底心跳：覆盖对方超时未确认、无卡片步骤超时等场景
    setInterval(() => {
      if (App.currentView() === "chess") syncFlow();
    }, 3000);
  }

  function init() {
    if (chessInited) return;
    chessInited = true;
    bind();
    App.registerView("chess", {
      render: () => { ensureChess3D(); syncFlow(); }
    });
    ensureChess3D();
    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  return {
    init,
    setMySide,
    renderHeat,
    // 供自动化测试调用纯逻辑（不影响正常游戏）
    _test: { computeStep, makeMoveId, itemsOf }
  };
})();

