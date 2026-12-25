/* ============================================================
   每日盲盒：一天一张卡，翻牌 + 打卡
   ============================================================ */
window.Box = (function () {
  function dateSeed(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 100000;
    return h;
  }

  function todayIndex() {
    const t = App.today();
    return dateSeed(t) % DATA.boxCards.length;
  }

  function ensureToday() {
    const b = Store.d.box;
    const t = App.today();
    if (b.date !== t) {
      b.date = t;
      b.index = todayIndex();
      b.opened = false;
      Store.save();
    }
    if (typeof b.index !== "number" || b.index < 0 || b.index >= DATA.boxCards.length) {
      b.index = todayIndex();
    }
    return b;
  }

  function paintCard() {
    const b = ensureToday();
    const card = DATA.boxCards[b.index];
    const flip = App.$("#flipCard");
    flip.classList.toggle("is-open", !!b.opened);
    App.$("#boxTag").textContent = card.tag;
    App.$("#boxText").textContent = card.text;

    const done = Store.d.box.doneDates.indexOf(App.today()) > -1;
    const btn = App.$("#btnBoxDone");
    btn.disabled = done;
    btn.textContent = done ? "今天已经打过卡了" : "做完了，打卡";
  }

  function paintDots() {
    const done = Store.d.box.doneDates;
    const t = App.today();
    const cells = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(App.parseDay(t).getTime() - i * 86400000);
      const key = d.getFullYear() + "-" + App.pad(d.getMonth() + 1) + "-" + App.pad(d.getDate());
      const on = done.indexOf(key) > -1;
      cells.push('<span class="dot-day' + (on ? " on" : "") + '">' + d.getDate() + "</span>");
    }
    App.$("#boxDots").innerHTML = cells.join("");

    // 连续天数
    let streak = 0;
    const base = App.parseDay(t);
    for (let i = 0; i < 400; i++) {
      const d = new Date(base.getTime() - i * 86400000);
      const key = d.getFullYear() + "-" + App.pad(d.getMonth() + 1) + "-" + App.pad(d.getDate());
      if (done.indexOf(key) > -1) streak++;
      else if (i > 0) break;
      else if (i === 0) continue;
    }
    App.$("#boxStreak").textContent = streak ? "已连续 " + streak + " 天" : "还没开始连击";
  }

  function openToday() {
    const b = ensureToday();
    setTimeout(() => {
      b.opened = true;
      Store.save();
      App.$("#flipCard").classList.add("is-open");
      if (window.SoundFx) SoundFx.play("flip");
    }, 320);
  }

  function flipToggle() {
    const b = ensureToday();
    b.opened = !b.opened;
    Store.save();
    if (window.SoundFx) SoundFx.play("flip");
    paintCard();
  }

  function render() {
    paintCard();
    paintDots();
  }

  function init() {
    App.$("#flipCard").onclick = flipToggle;

    App.$("#btnReroll").onclick = e => {
      e.stopPropagation();
      const b = ensureToday();
      let i = b.index;
      while (i === b.index && DATA.boxCards.length > 1) i = Math.floor(Math.random() * DATA.boxCards.length);
      b.index = i;
      b.opened = true;
      Store.save();
      paintCard();
      App.toast("换了一张");
    };

    App.$("#btnBoxDone").onclick = () => {
      const t = App.today();
      const b = ensureToday();
      b.opened = true;
      if (Store.d.box.doneDates.indexOf(t) === -1) {
        Store.d.box.doneDates.push(t);
        Store.d.box.doneDates = Store.d.box.doneDates.slice(-400);
        Store.save();
        paintDots();
        paintCard();
        if (window.Pet) Pet.onAction();
        if (window.SoundFx) SoundFx.play("chime");
        App.toast("打卡成功");
      }
    };

    App.registerView("box", { render: () => { render(); if (window.Play) Play.render(); } });
  }

  return { init, render, openToday };
})();
