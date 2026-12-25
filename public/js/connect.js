/* ============================================================
   「TA 此刻」陪伴连接层（首页卡片 + 全局信号浮窗 + 在线心跳 + 想念计数）
   借鉴：Gottman 情感邀约（bids for connection）与回应对应、
        Warmth「今天 TA 想了你几次」、Agapi「Pokes / Thumb kiss」
   ============================================================ */
window.CareUtil = (function () {
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function fmt(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }

  // 计算某条重要日子下一次发生的 Date（含今天）与距离今天的天数
  function nextOccurrence(c, baseDate) {
    if (!c || !c.date) return null;
    const parts = String(c.date).split("-").map(Number);
    if (parts.length !== 3 || !parts[0]) return null;
    const y = parts[0], m = parts[1], day = parts[2];
    const base = baseDate || new Date();
    const today0 = new Date(base.getFullYear(), base.getMonth(), base.getDate());

    function dateInYear(yr) {
      const lastDay = new Date(yr, m, 0).getDate();
      return new Date(yr, m - 1, Math.min(day, lastDay));
    }

    let next = null;
    if (c.repeat === "yearly") {
      next = dateInYear(today0.getFullYear());
      if (next.getTime() < today0.getTime()) next = dateInYear(today0.getFullYear() + 1);
    } else if (c.repeat === "monthly") {
      next = dateInYear(today0.getFullYear() + (today0.getMonth() === 11 ? 1 : 0));
      // 先取本月
      const curLast = new Date(today0.getFullYear(), today0.getMonth() + 1, 0).getDate();
      next = new Date(today0.getFullYear(), today0.getMonth(), Math.min(day, curLast));
      if (next.getTime() < today0.getTime()) {
        const ny = today0.getMonth() === 11 ? today0.getFullYear() + 1 : today0.getFullYear();
        const nm = (today0.getMonth() + 1) % 12;
        const nextLast = new Date(ny, nm + 1, 0).getDate();
        next = new Date(ny, nm, Math.min(day, nextLast));
      }
    } else {
      next = new Date(y, m - 1, day);
      if (next.getTime() < today0.getTime()) return { date: next, dateStr: fmt(next), daysLeft: Math.round((next - today0) / 86400000), past: true };
    }
    const daysLeft = Math.round((next - today0) / 86400000);
    return { date: next, dateStr: fmt(next), daysLeft: daysLeft, past: false };
  }

  return { nextOccurrence, fmtDayLocal: fmt };
})();

window.Connect = (function () {
  const SIGNAL_META = {
    hug:     { emoji: "🫂", label: "想要抱抱", sub: "想钻进你怀里充会儿电", btn: "🫂 回抱一下", replyText: "TA 回抱了你", short: "回抱了你", gesture: "hug" },
    comfort: { emoji: "🥺", label: "求哄哄", sub: "今天想要你哄哄我", btn: "💗 摸摸头哄哄", replyText: "TA 温柔地哄了你", short: "哄了你", gesture: "pat" },
    talk:    { emoji: "☕", label: "忙完陪我聊会", sub: "等你有空了，陪我说说话", btn: "☕ 忙完就来找你", replyText: "TA 说忙完就来陪你", short: "说忙完就来", gesture: "heart" },
    tired:   { emoji: "☔", label: "今天有点累", sub: "今天电量只剩 10%，求一句鼓励", btn: "🌙 辛苦啦，抱一下", replyText: "TA 给你充了电", short: "给你充电了", gesture: "hug" }
  };
  const K_POP = "weweb.conn.popShown";
  const K_RPOP = "weweb.conn.replyPop";
  const K_READ = "weweb.conn.readIds";

  let meInit = "a";
  let popTimer = null;
  let lastPresenceSent = 0;
  let bootSignalIds = null;

  function readArr(key) {
    try { const a = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function writeArr(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr.slice(-200))); } catch (e) {}
  }
  function pushUnique(key, id) {
    const arr = readArr(key).filter(x => x !== id);
    arr.push(id);
    writeArr(key, arr);
  }

  function mySide() {
    try { return (window.App && App.mySide) ? App.mySide() : (localStorage.getItem("weweb.chess.side") === "b" ? "b" : "a"); }
    catch (e) { return meInit || "a"; }
  }

  function nameOf(who) {
    const p = (window.Store && Store.d && Store.d.profile) || {};
    return who === "b" ? (p.bName || "TA") : (p.aName || "我");
  }

  function uid(prefix) {
    return String(prefix || "x") + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  /* ---------- 本地爱心飘散 ---------- */
  function burstHearts(x, y, count, glyphs) {
    const layer = document.createElement("div");
    layer.className = "love-burst-layer";
    const icons = glyphs || ["💗", "🤍", "💕", "🧡", "💛"];
    for (let i = 0; i < (count || 14); i++) {
      const s = document.createElement("span");
      s.className = "love-burst-item";
      s.textContent = icons[i % icons.length];
      s.style.left = Math.min(94, Math.max(4, (x == null ? window.innerWidth / 2 : x) / Math.max(1, window.innerWidth) * 100 + (Math.random() * 24 - 12))) + "%";
      s.style.fontSize = (18 + Math.random() * 16) + "px";
      s.style.animationDelay = (Math.random() * 0.25) + "s";
      s.style.setProperty("--drift", (Math.random() * 140 - 70) + "px");
      layer.appendChild(s);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 2600);
  }

  /* ---------- 在线心跳 ---------- */
  function pushPresence(force) {
    if (!Store.isLoggedIn() || document.hidden) return;
    const now = Date.now();
    if (!force && now - lastPresenceSent < 38000) return;
    lastPresenceSent = now;
    try {
      const me = mySide();
      const p = Store.d.presence || { a: 0, b: 0 };
      Store.d.presence = Object.assign({}, p, { [me]: now });
      Store.save();
    } catch (e) {}
  }

  function fmtAgo(ts) {
    const diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return "刚刚";
    if (diff < 3600000) return Math.floor(diff / 60000) + " 分钟前";
    if (diff < 86400000) return Math.floor(diff / 3600000) + " 小时前";
    const d = new Date(ts);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }

  function presenceInfo() {
    const me = mySide(), other = me === "a" ? "b" : "a";
    if (!Store.isLoggedIn()) {
      return { cls: "off", text: "连接同步后，这里会亮着 TA 的动静", sub: "" };
    }
    const at = (Store.d.presence && Store.d.presence[other]) || 0;
    if (at && Date.now() - at < 90000) {
      return { cls: "on", text: nameOf(other) + " 正在小窝里", sub: "此刻在线 · 可以给他/她发个小心思" };
    }
    if (at) {
      return { cls: "away", text: fmtAgo(at) + "来看过你", sub: nameOf(other) + " 最近来过小窝" };
    }
    return { cls: "away", text: "等 TA 上线", sub: "让 TA 也在首页选好「我是谁」，在线状态就会亮" };
  }

  /* ---------- 想念计数 ---------- */
  function missCounts() {
    const me = mySide();
    const today = App.today();
    const list = (Store.d.misses || []).filter(m => App.dayStr(new Date(m.ts)) === today);
    const mine = list.filter(m => m.from === me);
    const theirs = list.filter(m => m.from !== me).sort((a, b) => b.ts - a.ts);
    return { mine: mine.length, theirs: theirs.length, lastTheirs: theirs.slice(0, 3).map(m => App.fmtTime(m.ts)) };
  }

  function sendMiss(ev) {
    const now = Date.now();
    Store.d.misses = (Store.d.misses || []).concat([{ id: uid("m"), from: mySide(), ts: now, updatedAt: now }]).slice(-300);
    Store.save();
    if (window.SoundFx) { SoundFx.play("kiss"); SoundFx.buzz(14); }
    const btn = App.$("#btnMissNow");
    if (btn) {
      const r = btn.getBoundingClientRect();
      burstHearts(ev && ev.clientX ? ev.clientX : r.left + r.width / 2, r.top, 8, ["💗", "💕", "🤍"]);
      btn.classList.remove("is-pop");
      void btn.offsetWidth;
      btn.classList.add("is-pop");
    }
    paintMiss();
    App.toast("把一次想念送给 TA 了 ♥");
  }

  /* ---------- 小心思信号收发 ---------- */
  function sendSignal(kind) {
    if (!SIGNAL_META[kind]) return;
    const now = Date.now();
    const item = { id: uid("sg"), kind: kind, from: mySide(), reply: "", replyAt: 0, ts: now, updatedAt: now };
    Store.d.signals = (Store.d.signals || []).concat([item]).slice(-100);
    // 本机自己发的不需要再弹「收到信号」浮窗
    pushUnique(K_POP, item.id);
    pushUnique(K_READ, item.id);
    Store.saveNow().catch(() => {});
    if (window.SoundFx) { SoundFx.play("love"); SoundFx.buzz([12, 40, 12]); }
    App.toast("小心思已飞向 TA，等 TA 接住 ♥");
    paint();
    checkIncoming();
  }

  function replySignal(id, replyKind, ev) {
    const list = Store.d.signals || [];
    const s = list.find(x => x.id === id);
    if (!s || s.reply === replyKind) {
      closeSignalPop();
      return;
    }
    const now = Date.now();
    s.reply = replyKind;
    s.replyAt = now;
    s.updatedAt = now;
    pushUnique(K_READ, id);
    Store.saveNow().catch(() => {});

    if (window.SoundFx) { SoundFx.play("love"); SoundFx.buzz([15, 30, 15]); }
    burstHearts(ev && ev.clientX, ev && ev.clientY, 18, ["💗", "🫂", "💕", "🧡"]);

    const who = mySide();
    if (App.currentView() === "home" && window.Stage3D) {
      const g = replyKind === "hug" ? "hug" : (replyKind === "pat" ? "pat" : "heart");
      setTimeout(() => {
        try { Stage3D.petCoupleGesture(g, who); } catch (e) {}
      }, 180);
    }
    closeSignalPop();
    paint();
    App.toast("已回应 TA，这份心意会同步过去 ♥");
  }

  function dismissSignalPop(id) {
    if (id) pushUnique(K_READ, id);
    closeSignalPop();
    updateUnreadBadge();
  }

  function closeSignalPop() {
    const pop = document.getElementById("signalPop");
    if (pop) {
      pop.classList.remove("is-in");
      clearTimeout(popTimer);
      setTimeout(() => { pop.hidden = true; }, 240);
    }
  }

  function showSignalPop(html, onBind) {
    const modalEl = document.getElementById("modal");
    if (modalEl && !modalEl.hidden) return false; // 正在看弹窗时不盖上去，下轮再弹
    let pop = document.getElementById("signalPop");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "signalPop";
      pop.className = "signal-pop";
      pop.hidden = true;
      document.body.appendChild(pop);
    }
    pop.innerHTML = html;
    pop.hidden = false;
    if (typeof onBind === "function") onBind(pop);
    requestAnimationFrame(() => pop.classList.add("is-in"));
    clearTimeout(popTimer);
    popTimer = setTimeout(() => {
      pop.classList.remove("is-in");
      setTimeout(() => { pop.hidden = true; }, 240);
    }, 18000);
    return true;
  }

  function checkIncoming() {
    if (!Store.d || !Array.isArray(Store.d.signals)) return;
    const me = mySide();
    const now = Date.now();
    const popShown = readArr(K_POP);

    // 1) 对方发来的新信号：弹浮窗提醒（10 分钟内的才弹，避免几天后打开轰炸）
    const incoming = Store.d.signals
      .filter(s => s.from !== me && now - s.ts < 10 * 60 * 1000)
      .sort((a, b) => a.ts - b.ts);

    for (const s of incoming) {
      if (popShown.indexOf(s.id) !== -1) continue;
      const meta = SIGNAL_META[s.kind] || SIGNAL_META.hug;
      const ok = showSignalPop(
        '<button type="button" class="sp-close" data-sp-close="1" aria-label="关闭">×</button>' +
        '<div class="sp-head"><span class="sp-emoji">' + meta.emoji + '</span>' +
        '<div><p class="sp-from">' + App.esc(nameOf(s.from)) + " 发来一个小信号</p>" +
        '<p class="sp-title">' + App.esc(meta.label) + '</p></div></div>' +
        '<p class="sp-sub">' + App.esc(meta.sub) + "</p>" +
        '<div class="sp-acts">' +
        '<button type="button" class="btn btn-primary sp-reply" data-sp-reply="' + App.esc(s.reply || "hug") + '">' + App.esc(meta.btn) + "</button>" +
        '<button type="button" class="btn btn-soft" data-sp-reply="love">❤️ 我在呢</button>' +
        "</div>",
        pop => {
          pop.querySelectorAll("[data-sp-reply]").forEach(b => {
            b.onclick = e => replySignal(s.id, b.getAttribute("data-sp-reply") === "love" ? "love" : "hug", e);
          });
          pop.querySelector("[data-sp-close]").onclick = () => dismissSignalPop(s.id);
        }
      );
      if (ok) {
        pushUnique(K_POP, s.id);
        // 弹出了浮窗时轻柔播放提示音（若已解锁音效）
        if (window.SoundFx) SoundFx.play("chime");
        break; // 一次只弹最新未处理的一条里最早那条，其余留在未读红点
      } else {
        break;
      }
    }

    // 2) 我发出的信号被 TA 回应了：播放「TA 接住了你」（只取最新一条未通知的回应展示）
    const replyMap = readArr(K_RPOP);
    const newReplies = Store.d.signals
      .filter(s => s.from === me && s.reply && s.replyAt && replyMap.indexOf(s.id + ":" + s.replyAt) === -1)
      .sort((a, b) => b.replyAt - a.replyAt);
    if (newReplies.length) {
      const s = newReplies[0];
      // 把同批其他回应也先标记已通知，避免下轮连续轰炸
      newReplies.forEach(x => pushUnique(K_RPOP, x.id + ":" + x.replyAt));
      const label = s.reply === "love" ? "TA 说「我在呢」" :
        s.reply === "hug" ? (SIGNAL_META[s.kind] ? SIGNAL_META[s.kind].short : "TA 回抱了你") : "TA 回应了你";
      const ok = showSignalPop(
        '<button type="button" class="sp-close" data-sp-close="1" aria-label="关闭">×</button>' +
        '<div class="sp-head sp-head-love"><span class="sp-emoji">💌</span>' +
        '<div><p class="sp-from">' + App.esc(nameOf(me === "a" ? "b" : "a")) + " 接住了你的小心思</p>" +
        '<p class="sp-title">' + App.esc(label) + "</p></div></div>" +
        '<p class="sp-sub">你们刚刚互相接住了彼此的爱意 ♥</p>',
        pop => { pop.querySelector("[data-sp-close]").onclick = () => closeSignalPop(); }
      );
      if (ok) {
        if (window.SoundFx) { SoundFx.play("love"); SoundFx.buzz(18); }
        burstHearts(null, window.innerHeight * 0.2, 16, ["💌", "💗", "💕", "✨"]);
        if (App.currentView() === "home" && window.Stage3D) {
          const otherWho = me === "a" ? "b" : "a";
          const g = (SIGNAL_META[s.kind] && SIGNAL_META[s.kind].gesture) || "hug";
          setTimeout(() => { try { Stage3D.petCoupleGesture(g, otherWho); } catch (e) {} }, 300);
        }
      }
    }

    updateUnreadBadge();
  }

  function unreadIncoming() {
    const me = mySide();
    const readIds = readArr(K_READ);
    return (Store.d.signals || []).filter(s => s.from !== me && readIds.indexOf(s.id) === -1);
  }

  function updateUnreadBadge() {
    const n = unreadIncoming().length;
    document.body.classList.toggle("has-conn-unread", n > 0);
  }

  /* ---------- 页面渲染 ---------- */
  function paintMiss() {
    const box = App.$("#connMissStats");
    if (!box) return;
    const m = missCounts();
    const tail = m.theirs > 0
      ? ("TA 最近想你：" + m.lastTheirs.join(" · "))
      : (m.mine > 0 ? "TA 打开小窝就能看到你的心意 ♥" : "想 TA 了就点右边，TA 手机会亮一下 ♥");
    box.innerHTML =
      '<div class="cn-miss-line"><span class="cn-miss-big">' + m.theirs + '</span><span class="cn-miss-unit">次</span>' +
      '<span class="cn-miss-who">今天 <b>' + App.esc(nameOf(mySide() === "a" ? "b" : "a")) + "</b> 想了你</span></div>" +
      '<p class="cn-miss-sub">今天你向 TA 递了 <b>' + m.mine + '</b> 次想念 · ' + App.esc(tail) + "</p>";
  }

  function paint() {
    const card = App.$("#connCard");
    if (!card || !Store.d) return;
    const me = mySide(), other = me === "a" ? "b" : "a";
    const p = Store.d.profile;

    // 身份切换 chips
    const whoA = App.$("#connWhoA"), whoB = App.$("#connWhoB");
    if (whoA && whoB) {
      whoA.textContent = p.aName || "我";
      whoB.textContent = p.bName || "TA";
      whoA.classList.toggle("is-active", me === "a");
      whoB.classList.toggle("is-active", me === "b");
    }

    // 在线状态
    const pres = presenceInfo();
    const pill = App.$("#connPresPill");
    if (pill) {
      pill.className = "cn-pres-pill is-" + pres.cls;
      pill.innerHTML = '<span class="cn-dot"></span><span>' + App.esc(pres.text) + "</span>";
    }
    const sub = App.$("#connPresSub");
    if (sub) sub.textContent = pres.sub || (p.meetDate ? "见面倒计时：" + (App.dayDiff(App.today(), p.meetDate) >= 0 ? App.dayDiff(App.today(), p.meetDate) + " 天" : "已见面啦") : pres.text);

    // 想念计数
    paintMiss();

    // 信号按钮标签
    App.$$("[data-cact='signal']", card).forEach(btn => {
      const k = btn.getAttribute("data-kind");
      const m = SIGNAL_META[k];
      if (m) {
        btn.querySelector(".cn-sig-emoji").textContent = m.emoji;
        btn.querySelector(".cn-sig-label").textContent = m.label;
      }
    });

    // 最近一条我发出的信号 + 最新一条 TA 发给我的信号（各自一条，简洁状态条）
    const sigs = (Store.d.signals || []).slice().sort((a, b) => b.ts - a.ts);
    const myLast = sigs.find(s => s.from === me);
    const taLast = sigs.find(s => s.from === other);
    const recentEl = App.$("#connRecent");
    if (recentEl) {
      let rows = "";
      if (taLast) {
        const m = SIGNAL_META[taLast.kind] || SIGNAL_META.hug;
        const readIds = readArr(K_READ);
        const isUnread = readIds.indexOf(taLast.id) === -1;
        rows += '<div class="cn-recent-row" data-ta-sig="' + App.esc(taLast.id) + '">' +
          '<span class="cn-recent-ico">' + m.emoji + '</span>' +
          '<span class="cn-recent-main"><b>' + App.esc(nameOf(other)) + '</b> 发来「' + App.esc(m.label) + '」<small>' + App.fmtTime(taLast.ts) + (taLast.reply ? ' · 已回应' : '') + '</small></span>' +
          '<button type="button" class="btn btn-mini ' + (taLast.reply ? 'btn-ghost' : 'btn-primary') + '" data-cact="openSig" data-id="' + App.esc(taLast.id) + '">' +
          (taLast.reply ? "再看看" : "去接住") + "</button>" +
          (isUnread ? '<span class="cn-new-dot"></span>' : "") +
          "</div>";
      }
      if (myLast) {
        const m = SIGNAL_META[myLast.kind] || SIGNAL_META.hug;
        const st = myLast.reply
          ? (myLast.reply === "love" ? "TA 回了「我在呢」♥" : m.short)
          : "已送达 · 等 TA 接住";
        rows += '<div class="cn-recent-row is-mine">' +
          '<span class="cn-recent-ico">' + (myLast.reply ? "💌" : "🕊️") + '</span>' +
          '<span class="cn-recent-main">你发出的「' + App.esc(m.label) + '」<small>' + App.fmtTime(myLast.ts) + "</small></span>" +
          '<span class="cn-status-chip' + (myLast.reply ? " is-ok" : "") + '">' + App.esc(st) + "</span>" +
          "</div>";
      }
      if (!rows) rows = '<p class="cn-empty-tip">点上面任意一个小信号发过去——TA 的手机会弹出温柔提醒，一键回抱你。</p>';
      recentEl.innerHTML = rows;
    }

    // 即将到来的重要日子（7 天内），直接挂在首页提醒
    const hint = App.$("#connCareHint");
    if (hint && window.CareUtil) {
      const upcoming = (Store.d.careDates || [])
        .map(c => ({ c: c, occ: CareUtil.nextOccurrence(c) }))
        .filter(x => x.occ && !x.occ.past && x.occ.daysLeft >= 0 && x.occ.daysLeft <= 7)
        .sort((a, b) => a.occ.daysLeft - b.occ.daysLeft);
      if (upcoming.length) {
        const top = upcoming[0];
        const catIco = { love: "💍", birthday: "🎂", care: "🌸", event: "📝" }[top.c.cat] || "📅";
        const dayTxt = top.occ.daysLeft === 0 ? "就是今天" : "还有 " + top.occ.daysLeft + " 天";
        hint.hidden = false;
        hint.innerHTML = '<button type="button" class="cn-care-strip" data-cact="goWish">' +
          '<span class="cn-care-ico">' + catIco + '</span>' +
          '<span class="cn-care-text"><b>' + App.esc(top.c.title) + "</b> · " + App.esc(dayTxt) +
          (top.c.tip ? '<small>' + App.esc(top.c.tip) + "</small>" : "") + "</span>" +
          '<span class="cn-care-arrow">›</span></button>';
      } else {
        hint.hidden = true;
        hint.innerHTML = "";
      }
    }

    updateUnreadBadge();
  }

  function openSignalModal(id) {
    const s = (Store.d.signals || []).find(x => x.id === id);
    if (!s) return;
    pushUnique(K_READ, id);
    updateUnreadBadge();
    const meta = SIGNAL_META[s.kind] || SIGNAL_META.hug;
    const fromName = nameOf(s.from);
    const acts = [];
    if (s.from !== mySide() && !s.reply) {
      acts.push({ label: meta.btn, primary: true, onClick: () => replySignal(s.id, "hug") });
      acts.push({ label: "❤️ 我在呢", onClick: () => replySignal(s.id, "love") });
    }
    acts.push({ label: "好", primary: s.from !== mySide() && !s.reply });
    App.modal({
      eyebrow: App.fmtDayWeek(App.dayStr(new Date(s.ts))) + " " + App.fmtTime(s.ts),
      big: meta.emoji,
      title: fromName + "：" + meta.label,
      text: s.reply
        ? "这个信号已经被温柔接住啦。" + (s.reply === "love" ? "对方回了你一句「我在呢」♥" : "对方回应了你一个拥抱。")
        : meta.sub + "。" + (s.from !== mySide() ? "给 TA 递个回应吧：" : "发出去的信号正在飞向 TA，稍等片刻就能收到回应。"),
      actions: acts
    });
    paint();
  }

  function bind() {
    const card = App.$("#connCard");
    if (card) {
      card.addEventListener("click", e => {
        const btn = e.target.closest("[data-cact]");
        if (!btn) return;
        const act = btn.getAttribute("data-cact");
        if (act === "signal") sendSignal(btn.getAttribute("data-kind"));
        else if (act === "miss") sendMiss(e);
        else if (act === "who") {
          const w = btn.getAttribute("data-who");
          if (w && window.App && App.setMySide) {
            App.setMySide(w);
            meInit = w;
            pushPresence(true);
            if (window.SoundFx) SoundFx.play("pop");
            paint();
            App.toast("这台手机设为「" + nameOf(w) + "」，棋局身份也同步好了");
          }
        } else if (act === "openSig") {
          openSignalModal(btn.getAttribute("data-id"));
        } else if (act === "goWish") {
          App.navigate("wish");
        }
      });
    }

    window.addEventListener("weweb:applied", () => {
      // 若当前正在页面其他地方输入，connect 卡片本身没有输入框，局部刷新永远安全
      paint();
      checkIncoming();
      if (Store.isLoggedIn()) pushPresence(false);
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) { pushPresence(false); checkIncoming(); }
    });
    window.addEventListener("online", () => pushPresence(true));

    setInterval(() => pushPresence(false), 20000);

    // 首次进入时已有同步 token 的，主动发一次心跳
    setTimeout(() => pushPresence(true), 1500);
  }

  let inited = false;
  function init() {
    if (inited) return;
    inited = true;
    bootSignalIds = new Set((Store.d && Store.d.signals ? Store.d.signals : []).map(s => s.id));
    // 启动时本机已存在的回应标记为已通知，之后新出现的 replyAt 一律提示
    (Store.d && Store.d.signals || []).forEach(s => {
      pushUnique(K_POP, s.id);
      if (s.reply && s.replyAt) pushUnique(K_RPOP, s.id + ":" + s.replyAt);
    });
    bind();
    paint();
    setTimeout(() => checkIncoming(), 2500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return {
    init,
    render: paint,
    checkIncoming,
    burstHearts,
    pushPresence,
    _test: { SIGNAL_META, missCounts, presenceInfo }
  };
})();
