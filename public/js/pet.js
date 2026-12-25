/* ============================================================
   一起养的宠物：打卡喂它，状态随互动变化
   ============================================================ */
window.Pet = (function () {
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function fedLevel() {
    const pd = Store.d.pet.fedDate;
    if (!pd) return 45;
    const days = App.dayDiff(pd, App.today());
    if (days === null) return 45;
    if (days <= 0) return 100;
    return clamp(100 - days * 12, 8, 100);
  }

  function moodLevel() {
    const t = App.parseDay(App.today());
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

  function paint() {
    const pet = Store.d.pet;
    const nameEl = App.$("#petName");
    if (nameEl) nameEl.textContent = Store.d.profile.petName || "小团子";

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
  }

  function feed() {
    const pet = Store.d.pet;
    if (pet.fedDate === App.today()) return;
    pet.fedDate = App.today();
    pet.feedCount = (pet.feedCount || 0) + 1;
    Store.save();
    paint();
    pulse();
    App.toast("它吃饱了");
  }

  /* 任何一次互动（写日记 / 盲盒打卡 / 愿望实现）都摸摸它 */
  function onAction() {
    pulse();
    setTimeout(paint, 10);
  }

  function init() {
    App.$("#btnFeed").onclick = feed;
  }

  return { init, paint, onAction };
})();
