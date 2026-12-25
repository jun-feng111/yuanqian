/* ============================================================
   一起养的宠物 + 双人隔空小动作（3D 场景与 2D 降级双支持）
   保留对外接口：init / paint / onAction
   ============================================================ */
window.Pet = (function () {
  const SKINS = [
    { key: "cream", name: "奶油白" },
    { key: "peach", name: "蜜桃粉" },
    { key: "mint",  name: "薄荷绿" },
    { key: "cocoa", name: "奶咖棕" },
    { key: "lilac", name: "香芋紫" }
  ];
  const GESTURE_LABEL = {
    hug: "隔空抱抱", kiss: "隔空亲亲", pat: "隔空摸摸头",
    heart: "隔空比心", spin: "开心转圈", tickle: "挠挠痒"
  };
  const GESTURE_HEART_COLORS = {
    hug: ["#f29aa4", "#e46d7e", "#ffc2cc"],
    kiss: ["#e05b72", "#ff96a8", "#f7c8d0"],
    pat: ["#f3a7b8", "#f6d186", "#ffd9e2"],
    heart: ["#e8556d", "#f58ea1", "#ffc4cf"],
    spin: ["#f29aa4", "#8fb6e8", "#f6c96b", "#8fc9a8"],
    tickle: ["#f4b860", "#f28d9d", "#a8d5ba"]
  };

  let lastGestureId = null;
  let sidePref = "a";
  let bound = false;

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function s3(method, args) {
    if (!window.Stage3D) return;
    try { window.Stage3D[method].apply(null, args || []); } catch (e) {}
  }

  function currentMySide() {
    try {
      const v = localStorage.getItem("weweb.chess.side");
      return (v === "a" || v === "b") ? v : sidePref;
    } catch (e) { return sidePref; }
  }

  function senderName(who) {
    const p = (Store.d && Store.d.profile) || {};
    return who === "b" ? (p.bName || "TA") : (p.aName || "我");
  }

  function nextPetSeq() {
    const pet = Store.d.pet || (Store.d.pet = {});
    pet.petSeq = (Number(pet.petSeq) || 0) + 1;
    return pet.petSeq;
  }

  function fedLevel() {
    const pd = Store.d.pet.fedDate;
    if (!pd) return 45;
    const days = App.dayDiff(pd, App.today());
    if (days === null) return 45;
    if (days <= 0) return 100;
    return clamp(100 - days * 12, 8, 100);
  }

  function moodLevel() {
    const active = {};
    Store.d.entries.forEach(e => {
      const d = App.dayDiff(e.date, App.today());
      if (d !== null && d >= 0 && d < 7) active[e.date] = 1;
    });
    const days = Object.keys(active).length;
    let v = 52 + days * 7;
    if (Store.d.box.doneDates.indexOf(App.today()) > -1) v += 8;
    if (Store.d.pet.fedDate === App.today()) v += 6;
    return clamp(v, 20, 100);
  }

  function pulse() {
    const pet = App.$("#pet");
    if (!pet || !pet.animate) return;
    pet.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.16) translateY(-6px)" }, { transform: "scale(1)" }],
      { duration: 520, easing: "cubic-bezier(.2,.9,.3,1)" }
    );
  }

  /* 全屏飘起一小片爱心（哪怕正在写日记、看时光轴也能立刻收到 TA 的心意） */
  function spawnDomHearts(kind) {
    const colors = GESTURE_HEART_COLORS[kind] || GESTURE_HEART_COLORS.hug;
    const layer = document.createElement("div");
    layer.className = "love-burst-layer";
    layer.setAttribute("aria-hidden", "true");
    const glyphs = ["♥", "♥", "♡", "✦"];
    for (let i = 0; i < 18; i++) {
      const s = document.createElement("span");
      s.className = "love-burst-item";
      s.textContent = glyphs[i % glyphs.length];
      const left = 18 + Math.random() * 64;
      const size = 16 + Math.random() * 22;
      const delay = Math.random() * 0.45;
      const drift = (Math.random() - 0.5) * 140;
      s.style.left = left + "vw";
      s.style.fontSize = size + "px";
      s.style.color = colors[i % colors.length];
      s.style.animationDelay = delay + "s";
      s.style.setProperty("--drift", drift.toFixed(0) + "px");
      layer.appendChild(s);
    }
    document.body.appendChild(layer);
    setTimeout(() => { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2600);
  }

  function ensurePet3D() {
    const mount = App.$("#pet3dMount");
    const stage = App.$("#petStage");
    if (!mount || !stage) return;
    s3("ensurePet", [mount]);
    if (mount.classList.contains("is-3d-ready")) {
      stage.classList.add("has-3d");
      mount.classList.remove("use-2d-fallback");
    } else if (mount.classList.contains("use-2d-fallback")) {
      stage.classList.remove("has-3d");
    }
  }

  function paintSkinUI() {
    const wrap = App.$("#petSkinPicker");
    if (!wrap) return;
    const cur = Store.d.pet.skin || "cream";
    App.$$("[data-skin]", wrap).forEach(b => {
      b.classList.toggle("is-on", b.dataset.skin === cur);
      b.setAttribute("aria-pressed", b.dataset.skin === cur ? "true" : "false");
    });
  }

  function paint() {
    ensurePet3D();
    const pet = Store.d.pet || (Store.d.pet = {});
    if (pet.gesture && pet.gesture.id && lastGestureId === null) {
      lastGestureId = pet.gesture.id; // 页面初次加载不补播旧动作
    }
    const nameEl = App.$("#petName");
    if (nameEl) nameEl.textContent = Store.d.profile.petName || "小团子";

    const lvEl = App.$("#petLv");
    if (lvEl) lvEl.textContent = "Lv." + (1 + Math.floor((pet.feedCount || 0) / 3));

    const fed = fedLevel();
    const mood = moodLevel();
    const barFed = App.$("#barFed"), barMood = App.$("#barMood");
    if (barFed) barFed.style.width = fed + "%";
    if (barMood) barMood.style.width = mood + "%";

    const el = App.$("#pet");
    if (el) {
      el.dataset.mood = mood >= 75 ? "great" : mood >= 45 ? "happy" : "sad";
    }

    const btn = App.$("#btnFeed");
    if (btn) {
      const fedToday = pet.fedDate === App.today();
      btn.disabled = fedToday;
      btn.textContent = fedToday ? "今天喂过了" : "喂一口";
    }

    paintSkinUI();
    s3("setPetSkin", [pet.skin || "cream"]);
    s3("setPetMood", [mood]);
    s3("setPetNames", [Store.d.profile.aName || "我", Store.d.profile.bName || "TA"]);
  }

  function feed() {
    const pet = Store.d.pet;
    if (pet.fedDate === App.today()) {
      App.toast("它今天已经吃饱啦，明天再来");
      return;
    }
    pet.fedDate = App.today();
    pet.feedCount = (pet.feedCount || 0) + 1;
    nextPetSeq();
    Store.save();
    paint();
    pulse();
    s3("petAction", ["feed"]);
    if (!document.getElementById("petStage") || !document.getElementById("petStage").classList.contains("has-3d")) {
      App.toast("它吃饱了");
    } else {
      App.toast("喂了一颗甜甜草莓");
    }
  }

  /* 任务/挑战完成奖励喂养：不受每日一次限制，真正累计 feedCount 升级并同步另一半 */
  function reward(silentToast) {
    const pet = Store.d.pet || (Store.d.pet = {});
    pet.fedDate = App.today();
    pet.feedCount = (pet.feedCount || 0) + 1;
    nextPetSeq();
    Store.save();
    paint();
    pulse();
    s3("petAction", ["feed"]);
    if (!silentToast) App.toast("小团子吃到奖励草莓，成长 +1 ♥");
  }

  function setSkin(skin) {
    if (SKINS.map(s => s.key).indexOf(skin) === -1) return;
    Store.d.pet.skin = skin;
    nextPetSeq();
    Store.saveNow();
    s3("setPetSkin", [skin]);
    s3("petAction", ["petTickle"]);
    paintSkinUI();
    const found = SKINS.find(s => s.key === skin);
    App.toast("换上「" + (found ? found.name : "") + "」新皮肤啦");
  }

  /* 发送双人动作：本机立刻演，云端存 gesture 对方几秒后收到 */
  function sendGesture(kind, opts) {
    opts = opts || {};
    if (!GESTURE_LABEL[kind]) kind = "heart";
    const fromSide = (opts.from === "a" || opts.from === "b") ? opts.from : currentMySide();
    sidePref = fromSide;

    const seq = nextPetSeq();
    const id = (Date.now().toString(36) + Math.random().toString(36).slice(2, 7)).replace(/[^A-Za-z0-9_-]/g, "x");
    Store.d.pet.gesture = {
      id: id, kind: kind, from: fromSide, at: Date.now(), petSeq: seq
    };
    lastGestureId = id;
    Store.saveNow();

    playLocal(kind, fromSide, opts.scene);
    spawnDomHearts(kind);

    if (Store.isLoggedIn() && opts.quiet !== true) {
      const targetName = senderName(fromSide === "a" ? "b" : "a");
      App.toast("已送给 " + targetName + " · 「" + GESTURE_LABEL[kind] + "」");
    }
  }

  function playLocal(kind, fromSide, sceneHint) {
    const names = [Store.d.profile.aName || "我", Store.d.profile.bName || "TA"];
    const onChess = sceneHint ? (sceneHint === "chess") : (App.currentView && App.currentView() === "chess");
    if (onChess && window.Stage3D && Stage3D.hasChess3D && Stage3D.hasChess3D()) {
      s3("chessGesture", [kind, { giver: fromSide, names: names }]);
    } else {
      s3("petCoupleGesture", [kind, fromSide]);
      // 若首页 3D 还没就绪（比如无 WebGL 环境），降级用 2D 宠物跳动
      const stage = App.$("#petStage");
      if (stage && !stage.classList.contains("has-3d")) pulse();
    }
  }

  function handleRemoteSync() {
    const g = Store.d.pet && Store.d.pet.gesture;
    if (!g || !g.id) return;
    if (lastGestureId === null) { lastGestureId = g.id; return; }
    if (g.id === lastGestureId) return;
    lastGestureId = g.id;

    // 超过 60 秒的旧动作不弹提醒（避免断网恢复时补播一堆旧动作）
    const age = Date.now() - Number(g.at || 0);
    if (age > 60000 || age < -120000) return;

    const fromName = senderName(g.from);
    const label = GESTURE_LABEL[g.kind] || "一个小爱心";
    spawnDomHearts(g.kind);
    App.toast(fromName + " 给你送来「" + label + "」");
    playLocal(g.kind, g.from);
  }

  function bindUI() {
    if (bound) return;
    bound = true;

    const feedBtn = App.$("#btnFeed");
    if (feedBtn) feedBtn.onclick = feed;

    // 宠物单人小动作按钮
    document.addEventListener("click", e => {
      const actBtn = e.target.closest && e.target.closest("[data-pet-act]");
      if (actBtn) {
        const kind = actBtn.dataset.petAct;
        s3("petAction", [kind]);
        if (!App.$("#petStage") || !App.$("#petStage").classList.contains("has-3d")) pulse();
        if (kind === "petPat") App.toast("小团子眯起了眼睛");
        else if (kind === "petTickle") App.toast("小团子被逗笑了");
        else if (kind === "petHug") App.toast("接住它的大抱抱了");
        return;
      }
      const skinBtn = e.target.closest && e.target.closest("#petSkinPicker [data-skin]");
      if (skinBtn) {
        setSkin(skinBtn.dataset.skin);
        return;
      }
      const gBtn = e.target.closest && e.target.closest("[data-gesture]");
      if (gBtn) {
        const kind = gBtn.dataset.gesture;
        // 若按钮在飞行棋页内，明确指定在飞行棋舞台演
        const inChess = !!(gBtn.closest && gBtn.closest("#view-chess"));
        sendGesture(kind, { scene: inChess ? "chess" : "home" });
        return;
      }
    });

    window.addEventListener("weweb:applied", handleRemoteSync);
    window.addEventListener("weweb:stage3d-ready", () => { paint(); });
  }

  function init() {
    try {
      const v = localStorage.getItem("weweb.chess.side");
      if (v === "a" || v === "b") sidePref = v;
    } catch (e) {}
    bindUI();
    ensurePet3D();
    paint();
  }

  function onAction() {
    pulse();
    s3("petAction", ["petPat"]);
    setTimeout(paint, 10);
  }

  return {
    init, paint, onAction, reward,
    sendGesture, playLocal, setSkin,
    _test: { SKINS, GESTURE_LABEL, nextPetSeq }
  };
})();
