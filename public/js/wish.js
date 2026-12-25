/* ============================================================
   愿望池：想吃 / 想去 / 想要 / 想做
   ============================================================ */
window.Wish = (function () {
  let cat = DATA.wishCats[0];
  let filter = "all";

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
          if (act === "like") w.liked = !w.liked;
          if (act === "done") {
            w.done = !w.done;
            if (w.done) { App.toast("又实现一件"); if (window.Pet) Pet.onAction(); }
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

  function render() {
    renderCats();
    renderFilters();
    renderList();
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
        ts: Date.now()
      });
      Store.save();
      inp.value = "";
      filter = "all";
      renderFilters();
      renderList();
      App.toast("扔进去了");
    };

    App.$("#wishText").addEventListener("keydown", e => {
      if (e.key === "Enter") App.$("#btnAddWish").click();
    });

    App.registerView("wish", { render: render });
  }

  return { init, render };
})();
