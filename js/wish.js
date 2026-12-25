/* ============================================================
   愿望池 + 约会生活小本本：
   - 原愿望池（想吃 / 想去 / 想要 / 想做，点赞 / 实现 / 筛选）保持不变
   - 新增「口味与忌口小纸条」（tastes 两行按 id 合并，A/B 各写各的）
   - 新增「重要日子与温柔提醒」（careDates 列表，支持每年/每月/一次重复）
   ============================================================ */
window.Wish = (function () {
  let cat = DATA.wishCats[0];
  let filter = "all";
  let showAllCare = false;

  function sfx(n) { if (window.SoundFx) SoundFx.play(n); }

  function renderCats() {
    App.$("#wishCats").innerHTML = DATA.wishCats.map(c =>
      '<button class="chip' + (c === cat ? " is-active" : "") + '" data-c="' + App.esc(c) + '">' + App.esc(c) + "</button>"
    ).join("");
    App.$$("#wishCats .chip").forEach(b => {
      b.onclick = () => { cat = b.dataset.c; renderCats(); };
    });
  }

  function renderFilters() {
    const opts = [{ k: "all", t: "全部" }]
      .concat(DATA.wishCats.map(c => ({ k: c, t: c })))
      .concat([{ k: "done", t: "已实现" }]);
    App.$("#wishFilters").innerHTML = opts.map(o =>
      '<button class="chip' + (o.k === filter ? " is-active" : "") + '" data-f="' + App.esc(o.k) + '">' + App.esc(o.t) + "</button>"
    ).join("");
    App.$$("#wishFilters .chip").forEach(b => {
      b.onclick = () => { filter = b.dataset.f; renderFilters(); renderList(); };
    });
  }

  function renderList() {
    const all = Store.d.wishes.slice().sort((a, b) => b.ts - a.ts);
    const doneCount = all.filter(w => w.done).length;
    App.$("#wishDoneCount").textContent = all.length ? "已一起实现 " + doneCount + " 件" : "";

    let list = all;
    if (filter === "done") list = all.filter(w => w.done);
    else if (filter !== "all") list = all.filter(w => w.cat === filter && !w.done);

    const box = App.$("#wishList");
    if (!list.length) {
      box.innerHTML = '<p class="empty">' + (filter === "done" ? "还没有实现过的愿望。" : "池子还是空的，扔第一个进去吧。") + "</p>";
      return;
    }

    const p = Store.d.profile;
    box.innerHTML = list.map(w =>
      '<div class="wish' + (w.done ? " done" : "") + '" data-id="' + w.id + '">' +
      '<span class="wish-cat">' + App.esc(w.cat) + "</span>" +
      '<div class="wish-body"><p class="wish-text">' + App.esc(w.text) + "</p>" +
      '<p class="wish-meta">' + App.esc(w.by === "a" ? p.aName : p.bName) + " 提的 · " + App.fmtDay(App.dayStr(new Date(w.ts))) + "</p></div>" +
      '<div class="wish-acts">' +
      '<button class="icon-btn' + (w.liked ? " on" : "") + '" data-act="like" title="想要">' + (w.liked ? "♥" : "♡") + "</button>" +
      '<button class="icon-btn' + (w.done ? " on" : "") + '" data-act="done" title="实现了">' + (w.done ? "✓ 实现了" : "✓") + "</button>" +
      '<button class="icon-btn" data-act="del" title="删掉">×</button>' +
      "</div></div>"
    ).join("");

    App.$$("#wishList .wish").forEach(row => {
      const id = row.dataset.id;
      App.$$(".icon-btn", row).forEach(btn => {
        btn.onclick = () => {
          const w = Store.d.wishes.find(x => x.id === id);
          if (!w) return;
          const act = btn.dataset.act;
          if (act === "like") { w.liked = !w.liked; sfx("tap"); }
          if (act === "done") {
            w.done = !w.done;
            if (w.done) { sfx("win"); App.toast("又实现一件"); if (window.Pet) Pet.onAction(); }
          }
          if (act === "del") {
            Store.d.wishes = Store.d.wishes.filter(x => x.id !== id);
            App.toast("删掉了");
          }
          Store.save();
          renderList();
        };
      });
    });
  }

  /* ================= 口味与忌口档案 ================= */
  function tasteRow(side) {
    const t = (Store.d.tastes || []).find(x => x.id === "taste-" + side);
    return t || { id: "taste-" + side, like: "", avoid: "", drink: "", ts: 0, updatedAt: 0 };
  }

  function renderTastes() {
    const wrap = App.$("#tasteCards");
    if (!wrap) return;
    const p = Store.d.profile;
    wrap.innerHTML = ["a", "b"].map(side => {
      const t = tasteRow(side);
      const name = side === "a" ? (p.aName || "我") : (p.bName || "TA");
      const likeTxt = t.like ? App.esc(t.like) : '<span class="lc-muted">还没写爱吃什么</span>';
      const avoidTxt = t.avoid
        ? '<span class="lc-avoid-chip">' + App.esc(t.avoid) + "</span>"
        : '<span class="lc-muted">无忌口记录</span>';
      const drinkTxt = t.drink ? App.esc(t.drink) : '<span class="lc-muted">甜度冰量没写</span>';

      return '<div class="lc-note lc-note-' + side + '">' +
        '<div class="lc-note-head"><span class="lc-note-name">' + (side === "a" ? "🩵 " : "🌸 ") + App.esc(name) + ' 的口味卡</span>' +
        '<button type="button" class="lc-edit-btn" data-lc-act="editTaste" data-side="' + side + '">✏️ 编辑</button></div>' +
        '<p class="lc-row"><span class="lc-k">😋 爱吃</span><span class="lc-v">' + likeTxt + "</span></p>" +
        '<p class="lc-row"><span class="lc-k">🚫 忌口/过敏</span><span class="lc-v">' + avoidTxt + "</span></p>" +
        '<p class="lc-row"><span class="lc-k">🧋 奶茶咖啡</span><span class="lc-v">' + drinkTxt + "</span></p>" +
        "</div>";
    }).join("");
  }

  function editTasteModal(side) {
    const t = tasteRow(side);
    const p = Store.d.profile;
    const name = side === "a" ? (p.aName || "我") : (p.bName || "TA");
    App.modal({
      eyebrow: "点菜不踩雷小本本",
      title: "编辑「" + name + "」的口味卡",
      html:
        '<div class="form-grid">' +
        '<label class="field"><span>😋 爱吃什么（火锅/烧烤/具体菜系）</span><input class="inp" id="tLike" maxlength="80" value="' + App.esc(t.like) + '" placeholder="例如：潮汕牛肉火锅、草莓蛋糕、榴莲" /></label>' +
        '<label class="field"><span>🚫 不吃 / 过敏（一定要写清楚的）</span><input class="inp" id="tAvoid" maxlength="80" value="' + App.esc(t.avoid) + '" placeholder="例如：不吃香菜葱，芒果过敏，怕辣" /></label>' +
        '<label class="field"><span>🧋 奶茶咖啡固定口味</span><input class="inp" id="tDrink" maxlength="60" value="' + App.esc(t.drink) + '" placeholder="例如：三分糖去冰，或冰美式不加糖" /></label>' +
        "</div>",
      actions: [
        { label: "取消" },
        { label: "保存口味卡", primary: true, onClick: () => {
          const list = (Store.d.tastes || []).filter(x => x.id !== "taste-" + side);
          const now = Date.now();
          list.push({
            id: "taste-" + side,
            like: ((document.getElementById("tLike") || {}).value || "").trim(),
            avoid: ((document.getElementById("tAvoid") || {}).value || "").trim(),
            drink: ((document.getElementById("tDrink") || {}).value || "").trim(),
            ts: t.ts || now,
            updatedAt: now
          });
          Store.d.tastes = list;
          Store.save();
          sfx("chime");
          renderTastes();
          App.toast("口味卡存好啦，约会点菜前翻出来看看 ♥");
        } }
      ]
    });
  }

  /* ================= 重要日子与温柔提醒 ================= */
  const CAT_META = {
    love: { ico: "💍", tag: "纪念日" },
    birthday: { ico: "🎂", tag: "生日" },
    care: { ico: "🌸", tag: "照顾日" },
    event: { ico: "📝", tag: "重要日程" }
  };
  const REPEAT_LABEL = { once: "一次", yearly: "每年", monthly: "每月" };

  function renderCareDates() {
    const wrap = App.$("#careList");
    if (!wrap) return;
    const all = (Store.d.careDates || []).map(c => ({ c: c, occ: window.CareUtil ? CareUtil.nextOccurrence(c) : null }));
    all.sort((x, y) => {
      const px = x.occ ? x.occ.daysLeft : 99999, py = y.occ ? y.occ.daysLeft : 99999;
      return px - py || (x.c.ts - y.c.ts);
    });

    const moreBtn = App.$("#btnMoreCare");
    const visible = showAllCare ? all : all.slice(0, 4);
    if (moreBtn) {
      moreBtn.hidden = all.length <= 4;
      moreBtn.textContent = showAllCare ? "收起" : "展开全部 " + all.length + " 个";
    }

    if (!all.length) {
      wrap.innerHTML = '<p class="empty lc-empty">还没记重要的日子。把 TA 的生日、纪念日或「每月需要多照顾几天」记在这里，快到时会提醒你怎么温柔行动。</p>';
      return;
    }

    wrap.innerHTML = visible.map(({ c, occ }) => {
      const meta = CAT_META[c.cat] || CAT_META.love;
      const days = occ ? occ.daysLeft : 0;
      const pill = !occ ? "" : days < 0 ? '<span class="cr-pill is-past">已过去 ' + Math.abs(days) + ' 天</span>'
        : days === 0 ? '<span class="cr-pill is-today">就是今天！</span>'
        : '<span class="cr-pill' + (days <= 3 ? " is-soon" : "") + '">还有 ' + days + " 天</span>";
      const dateLabel = occ ? App.fmtDay(occ.dateStr) : c.date;
      return '<div class="cr-row' + (days <= 3 && days >= 0 ? " is-near" : "") + '">' +
        '<span class="cr-ico">' + meta.ico + "</span>" +
        '<div class="cr-body">' +
        '<p class="cr-title">' + App.esc(c.title) + '<span class="cr-tag">' + REPEAT_LABEL[c.repeat] + "</span></p>" +
        '<p class="cr-date">' + App.esc(dateLabel) + (c.repeat !== "once" && occ ? " · 下次 " + App.esc(occ.dateStr) : "") + "</p>" +
        (c.tip ? '<p class="cr-tip">💡 ' + App.esc(c.tip) + "</p>" : "") +
        "</div>" +
        '<div class="cr-side">' + pill +
        '<div class="cr-acts">' +
        '<button type="button" class="icon-btn" data-lc-act="editCare" data-id="' + App.esc(c.id) + '" title="编辑">✏️</button>' +
        '<button type="button" class="icon-btn" data-lc-act="delCare" data-id="' + App.esc(c.id) + '" title="删除">×</button>' +
        "</div></div></div>";
    }).join("");
  }

  const CARE_TEMPLATES = {
    care: { title: "TA 的特殊照顾日", cat: "care", repeat: "monthly", tip: "提前备好红糖姜茶和暖宝宝；多抱抱多耐心，少讲道理。", daysOffset: 14 },
    birthday: { title: "TA 的生日", cat: "birthday", repeat: "yearly", tip: "提前挑好礼物和小蛋糕，留出一整天高质量陪伴。", daysOffset: 30 },
    love: { title: "恋爱纪念日", cat: "love", repeat: "yearly", tip: "准备一封手写信和一个小惊喜，拍张合照。", daysOffset: 30 },
    event: { title: "重要考试 / 面试", cat: "event", repeat: "once", tip: "前一晚提醒早点睡，当天发一句加油打气。", daysOffset: 7 }
  };

  function editCareModal(existingId) {
    const old = existingId ? (Store.d.careDates || []).find(x => x.id === existingId) : null;
    let curCat = old ? old.cat : "care";
    const defDate = App.dayStr(new Date(Date.now() + 14 * 86400000));

    App.modal({
      eyebrow: "重要日子与温柔提醒",
      title: old ? "编辑这个日子" : "添一个重要日子",
      html:
        '<p class="m-text small" style="margin-bottom:8px">选一个模板快速填入，日期和内容都能改：</p>' +
        '<div class="chip-row" style="margin-bottom:10px">' +
        Object.keys(CARE_TEMPLATES).map(k => '<button type="button" class="chip' + (curCat === k ? " is-active" : "") + '" data-crt="' + k + '">' + CAT_META[CARE_TEMPLATES[k].cat].ico + " " + (k === "care" ? "特殊照顾" : k === "birthday" ? "生日" : k === "love" ? "纪念日" : "考试面试") + "</button>").join("") +
        "</div>" +
        '<div class="form-grid">' +
        '<label class="field"><span>名字</span><input class="inp" id="crTitle" maxlength="30" value="' + App.esc(old ? old.title : CARE_TEMPLATES.care.title) + '" /></label>' +
        '<label class="field"><span>日期</span><input class="inp" id="crDate" type="date" value="' + App.esc(old ? old.date : defDate) + '" /></label>' +
        '<label class="field"><span>重复方式</span><select class="inp sel" id="crRepeat">' +
        [["monthly", "每月（如特殊照顾日）"], ["yearly", "每年（如生日/纪念日）"], ["once", "仅此一次（如考试面试）"]].map(([v, l]) =>
          '<option value="' + v + '"' + ((old ? old.repeat : "monthly") === v ? " selected" : "") + ">" + l + "</option>"
        ).join("") +
        "</select></label>" +
        '<label class="field"><span>到那天怎么照顾 / 提醒自己（可选）</span><input class="inp" id="crTip" maxlength="60" value="' + App.esc(old ? old.tip : CARE_TEMPLATES.care.tip) + '" placeholder="写一句到时候给自己的行动提示" /></label>' +
        "</div>",
      actions: [
        { label: "取消" },
        { label: "存进提醒", primary: true, onClick: () => {
          const title = ((document.getElementById("crTitle") || {}).value || "").trim();
          const date = (document.getElementById("crDate") || {}).value || "";
          const repeat = (document.getElementById("crRepeat") || {}).value || "once";
          const tip = ((document.getElementById("crTip") || {}).value || "").trim();
          if (!title || !date) { App.toast("名字和日期都要填上哦"); return false; }
          const now = Date.now();
          const item = {
            id: old ? old.id : "cr" + App.uid(),
            title: title, date: date, repeat: repeat,
            cat: curCat, tip: tip,
            ts: old ? old.ts : now, updatedAt: now
          };
          if (old) {
            Store.d.careDates = (Store.d.careDates || []).map(x => x.id === old.id ? item : x);
          } else {
            Store.d.careDates = (Store.d.careDates || []).concat([item]);
          }
          Store.save();
          sfx("chime");
          renderCareDates();
          if (window.Connect) Connect.render();
          App.toast("记下来了，临近那天首页也会提醒 ♥");
        } }
      ]
    });

    App.$$("[data-crt]").forEach(b => {
      b.onclick = () => {
        const k = b.getAttribute("data-crt");
        const tp = CARE_TEMPLATES[k];
        if (!tp) return;
        curCat = tp.cat;
        App.$$("[data-crt]").forEach(x => x.classList.toggle("is-active", x === b));
        document.getElementById("crTitle").value = tp.title;
        document.getElementById("crRepeat").value = tp.repeat;
        document.getElementById("crTip").value = tp.tip;
        document.getElementById("crDate").value = App.dayStr(new Date(Date.now() + tp.daysOffset * 86400000));
      };
    });
  }

  function render() {
    renderCats();
    renderFilters();
    renderList();
    renderTastes();
    renderCareDates();
  }

  function init() {
    App.$("#btnAddWish").onclick = () => {
      const inp = App.$("#wishText");
      const text = inp.value.trim();
      if (!text) { App.toast("写点什么吧"); inp.focus(); return; }
      Store.d.wishes.push({
        id: App.uid(),
        cat: cat,
        text: text,
        by: App.$("#wishWho").value,
        liked: false,
        done: false,
        ts: Date.now(),
        updatedAt: Date.now()
      });
      Store.save();
      inp.value = "";
      filter = "all";
      renderFilters();
      renderList();
      sfx("pop");
      App.toast("扔进去了");
    };

    App.$("#wishText").addEventListener("keydown", e => {
      if (e.key === "Enter") App.$("#btnAddWish").click();
    });

    const btnAddCare = App.$("#btnAddCare");
    if (btnAddCare) btnAddCare.onclick = () => editCareModal(null);
    const btnMoreCare = App.$("#btnMoreCare");
    if (btnMoreCare) btnMoreCare.onclick = () => { showAllCare = !showAllCare; renderCareDates(); };

    const wishView = App.$("#view-wish");
    if (wishView) wishView.addEventListener("click", e => {
      const b = e.target.closest("[data-lc-act]");
      if (!b) return;
      const act = b.getAttribute("data-lc-act");
      if (act === "editTaste") editTasteModal(b.getAttribute("data-side"));
      else if (act === "editCare") editCareModal(b.getAttribute("data-id"));
      else if (act === "delCare") {
        const id = b.getAttribute("data-id");
        Store.d.careDates = (Store.d.careDates || []).filter(x => x.id !== id);
        Store.save();
        renderCareDates();
        App.toast("删掉了这个提醒");
      }
    });

    App.registerView("wish", { render: render });
  }

  return { init, render, _test: { CARE_TEMPLATES } };
})();
