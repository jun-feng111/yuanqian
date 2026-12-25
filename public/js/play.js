/* ============================================================
   「玩乐」页扩展（挂在每日盲盒下方）：
   1. 今日默契题：先答后看对方（Agapé 双向解锁）+ 猜 TA 心思 + 累计默契分
   2. 石头剪刀布实时 PK：双方出拳互不可见，齐出翻牌，输家去抽惩罚卡
   3. 今晚玩什么 · 真心话大冒险：三档尺度、每次二选一挑题、自动代入昵称、
      圆环挑战计时器、随时无解释跳过、自定义题库弹窗（与飞行棋共用）
   ============================================================ */
(function () {
  const TASK_TYPES = ["truth", "dare", "intimate"];
  const TYPE_LABEL = { truth: "真心话", dare: "大冒险", intimate: "亲密" };
  const RPS_NAMES = ["石头", "剪刀", "布"];

  /* ---------- 三档尺度共享工具（飞行棋也调用） ---------- */
  window.HeatUtil = {
    levels: () => DATA.heatLevels || [],
    current: () => (Store.d && Store.d.tasks && Store.d.tasks.level) || "sweet",
    pool(type, level) {
      const lvl = level || window.HeatUtil.current();
      const custom = ((Store.d.tasks && Store.d.tasks[type]) || "").split("\n").map(s => s.trim()).filter(Boolean);
      let base = [];
      if (lvl === "sweet") {
        base = (DATA[type] || []).concat((DATA.heatPools && DATA.heatPools.sweet && DATA.heatPools.sweet[type]) || []);
      } else {
        base = (DATA.heatPools && DATA.heatPools[lvl] && DATA.heatPools[lvl][type]) || [];
      }
      if (!base.length) base = DATA[type] || ["说一句你此刻最想对对方说的话。"];
      // 自定义题加权放进池子（留空则纯默认题库），同时避免与内置题完全重复
      const filteredCustom = custom.filter(c => base.indexOf(c) === -1);
      return base.concat(filteredCustom, filteredCustom, filteredCustom);
    },
    personalize(text, actorWho) {
      const p = (Store.d && Store.d.profile) || {};
      const me = actorWho === "b" ? (p.bName || "TA") : (p.aName || "我");
      const other = actorWho === "b" ? (p.aName || "我") : (p.bName || "TA");
      return String(text || "")
        .replace(/\{me\}/g, me).replace(/\{我\}/g, me)
        .replace(/\{ta\}/gi, other).replace(/\{TA\}/g, other);
    },
    set(level, cb) {
      if (["sweet", "flirty", "hot"].indexOf(level) === -1) return;
      const apply = () => {
        Store.d.tasks.level = level;
        Store.save();
        if (window.SoundFx) SoundFx.play("flip");
        if (typeof cb === "function") cb(level);
        // 如果设置页文本可见不影响；同步飞行棋顶部档位胶囊
        if (window.Chess && typeof window.Chess.renderHeat === "function") window.Chess.renderHeat();
      };
      try {
        if (level === "hot" && localStorage.getItem("weweb.hotOk") !== "1") {
          App.modal({
            eyebrow: "开启前约法三章",
            title: "开启「热恋 🔥」升温题库？",
            html: '<p class="m-text">这一档会抽到更深情的亲吻、拥抱和身体触碰挑战。<br><br>小约定：<b>仅限你们私下放松时玩</b>；任何一方任何时候说「跳过」或「停」，都不用给理由。</p>',
            actions: [
              { label: "再想想" },
              { label: "我知道啦，开启", primary: true, onClick: () => {
                try { localStorage.setItem("weweb.hotOk", "1"); } catch (e) {}
                apply();
              } }
            ]
          });
          return;
        }
      } catch (e) {}
      apply();
    }
  };

  function mySide() {
    return window.App && App.mySide ? App.mySide() : "a";
  }
  function nameOf(who) {
    const p = (Store.d && Store.d.profile) || {};
    return who === "b" ? (p.bName || "TA") : (p.aName || "我");
  }
  function esc(s) { return App.esc(s); }

  /* ================= 1. 今日默契题 ================= */
  function dateSeed(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return h % 100000;
  }

  function ensureTacitDay() {
    const t = App.today();
    let tc = Store.d.tacit;
    if (!tc || tc.date !== t || !tc.rk) {
      const prevStats = tc && tc.stats ? tc.stats : { match: 0, total: 0 };
      tc = {
        date: t, rk: t,
        qid: dateSeed(t) % DATA.tacitQuestions.length,
        aPick: -1, bPick: -1, aGuess: -1, bGuess: -1,
        lastCountedDate: "", countedRk: "",
        seq: ((tc && tc.seq) || 0) + 1,
        stats: prevStats
      };
      Store.d.tacit = tc;
      Store.save();
    }
    return Store.d.tacit;
  }

  function settleTacitIfReady() {
    const tc = Store.d.tacit;
    if (!tc || tc.aPick === -1 || tc.bPick === -1) return false;
    if (tc.countedRk === tc.rk) return false;
    tc.stats = {
      match: (tc.stats.match || 0) + (tc.aPick === tc.bPick ? 1 : 0),
      total: (tc.stats.total || 0) + 1
    };
    tc.lastCountedDate = tc.date;
    tc.countedRk = tc.rk;
    tc.seq = (tc.seq || 0) + 1;
    Store.save();
    return true;
  }

  function celebrateTacitOnce(tc) {
    if (!tc || tc.aPick === -1 || tc.bPick === -1) return;
    const key = "weweb.tacit.celeb." + tc.rk;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch (e) {}
    const match = tc.aPick === tc.bPick;
    if (match) {
      if (window.SoundFx) { SoundFx.play("love"); SoundFx.buzz([15, 35, 15]); }
      if (window.Connect) Connect.burstHearts(null, window.innerHeight * 0.4, 22, ["💗", "✨", "💕"]);
      App.toast("💞 心有灵犀！你们想到了一起");
    } else {
      if (window.SoundFx) SoundFx.play("chime");
      App.toast("答案揭晓啦，看看你们哪里不一样～");
    }
  }

  function tacitHtml() {
    const tc = ensureTacitDay();
    const q = DATA.tacitQuestions[tc.qid % DATA.tacitQuestions.length] || { tag: "日常", q: "周末更想怎么过？", a: "宅家", b: "出门" };
    const me = mySide(), other = me === "a" ? "b" : "a";
    const myPick = tc[me + "Pick"], taPick = tc[other + "Pick"];
    const myGuess = tc[me + "Guess"], taGuess = tc[other + "Guess"];
    const revealed = myPick !== -1 && taPick !== -1;
    const st = tc.stats || { match: 0, total: 0 };
    const rate = st.total ? Math.round((st.match / st.total) * 100) : 0;

    const opts = [
      { k: 0, label: "A", txt: q.a },
      { k: 1, label: "B", txt: q.b }
    ].map(o => {
      const isMine = myPick === o.k;
      const isTa = revealed && taPick === o.k;
      const both = revealed && isMine && isTa;
      let cls = "tac-opt";
      if (isMine) cls += " is-mypick";
      if (isTa) cls += " is-tapick";
      if (both) cls += " is-both";
      const badges = [];
      if (isMine) badges.push('<span class="to-badge">你选的</span>');
      if (isTa) badges.push('<span class="to-badge is-ta">TA 选的</span>');
      return '<button type="button" class="' + cls + '" data-pact="tacPick" data-k="' + o.k + '"' + (myPick !== -1 ? " disabled" : "") + '>' +
        '<div class="to-top"><span class="to-letter">' + o.label + "</span>" + badges.join("") + "</div>" +
        '<p class="to-text">' + esc(o.txt) + "</p>" +
        (myPick === -1 ? '<span class="to-go">点这里选它 ›</span>' : (revealed ? "" : '<span class="to-go">已锁好 🔒</span>')) +
        "</button>";
    }).join("");

    let statusHtml = "";
    if (!revealed) {
      const taDone = taPick !== -1;
      const guessChips = [0, 1].map(k =>
        '<button type="button" class="tac-gchip' + (myGuess === k ? " is-on" : "") + '" data-pact="tacGuess" data-k="' + k + '">猜 TA 选 ' + (k === 0 ? "A" : "B") + "</button>"
      ).join("");
      statusHtml =
        '<div class="tac-wait-box">' +
        '<div class="tac-wait-row"><span>你的答案</span><b>' + (myPick !== -1 ? "已封存 ✓（等 TA 后揭晓）" : "还没选，点上面 A / B") + "</b></div>" +
        '<div class="tac-wait-row"><span>' + esc(nameOf(other)) + ' 的答案</span><b class="' + (taDone ? "is-ready" : "") + '">' +
        (taDone ? "TA 已交卷！答案捂住中 🔒" : "TA 还没作答…") + "</b></div>" +
        '<div class="tac-guess-row"><span class="tac-guess-tip">🔮 顺手猜猜 TA 会选：</span><span class="tac-guess-chips">' + guessChips + "</span></div>" +
        (taDone && myPick === -1 ? '<p class="tac-urge">TA 已经答好啦，快选你的答案解锁 👀</p>' : "") +
        "</div>";
    } else {
      const match = myPick === taPick;
      const matchTxt = match ? "💞 心有灵犀，你们选了同一个！" : "🧩 答案不一样，正好聊聊为什么～";
      const guessLine = myGuess !== -1
        ? (myGuess === taPick ? '<p class="tac-reveal-guess is-hit">🔮 太懂 TA 了！你猜中了 TA 的心思</p>' : '<p class="tac-reveal-guess">这次没猜中：你以为 TA 选 ' + (myGuess === 0 ? "A" : "B") + "，其实 TA 选了 " + (taPick === 0 ? "A" : "B") + "</p>")
        : '<p class="tac-reveal-guess">（这轮你没猜 TA 的心思，下轮试试猜一把）</p>';
      const taGuessTxt = taGuess !== -1 ? (" · TA 猜你" + (taGuess === myPick ? "猜中了 🔮" : "没猜中")) : "";
      statusHtml =
        '<div class="tac-reveal-box' + (match ? " is-match" : "") + '">' +
        '<p class="tac-reveal-title">' + matchTxt + "</p>" +
        guessLine +
        '<p class="tac-reveal-sub">你的选择 ' + (myPick === 0 ? "A" : "B") + " · TA 的选择 " + (taPick === 0 ? "A" : "B") + esc(taGuessTxt) + "</p>" +
        "</div>";
    }

    return '<div class="card tacit-card" id="tacitCard">' +
      '<div class="card-head"><div><p class="eyebrow">Agapé 同款 · 双向解锁</p><h3>🎯 今日默契题</h3></div>' +
      '<span class="pl-score-pill" title="双方都答对同一选项的次数 / 总揭晓题数">' +
      (st.total ? "默契 " + rate + "% · " + st.match + "/" + st.total + " 题" : "今晚来第一题") + "</span></div>" +
      '<p class="pl-rule">各自先作答，<b>双方都选完后才一起翻牌</b>，谁都偷看不了对方的答案。</p>' +
      '<div class="tac-qbox"><span class="tac-tag">' + esc(q.tag) + '</span><p class="tac-q">' + esc(q.q) + "</p></div>" +
      '<div class="tac-grid">' + opts + "</div>" +
      statusHtml +
      '<div class="pl-foot-row">' +
      '<button type="button" class="btn btn-ghost btn-mini" data-pact="tacNext">🔄 换一题再测</button>' +
      '<span class="muted small">累计共同揭晓 ' + st.total + " 题</span>" +
      "</div></div>";
  }

  function tacPick(k) {
    const tc = ensureTacitDay();
    const me = mySide();
    if (tc[me + "Pick"] !== -1) { App.toast("你的答案已经锁好啦，不能改哦"); return; }
    tc[me + "Pick"] = k;
    tc.seq = (tc.seq || 0) + 1;
    const settled = settleTacitIfReady();
    Store.saveNow().catch(() => {});
    if (window.SoundFx) { SoundFx.play("pop"); SoundFx.buzz(10); }
    render();
    if (settled || (tc.aPick !== -1 && tc.bPick !== -1)) celebrateTacitOnce(tc);
    else {
      const other = me === "a" ? "b" : "a";
      App.toast(tc[other + "Pick"] !== -1 ? "已锁好！等揭晓…" : "答案锁好啦，已发给 TA ♥");
    }
  }

  function tacGuess(k) {
    const tc = ensureTacitDay();
    const me = mySide(), other = me === "a" ? "b" : "a";
    if (tc.aPick !== -1 && tc.bPick !== -1) return;
    tc[me + "Guess"] = k;
    tc.seq = (tc.seq || 0) + 1;
    Store.saveNow().catch(() => {});
    if (window.SoundFx) SoundFx.play("tap");
    render();
  }

  function tacNext() {
    const tc = ensureTacitDay();
    const cur = tc.qid % DATA.tacitQuestions.length;
    let next = Math.floor(Math.random() * DATA.tacitQuestions.length);
    if (next === cur && DATA.tacitQuestions.length > 1) next = (next + 1) % DATA.tacitQuestions.length;
    tc.qid = next;
    tc.rk = App.today() + "#" + Date.now().toString(36).slice(-5);
    tc.aPick = -1; tc.bPick = -1; tc.aGuess = -1; tc.bGuess = -1;
    tc.seq = (tc.seq || 0) + 1;
    Store.saveNow().catch(() => {});
    if (window.SoundFx) SoundFx.play("flip");
    render();
    App.toast("新题目已就位，各自选答案吧");
  }

  /* ================= 2. 石头剪刀布实时 PK ================= */
  function rpsSvg(n) {
    // 圆润手绘感手势/物件图标（统一 SVG，跨安卓/iOS/桌面长得一样）
    if (n === 0) {
      // 石头：圆润鹅卵石
      return '<svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true"><path d="M14 39c-2-13 7-23 21-22 13 1 20 11 18 23-2 11-12 16-24 15-10-1-14-7-15-16z" fill="#8d95a6"/><path d="M20 32c1-6 6-10 13-10" stroke="#c7ceda" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="41" cy="40" r="2.2" fill="#6f7787"/></svg>';
    }
    if (n === 1) {
      // 剪刀：两根指环 + 交叉刀刃
      return '<svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M23 39L48 13" stroke="#9aa4b5" stroke-width="6"/><path d="M41 39L16 13" stroke="#c2cad7" stroke-width="6"/><circle cx="21" cy="45" r="8.5" stroke="#e87d70" stroke-width="5" fill="#fff6f1"/><circle cx="43" cy="45" r="8.5" stroke="#e87d70" stroke-width="5" fill="#fff6f1"/><circle cx="32" cy="30" r="2.6" fill="#6c5b55" stroke="none"/></g></svg>';
    }
    // 布：张开的小手掌
    return '<svg viewBox="0 0 64 64" width="52" height="52" aria-hidden="true"><path d="M20 52c-5-4-9-12-10-17-1-4 4-6 7-2l3 4V16c0-4 6-4 6 0v12-15c0-4 6-4 6 0v15-13c0-4 6-4 6 0v15-11c0-4 6-4 6 0v19c0 10-5 15-12 15h-6c-3 0-4 0-6-1z" fill="#f5c6a0" stroke="#c98f67" stroke-width="2" stroke-linejoin="round"/></svg>';
  }

  function beats(a, b) { return a !== b && ((b - a + 3) % 3) === 1; }

  function settleRpsIfReady() {
    const r = Store.d.rps;
    if (!r || r.aPick === -1 || r.bPick === -1 || r.settledRound === r.round) return false;
    const res = r.aPick === r.bPick ? "d" : (beats(r.aPick, r.bPick) ? "a" : "b");
    r.score = r.score || { a: 0, b: 0, d: 0 };
    r.score[res] = (r.score[res] || 0) + 1;
    r.settledRound = r.round;
    r.seq = (r.seq || 0) + 1;
    Store.save();
    return true;
  }

  function celebrateRpsOnce() {
    const r = Store.d.rps;
    if (!r || r.settledRound !== r.round || (r.aPick === -1 || r.bPick === -1)) return;
    const key = "weweb.rps.celeb." + r.round;
    try { if (localStorage.getItem(key)) return; localStorage.setItem(key, "1"); } catch (e) {}
    const res = r.aPick === r.bPick ? "d" : (beats(r.aPick, r.bPick) ? "a" : "b");
    if (res === "d") {
      if (window.SoundFx) SoundFx.play("pop");
      App.toast("心有灵犀打平啦，再来一局！");
    } else {
      if (window.SoundFx) { SoundFx.play("win"); SoundFx.buzz([20, 40, 20]); }
      App.toast("🏆 " + nameOf(res) + " 赢下这一局！");
      if (res === mySide() && window.Connect) Connect.burstHearts(null, window.innerHeight * 0.4, 16);
    }
  }

  function rpsHtml() {
    const r = Store.d.rps;
    const me = mySide(), other = me === "a" ? "b" : "a";
    const myPick = r[me + "Pick"], taPick = r[other + "Pick"];
    const revealed = myPick !== -1 && taPick !== -1;
    const scored = r.settledRound === r.round && revealed;
    const sc = r.score || { a: 0, b: 0, d: 0 };

    let resultLine = "";
    if (revealed) {
      const res = myPick === taPick ? "d" : (beats(myPick, taPick) ? me : other);
      resultLine = res === "d"
        ? '<div class="rps-result is-draw">🤝 都是「' + RPS_NAMES[myPick] + "」，默契平局！</div>"
        : '<div class="rps-result is-win">🎉 ' + esc(nameOf(res)) + " 赢下这一局（" + RPS_NAMES[me === res ? myPick : taPick] + " 胜 " + RPS_NAMES[me === res ? taPick : myPick] + "）</div>";
    } else if (taPick !== -1) {
      resultLine = '<p class="rps-hint">👀 ' + esc(nameOf(other)) + " 已经出拳藏好了，快出你的！</p>";
    } else if (myPick !== -1) {
      resultLine = '<p class="rps-hint">你的手已藏好（' + RPS_NAMES[myPick] + "），等 " + esc(nameOf(other)) + " 出拳…</p>";
    } else {
      resultLine = '<p class="rps-hint">👇 选你的拳头——对方先看不到你出了什么，齐出自动翻牌</p>';
    }

    // 显式算出胜负方用于高亮圈
    const winSide = revealed && myPick !== taPick ? (beats(myPick, taPick) ? me : other) : null;

    const buildSlot = (side) => {
      const isMe = side === me;
      const pk = isMe ? myPick : taPick;
      const label = (isMe ? "我 · " : "TA · ") + nameOf(side);
      let body;
      if (revealed) {
        body = '<div class="rps-hand-svg' + (winSide === side ? " is-winner" : "") + '">' + rpsSvg(pk) + "</div>";
      } else if (isMe && pk !== -1) {
        body = '<div class="rps-hand-svg is-mine">' + rpsSvg(pk) + "</div>";
      } else if (!isMe && pk !== -1) {
        body = '<div class="rps-hand-hidden">🤫</div>';
      } else {
        body = '<div class="rps-hand-empty">…</div>';
      }
      return '<div class="rps-slot' + (winSide === side ? " is-win" : "") + '">' + body + '<p class="rps-slot-name">' + esc(label) + "</p></div>";
    };

    const buttons = [0, 1, 2].map(n =>
      '<button type="button" class="rps-btn' + (myPick === n ? " is-picked" : "") + '" data-pact="rpsPick" data-k="' + n + '"' +
      ((myPick !== -1 || scored) ? " disabled" : "") + '>' +
      rpsSvg(n) + '<span>' + RPS_NAMES[n] + "</span></button>"
    ).join("");

    const afterBtns = revealed
      ? '<div class="pl-foot-row" style="margin-top:14px">' +
        '<button type="button" class="btn btn-primary" data-pact="rpsNext">再来一局</button>' +
        (winSide ? '<button type="button" class="btn btn-ghost" data-pact="rpsPunish" data-loser="' + (winSide === "a" ? "b" : "a") + '">😈 让输家抽惩罚卡</button>' : "") +
        "</div>"
      : "";

    return '<div class="card rps-card" id="rpsCard">' +
      '<div class="card-head"><div><p class="eyebrow">异地实时 · 同步对局</p><h3>✊ 石头剪刀布 PK</h3></div>' +
      '<span class="pl-score-pill">' + esc(nameOf("a")) + " <b>" + sc.a + " : " + sc.b + "</b> " + esc(nameOf("b")) + "</span></div>" +
      '<div class="rps-arena">' + buildSlot(me) +
      '<div class="rps-vs"><span>VS</span><small>第 ' + r.round + " 局" + (sc.d ? " · 平 " + sc.d : "") + "</small></div>" +
      buildSlot(other) + "</div>" +
      resultLine +
      '<div class="rps-btns">' + buttons + "</div>" +
      afterBtns +
      (!Store.isLoggedIn() ? '<p class="pl-local-tip">本机轮流点也能玩；连接上方同步口令后两台手机异地实时出拳更刺激。</p>' : "") +
      "</div>";
  }

  function rpsPick(k) {
    const r = Store.d.rps;
    const me = mySide();
    if (!r || r[me + "Pick"] !== -1 || r.settledRound === r.round) return;
    r[me + "Pick"] = k;
    r.seq = (r.seq || 0) + 1;
    const settled = settleRpsIfReady();
    Store.saveNow().catch(() => {});
    if (window.SoundFx) { SoundFx.play("pop"); SoundFx.buzz(12); }
    render();
    if (settled || r.settledRound === r.round) celebrateRpsOnce();
  }

  function rpsNext() {
    const r = Store.d.rps;
    r.round = (r.round || 1) + 1;
    r.aPick = -1;
    r.bPick = -1;
    r.seq = (r.seq || 0) + 1;
    Store.saveNow().catch(() => {});
    if (window.SoundFx) SoundFx.play("flip");
    render();
  }

  /* ================= 3. 真心话大冒险（二选一 + 尺度 + 计时器） ================= */
  let tdMode = "mix"; // mix / truth / dare / intimate
  let tdTurn = "a";   // 本轮谁做（首次默认取 mySide）
  let tdTurnInited = false;
  let candidates = null; // [{type, text}]
  let chosen = null;     // {type, text}
  let punishLabel = "";  // 猜拳输家惩罚标记

  let timerTotal = 30;
  let timerLeft = 30;
  let timerAuto = false;
  let timerRunning = false;
  let timerTickAt = 0;
  let timerInt = null;

  const CIRC = 2 * Math.PI * 52;

  function suggestSeconds(text) {
    const s = String(text || "");
    const m = s.match(/(\d+)\s*秒/);
    if (m) return Math.max(5, Math.min(120, Number(m[1])));
    const m2 = s.match(/(\d+)\s*分钟/);
    if (m2) return Math.max(10, Math.min(120, Number(m2[1]) * 60));
    if (/两分钟|2 分钟/.test(s)) return 120;
    if (/一分钟|一分钟|60 秒/.test(s)) return 60;
    if (/半分钟/.test(s)) return 30;
    if (/对视|吻|亲|抱|贴/.test(s)) return 20;
    return 0; // 非计时类题目默认不启秒表，但用户仍可手动开
  }

  function heatHtmlRow(scope) {
    const cur = (window.HeatUtil && HeatUtil.current()) || "sweet";
    return '<div class="heat-row" data-heat-scope="' + (scope || "td") + '">' +
      (DATA.heatLevels || []).map(h =>
        '<button type="button" class="heat-pill heat-' + h.k + (cur === h.k ? " is-active" : "") + '" data-pact="heat" data-level="' + h.k + '" title="' + esc(h.desc) + '">' +
        h.emoji + " " + h.name + "</button>"
      ).join("") +
      "</div>";
  }

  function tdHtml() {
    const cur = HeatUtil.current();
    const lvlObj = (DATA.heatLevels || []).find(x => x.k === cur) || DATA.heatLevels[0];
    if (!tdTurnInited) { tdTurn = mySide(); tdTurnInited = true; }

    const tabs = [["mix", "随机混搭"], ["truth", "真心话"], ["dare", "大冒险"], ["intimate", "亲密"]].map(([k, label]) =>
      '<button type="button" class="td-tab' + (tdMode === k ? " is-active" : "") + '" data-pact="tdMode" data-mode="' + k + '">' + label + "</button>"
    ).join("");

    const turnPill = '<button type="button" class="td-turn" data-pact="tdTurn" title="点一下换人">本轮 <b>' + esc(nameOf(tdTurn)) + '</b> 抽 · 点我换人</button>';

    let body = "";
    if (punishLabel && (candidates || chosen)) {
      body += '<div class="td-punish-banner">😈 惩罚卡挑战：' + esc(punishLabel) + '</div>';
    }

    if (!candidates && !chosen) {
      body += '<div class="td-start-box">' +
        '<div class="td-deck-illu" aria-hidden="true"><span>♡</span><span>?</span><span>♥</span></div>' +
        '<p class="td-start-tip">每次给你 <b>两张候选卡</b> 自己挑——做哪张你说了算。<br>卡片会自动代入你们俩的名字（当前题库：' + esc(lvlObj.name) + "）。" + "</p>" +
        '<button type="button" class="btn btn-primary btn-lg td-draw-btn" data-pact="tdDraw">抽两张给我挑 🎴</button>' +
        "</div>";
    } else if (candidates && !chosen) {
      body += '<p class="td-pick-hint">👇 挑出你想做 / 想答的那一张（另一张就放过它）：</p><div class="td-cand-grid">' +
        candidates.map((c, idx) =>
          '<button type="button" class="td-cand type-' + c.type + '" data-pact="tdChoose" data-idx="' + idx + '">' +
          '<span class="td-c-tag">' + TYPE_LABEL[c.type] + "</span>" +
          '<p class="td-c-text">' + esc(c.text) + "</p>" +
          '<span class="td-c-pick">就选这张 ›</span></button>'
        ).join("") + "</div>" +
        '<div class="pl-foot-row"><button type="button" class="btn btn-ghost btn-mini" data-pact="tdDraw">🔄 这两张都不想要，重抽</button>' +
        '<span class="muted small">跳过不需要解释</span></div>';
    } else if (chosen) {
      const sec = timerTotal || 30;
      const hasTimer = timerAuto;
      const shownLeft = timerLeft;
      const mm = Math.floor(shownLeft / 60), ss = shownLeft % 60;
      const timeTxt = (mm < 10 ? "0" + mm : mm) + ":" + (ss < 10 ? "0" + ss : ss);
      const offset = CIRC * (1 - (sec > 0 ? shownLeft / sec : 0));

      body += '<div class="td-chosen type-' + chosen.type + '">' +
        '<span class="td-c-tag">' + TYPE_LABEL[chosen.type] + '</span>' +
        '<p class="td-chosen-for">给 <b>' + esc(nameOf(tdTurn)) + "</b> 的挑战</p>" +
        '<p class="td-chosen-text">' + esc(chosen.text) + "</p>" +
        "</div>" +
        '<div class="td-timer-box' + (timerRunning ? " is-running" : "") + '">' +
        '<div class="td-ring-wrap">' +
        '<svg viewBox="0 0 120 120" class="td-ring-svg">' +
        '<circle cx="60" cy="60" r="52" fill="none" stroke="rgba(220,140,120,.16)" stroke-width="8"/>' +
        '<circle id="tdTimerArc" cx="60" cy="60" r="52" fill="none" stroke="#e27869" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + CIRC.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" transform="rotate(-90 60 60)"/>' +
        "</svg>" +
        '<div class="td-ring-txt"><span id="tdTimerText">' + timeTxt + "</span><small>" + (timerRunning ? "计时中" : (shownLeft === 0 && sec > 0 ? "时间到" : "挑战计时")) + "</small></div>" +
        "</div>" +
        '<div class="td-timer-side">' +
        '<p class="td-timer-label">' + (hasTimer ? "完成了就可以打卡喂小团子～" : "非限时任务，想做多久做多久；也可加计时挑战") + "</p>" +
        '<div class="td-sec-chips">' + [15, 30, 60, 90].map(s =>
          '<button type="button" class="td-schip' + (timerTotal === s && !timerRunning ? " is-on" : "") + '" data-pact="tdSec" data-sec="' + s + '">' + s + "s</button>"
        ).join("") + "</div>" +
        '<div class="td-timer-btns">' +
        '<button type="button" class="btn btn-primary btn-mini" data-pact="tdTimerToggle">' + (timerRunning ? "暂停" : (shownLeft === 0 ? "再来一次" : "开始计时")) + "</button>" +
        '<button type="button" class="btn btn-ghost btn-mini" data-pact="tdTimerReset">重置</button>' +
        "</div></div></div>" +
        '<div class="pl-foot-row td-chosen-actions">' +
        '<button type="button" class="btn btn-primary" data-pact="tdDone">✅ 完成啦，打卡</button>' +
        '<button type="button" class="btn btn-ghost" data-pact="tdSkip">🙈 跳过这张</button>' +
        '<button type="button" class="btn btn-ghost btn-mini" data-pact="tdDraw">再抽一组</button>' +
        "</div>";
    }

    return '<div class="card td-card" id="tdCard">' +
      '<div class="card-head"><div><p class="eyebrow">Love Daring 同款 · 二选一挑题</p><h3>🎴 今晚玩什么</h3></div>' + turnPill + "</div>" +
      '<div class="td-head-ctrl">' +
      '<div class="heat-ctrl-wrap"><span class="td-ctrl-label">尺度</span>' + heatHtmlRow("td") + "</div>" +
      '<div class="td-tabs">' + tabs + "</div>" +
      '<p class="td-lvl-desc">' + esc(lvlObj.emoji + " " + lvlObj.name + "：") + esc(lvlObj.desc) + " · 三档与飞行棋题库同步</p>" +
      "</div>" +
      body +
      '<div class="td-custom-bar"><button type="button" class="btn btn-soft btn-mini" data-pact="openTasks">✏️ 写我们自己的题目（支持 {我} {TA} 占位）</button></div>' +
      "</div>";
  }

  function drawTd(forcedType, loserWho) {
    stopTimer();
    if (loserWho === "a" || loserWho === "b") {
      tdTurn = loserWho;
      tdTurnInited = true;
    }
    punishLabel = loserWho ? nameOf(loserWho) + " 在猜拳中落败" : "";

    const pickType = () => {
      if (tdMode !== "mix") return tdMode;
      return TASK_TYPES[Math.floor(Math.random() * TASK_TYPES.length)];
    };
    const t1 = forcedType || pickType();
    let t2 = forcedType || pickType();
    if (!forcedType && tdMode === "mix" && t1 === t2) t2 = TASK_TYPES[(TASK_TYPES.indexOf(t1) + 1 + Math.floor(Math.random() * 2)) % 3];

    const drawOne = t => {
      const pool = HeatUtil.pool(t);
      const raw = pool[Math.floor(Math.random() * pool.length)] || "说一件你最喜欢对方的事。";
      return { type: t, text: HeatUtil.personalize(raw, tdTurn) };
    };
    let c1 = drawOne(t1), c2 = drawOne(t2);
    if (c1.text === c2.text) c2 = drawOne(t2 === t1 ? TASK_TYPES[(TASK_TYPES.indexOf(t2) + 1) % 3] : t2);

    candidates = [c1, c2];
    chosen = null;
    if (window.SoundFx) SoundFx.play("flip");
    render();
    setTimeout(() => {
      const el = document.getElementById("tdCard");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }

  function chooseTd(idx) {
    if (!candidates || !candidates[idx]) return;
    chosen = candidates[idx];
    candidates = null;
    stopTimer();
    const auto = suggestSeconds(chosen.text);
    timerAuto = auto > 0;
    timerTotal = auto || 30;
    timerLeft = timerTotal;
    if (window.SoundFx) { SoundFx.play("love"); SoundFx.buzz(15); }
    render();
  }

  function updateTimerDom() {
    const txt = document.getElementById("tdTimerText");
    const arc = document.getElementById("tdTimerArc");
    const box = document.querySelector(".td-timer-box");
    const cap = document.querySelector(".td-ring-txt small");
    if (txt) {
      const mm = Math.floor(timerLeft / 60), ss = timerLeft % 60;
      txt.textContent = (mm < 10 ? "0" + mm : mm) + ":" + (ss < 10 ? "0" + ss : ss);
    }
    if (arc) {
      const total = timerTotal || 30;
      const frac = Math.max(0, Math.min(1, timerLeft / total));
      arc.setAttribute("stroke-dashoffset", (CIRC * (1 - frac)).toFixed(1));
    }
    if (box) box.classList.toggle("is-running", timerRunning);
    if (cap) cap.textContent = timerRunning ? "计时中" : (timerLeft === 0 ? "时间到" : "已暂停");
  }

  function stopTimer() {
    timerRunning = false;
    if (timerInt) { clearInterval(timerInt); timerInt = null; }
  }

  function toggleTimer() {
    if (timerRunning) {
      stopTimer();
      updateTimerDom();
      if (window.SoundFx) SoundFx.play("tap");
      return;
    }
    if (timerLeft <= 0) timerLeft = timerTotal || 30;
    timerRunning = true;
    timerTickAt = Date.now();
    timerInt = setInterval(() => {
      if (!timerRunning) return;
      const now = Date.now();
      const stepSec = (now - timerTickAt) / 1000;
      timerTickAt = now;
      timerLeft = Math.max(0, timerLeft - stepSec);
      // 文本按整秒显示
      const whole = Math.ceil(timerLeft - 1e-6);
      const txt = document.getElementById("tdTimerText");
      if (txt) {
        const mm = Math.floor(Math.max(0, whole) / 60), ss = Math.max(0, whole) % 60;
        txt.textContent = (mm < 10 ? "0" + mm : mm) + ":" + (ss < 10 ? "0" + ss : ss);
      }
      const arc = document.getElementById("tdTimerArc");
      if (arc) arc.setAttribute("stroke-dashoffset", (CIRC * (1 - Math.max(0, timerLeft) / Math.max(1, timerTotal))).toFixed(1));
      if (timerLeft <= 0) {
        timerLeft = 0;
        stopTimer();
        updateTimerDom();
        if (window.SoundFx) { SoundFx.play("chime"); SoundFx.buzz([30, 50, 30]); }
        App.toast("⏰ 时间到！完成得漂亮 🎉");
      }
    }, 100);
    if (window.SoundFx) SoundFx.play("pop");
    render();
  }

  function tdDone() {
    stopTimer();
    const wasPunish = !!punishLabel;
    candidates = null;
    chosen = null;
    punishLabel = "";
    timerAuto = false;
    timerTotal = 30; timerLeft = 30;
    tdTurn = tdTurn === "a" ? "b" : "a"; // 完成后自动换人，轮流玩
    if (window.Pet) {
      if (Pet.reward) Pet.reward(true); else if (Pet.onAction) Pet.onAction();
    }
    if (window.SoundFx) { SoundFx.play("win"); SoundFx.buzz(20); }
    if (window.Connect) Connect.burstHearts(null, window.innerHeight * 0.4, 20);
    render();
    App.toast(wasPunish ? "惩罚顺利过关！小团子也为你鼓掌 👏" : "挑战完成！下一位～小团子也跟着开心 ♥");
  }

  function tdSkip() {
    stopTimer();
    candidates = null;
    chosen = null;
    punishLabel = "";
    timerAuto = false;
    timerTotal = 30; timerLeft = 30;
    tdTurn = tdTurn === "a" ? "b" : "a";
    if (window.SoundFx) SoundFx.play("soft");
    render();
    App.toast("已跳过，不用给任何理由～");
  }

  /* ---------- 自定义题库编辑弹窗（玩乐页与飞行棋共用） ---------- */
  function openTaskEditor() {
    const t = Store.d.tasks || {};
    App.modal({
      eyebrow: "你们专属的题目",
      title: "自定义真心话 / 大冒险 / 亲密任务",
      html:
        '<p class="m-text small" style="margin-bottom:12px">每行一条。写上 <b>{我}</b> 和 <b>{TA}</b> 会在抽卡时自动换成你们俩的名字；自定义题会和当前尺度默认题库一起抽。两台手机都会同步。</p>' +
        '<div class="form-grid">' +
        '<label class="field"><span>真心话</span><textarea class="ta" id="edTaskTruth" rows="4" placeholder="例如：{我} 第一次见 {TA} 是什么感觉？">' + esc(t.truth || "") + "</textarea></label>" +
        '<label class="field"><span>大冒险</span><textarea class="ta" id="edTaskDare" rows="4" placeholder="例如：{我} 给 {TA} 唱一句情歌">' + esc(t.dare || "") + "</textarea></label>" +
        '<label class="field"><span>亲密任务</span><textarea class="ta" id="edTaskIntimate" rows="4" placeholder="例如：抱紧 {TA} 不许松手 20 秒">' + esc(t.intimate || "") + "</textarea></label>" +
        "</div>",
      actions: [
        { label: "取消" },
        { label: "保存题库", primary: true, onClick: () => {
          Store.d.tasks.truth = (document.getElementById("edTaskTruth") || {}).value || "";
          Store.d.tasks.dare = (document.getElementById("edTaskDare") || {}).value || "";
          Store.d.tasks.intimate = (document.getElementById("edTaskIntimate") || {}).value || "";
          Store.save();
          if (window.SoundFx) SoundFx.play("chime");
          App.toast("自定义题库已保存，玩乐页与飞行棋同步生效");
          render();
          if (App.currentView() === "chess") App.refresh("chess");
        } }
      ]
    });
  }

  /* ---------- 总渲染与事件 ---------- */
  function render() {
    const mount = document.getElementById("playMount");
    if (!mount || !Store.d) return;
    // 清理未关掉的计时器文本引用无碍，状态都在闭包里；但若切走页面计时继续走，完成仍提醒
    settleTacitIfReady();
    settleRpsIfReady();
    mount.innerHTML = tacitHtml() + rpsHtml() + tdHtml();
    celebrateTacitOnce(Store.d.tacit);
    celebrateRpsOnce();
  }

  function bind() {
    const mount = document.getElementById("playMount");
    if (!mount) return;
    mount.addEventListener("click", e => {
      const b = e.target.closest("[data-pact]");
      if (!b) return;
      const act = b.getAttribute("data-pact");
      if (act === "tacPick") tacPick(Number(b.getAttribute("data-k")));
      else if (act === "tacGuess") tacGuess(Number(b.getAttribute("data-k")));
      else if (act === "tacNext") tacNext();
      else if (act === "rpsPick") rpsPick(Number(b.getAttribute("data-k")));
      else if (act === "rpsNext") rpsNext();
      else if (act === "rpsPunish") {
        const loser = b.getAttribute("data-loser");
        drawTd("dare", loser);
        App.toast("给输家的惩罚大冒险已抽好 😈");
      } else if (act === "heat") {
        const lvl = b.getAttribute("data-level");
        HeatUtil.set(lvl, () => render());
      } else if (act === "tdMode") {
        tdMode = b.getAttribute("data-mode") || "mix";
        if (window.SoundFx) SoundFx.play("tap");
        render();
      } else if (act === "tdTurn") {
        tdTurn = tdTurn === "a" ? "b" : "a";
        tdTurnInited = true;
        candidates = null; chosen = null; punishLabel = "";
        render();
      } else if (act === "tdDraw") drawTd();
      else if (act === "tdChoose") chooseTd(Number(b.getAttribute("data-idx")));
      else if (act === "tdSec") {
        stopTimer();
        timerTotal = Number(b.getAttribute("data-sec")) || 30;
        timerLeft = timerTotal;
        render();
      } else if (act === "tdTimerToggle") toggleTimer();
      else if (act === "tdTimerReset") {
        stopTimer();
        timerLeft = timerTotal || 30;
        render();
      } else if (act === "tdDone") tdDone();
      else if (act === "tdSkip") tdSkip();
      else if (act === "openTasks") openTaskEditor();
    });

    window.addEventListener("weweb:applied", () => {
      if (App.currentView() === "box") render();
      else {
        // 不在玩乐页时，默契题和猜拳若已齐也可静默结算
        settleTacitIfReady();
        settleRpsIfReady();
      }
    });
  }

  let inited = false;
  function init() {
    if (inited) return;
    inited = true;
    bind();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.Play = {
    init,
    render,
    openTaskEditor,
    drawTd,
    _test: { beats, suggestSeconds }
  };
})();
