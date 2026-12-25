/* ============================================================
   情绪冷静室：3 分钟呼吸 + 写下来 + 台阶卡
   ============================================================ */
window.Calm = (function () {
  const PHASES = [
    { key: "in", sec: 4, text: "吸气" },
    { key: "hold", sec: 4, text: "屏住" },
    { key: "out", sec: 6, text: "呼气，慢一点" }
  ];
  const TOTAL = 180;

  let timer = null;
  let remain = TOTAL;
  let phase = 0;
  let phaseLeft = PHASES[0].sec;
  let chosenMood = "";

  function paintTime() {
    const m = Math.floor(remain / 60), s = remain % 60;
    App.$("#calmTimer").textContent = App.pad(m) + ":" + App.pad(s);
  }

  function setRing(mode) {
    const ring = App.$("#breath");
    ring.classList.remove("is-active", "is-out");
    void ring.offsetWidth;
    if (mode === "in") ring.classList.add("is-active");
    if (mode === "out") { ring.classList.add("is-active"); setTimeout(() => ring.classList.add("is-out"), 30); }
  }

  function step() {
    if (remain <= 0) { finish(); return; }
    remain--;
    paintTime();

    phaseLeft--;
    if (phaseLeft <= 0) {
      phase = (phase + 1) % PHASES.length;
      phaseLeft = PHASES[phase].sec;
      const p = PHASES[phase];
      App.$("#breathText").textContent = p.text;
      setRing(p.key);
    }
  }

  function start() {
    if (timer) return;
    remain = TOTAL;
    phase = 0;
    phaseLeft = PHASES[0].sec;
    App.$("#breathText").textContent = PHASES[0].text;
    setRing("in");
    paintTime();
    App.$("#btnBreath").hidden = true;
    App.$("#btnBreathStop").hidden = false;
    timer = setInterval(step, 1000);
  }

  function stop(silent) {
    if (timer) clearInterval(timer);
    timer = null;
    App.$("#btnBreath").hidden = false;
    App.$("#btnBreathStop").hidden = true;
    App.$("#breath").classList.remove("is-active", "is-out");
    App.$("#breathText").textContent = "准备好了就开始";
    remain = TOTAL;
    paintTime();
    if (!silent) App.toast("停下来了，随时可以再来");
  }

  function finish() {
    clearInterval(timer);
    timer = null;
    App.$("#btnBreath").hidden = false;
    App.$("#btnBreathStop").hidden = true;
    App.$("#breath").classList.remove("is-active", "is-out");
    App.$("#breathText").textContent = "三分钟到了";
    remain = 0;
    paintTime();
    App.modal({
      eyebrow: "呼吸完了",
      title: "现在感觉怎么样",
      text: "能说清楚的部分写下来，说不清的部分就先放着。下面那一栏写的东西只有你看得到，不会发给任何人。",
      actions: [{ label: "去写两句", primary: true, onClick: () => App.$("#calmNote").focus() }]
    });
  }

  function renderMoods() {
    App.$("#calmMoods").innerHTML = DATA.calmMoods.map(m =>
      '<button class="chip' + (m === chosenMood ? " is-active" : "") + '" data-m="' + App.esc(m) + '">' + App.esc(m) + "</button>"
    ).join("");
    App.$$("#calmMoods .chip").forEach(b => {
      b.onclick = () => {
        chosenMood = chosenMood === b.dataset.m ? "" : b.dataset.m;
        renderMoods();
      };
    });
  }

  function renderList() {
    const list = Store.d.calm.slice().sort((a, b) => b.ts - a.ts).slice(0, 30);
    App.$("#calmCount").textContent = list.length ? "最近 " + list.length + " 条" : "";
    if (!list.length) {
      App.$("#calmList").innerHTML = '<p class="empty">还没有记录。下一次上头的时候写两句，会好受一点。</p>';
      return;
    }
    App.$("#calmList").innerHTML = list.map(c => {
      const d = new Date(c.ts);
      return '<div class="calm-item"><time>' + (d.getMonth() + 1) + "/" + d.getDate() + " " + App.fmtTime(c.ts) + "</time>" +
        "<p>" + (c.mood ? "［" + App.esc(c.mood) + "］" : "") + App.esc(c.note) + "</p></div>";
    }).join("");
  }

  function render() {
    paintTime();
    renderMoods();
    renderList();
  }

  function init() {
    App.$("#btnBreath").onclick = start;
    App.$("#btnBreathStop").onclick = () => stop(false);

    App.$("#btnCalmSave").onclick = () => {
      const note = App.$("#calmNote").value.trim();
      if (!note) { App.toast("先写两句吧"); return; }
      Store.d.calm.push({ ts: Date.now(), mood: chosenMood, note: note });
      Store.d.calm = Store.d.calm.slice(-200);
      Store.save();
      App.$("#calmNote").value = "";
      chosenMood = "";
      renderMoods();
      renderList();
      App.toast("存好了，没人看得到");
    };

    App.$("#btnStep").onclick = () => {
      const tpl = App.pick(DATA.stepTemplates);
      App.$("#stepText").textContent = tpl;
      App.$("#stepCard").hidden = false;
      App.$("#stepCard").scrollIntoView({ behavior: "smooth", block: "center" });
    };

    App.$("#btnCopyStep").onclick = () => {
      const text = App.$("#stepText").textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          () => App.toast("复制了，发给他/她吧"),
          () => fallbackCopy(text)
        );
      } else fallbackCopy(text);
    };

    function fallbackCopy(text) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); App.toast("复制了"); }
      catch (e) { App.toast("复制不了，长按选一下吧"); }
      ta.remove();
    }

    App.registerView("calm", { render: render });
  }

  return { init, render };
})();
