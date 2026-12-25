/* ============================================================
   双人飞行棋：35 格蛇形跑道，任务可自定义
   ============================================================ */
window.Chess = (function () {
  const COLS = 7;
  const END = DATA.tiles.length - 1;
  let busy = false;
  let extraRoll = false;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function state() {
    if (!Store.d.chess) {
      Store.d.chess = { a: 0, b: 0, turn: "a", over: false, log: [] };
    }
    return Store.d.chess;
  }

  function nameOf(who) {
    const p = Store.d.profile;
    return who === "a" ? (p.aName || "我") : (p.bName || "TA");
  }

  function posText(i) {
    if (i <= 0) return "起点";
    if (i >= END) return "终点";
    return "第 " + i + " 格";
  }

  function tasksFor(type) {
    const custom = (Store.d.tasks[type] || "").split("\n").map(s => s.trim()).filter(Boolean);
    const pool = custom.length ? custom : (DATA[type] || []);
    return pool.length ? pool : ["这一格的任务还没写，去设置里加两条吧。"];
  }

  /* ---------- 渲染 ---------- */
  function render() {
    const s = state();
    const board = App.$("#board");
    let html = "";
    for (let i = 0; i <= END; i++) {
      const type = DATA.tiles[i] || "rest";
      const meta = DATA.tileMeta[type] || DATA.tileMeta.rest;
      const row = Math.floor(i / COLS);
      const col = row % 2 === 0 ? i % COLS : COLS - 1 - (i % COLS);
      const tokens =
        (s.a === i ? '<span class="tk tk-a"></span>' : "") +
        (s.b === i ? '<span class="tk tk-b"></span>' : "");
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
    App.$("#pAPos").textContent = posText(s.a);
    App.$("#pBPos").textContent = posText(s.b);
    App.$("#pA").classList.toggle("is-turn", !s.over && s.turn === "a");
    App.$("#pB").classList.toggle("is-turn", !s.over && s.turn === "b");

    App.$("#turnLine").textContent = s.over
      ? (s.winner ? nameOf(s.winner) + " 先到终点了" : "这一局结束了")
      : "轮到 " + nameOf(s.turn) + " 掷骰子";

    const btn = App.$("#btnRoll");
    btn.disabled = busy || s.over;
    btn.textContent = s.over ? "再来一局" : "掷 骰 子";

    const log = App.$("#chessLog");
    log.innerHTML = (s.log || []).slice().reverse().map(item => "<li>" + item + "</li>").join("") ||
      '<li class="muted">还没开始，掷第一把吧。</li>';
  }

  /* ---------- 掷骰子 ---------- */
  function setFace(n) { App.$("#die").dataset.face = String(n); }

  async function animateDie() {
    const die = App.$("#die");
    die.classList.add("is-rolling");
    for (let i = 0; i < 9; i++) {
      setFace(1 + Math.floor(Math.random() * 6));
      await sleep(70);
    }
    die.classList.remove("is-rolling");
    const n = 1 + Math.floor(Math.random() * 6);
    setFace(n);
    return n;
  }

  async function moveBy(who, steps) {
    const s = state();
    const dir = steps >= 0 ? 1 : -1;
    for (let i = 0; i < Math.abs(steps); i++) {
      const next = s[who] + dir;
      if (next > END) break;
      if (next < 0) break;
      s[who] = next;
      render();
      await sleep(130);
    }
  }

  function addLog(html) {
    const s = state();
    s.log.push(html);
    s.log = s.log.slice(-60);
    Store.save();
  }

  function showTask(type, whoName, tileIndex) {
    return new Promise(resolve => {
      const pool = tasksFor(type);
      const text = App.pick(pool);
      const meta = DATA.tileMeta[type];
      App.modal({
        eyebrow: meta.label + " · 第 " + tileIndex + " 格",
        title: text,
        html: '<p class="m-text">' + App.esc(whoName) + " 来，做完点下面的按钮。</p>",
        dismissible: false,
        actions: [{ label: "做完了", primary: true, onClick: resolve }]
      });
    });
  }

  async function resolveTile() {
    const s = state();
    const who = s.turn;
    const idx = s[who];
    const type = DATA.tiles[idx] || "rest";
    const whoName = nameOf(who);

    if (idx >= END) { win(who); return; }

    if (type === "truth" || type === "dare" || type === "intimate") {
      await showTask(type, whoName, idx);
    } else if (type === "moveF") {
      App.toast("顺风，前进 2 格");
      addLog("<b>" + App.esc(whoName) + "</b> 踩到顺风格，额外前进 2 格");
      await moveBy(who, 2);
      if (s[who] >= END) { win(who); return; }
    } else if (type === "moveB") {
      App.toast("逆风，后退 2 格");
      addLog("<b>" + App.esc(whoName) + "</b> 踩到逆风格，后退 2 格");
      await moveBy(who, -2);
    } else if (type === "lucky") {
      const card = App.pick(DATA.luckyCards);
      await new Promise(resolve => {
        App.modal({
          eyebrow: "幸运卡",
          title: card,
          dismissible: false,
          actions: [{ label: "知道了", primary: true, onClick: resolve }]
        });
      });
      addLog("<b>" + App.esc(whoName) + "</b> 抽到幸运卡：" + App.esc(card));
      if (card.indexOf("前进 1 格") > -1) {
        await moveBy(who, 1);
        if (s[who] >= END) { win(who); return; }
      } else if (card.indexOf("前进 2 格") > -1) {
        await moveBy(who, 2);
        if (s[who] >= END) { win(who); return; }
      } else if (card.indexOf("再来一次") > -1) {
        extraRoll = true;
      } else if (card.indexOf("后退 2 格") > -1) {
        const foe = who === "a" ? "b" : "a";
        await moveBy(foe, -2);
      }
    } else if (type === "rest") {
      App.toast("歇一格，什么都不用做");
      addLog("<b>" + App.esc(whoName) + "</b> 在休息格待了一轮");
    } else if (type === "start") {
      // 回到起点，无事发生
    }
  }

  function win(who) {
    const s = state();
    s.over = true;
    s.winner = who;
    addLog("<b>" + App.esc(nameOf(who)) + "</b> 走到了终点，赢啦");
    Store.save();
    render();
    App.modal({
      eyebrow: "这一局结束",
      big: nameOf(who) + " 赢了",
      title: "输的那位，洗一次碗吧",
      text: "或者换个彩头也行，反正得有点代价才有意思。",
      actions: [
        { label: "再来一局", primary: true, onClick: restart },
        { label: "先不玩了" }
      ]
    });
  }

  async function roll() {
    const s = state();
    if (busy) return;
    if (s.over) { restart(); return; }
    busy = true;
    render();

    const who = s.turn;
    const n = await animateDie();
    await moveBy(who, n);
    addLog("<b>" + App.esc(nameOf(who)) + "</b> 掷出 " + n + "，走到" + posText(s[who]));

    if (s[who] >= END) { busy = false; win(who); return; }

    await resolveTile();

    if (!s.over) {
      if (extraRoll) {
        extraRoll = false;
        App.toast("再来一次");
      } else {
        s.turn = s.turn === "a" ? "b" : "a";
      }
      Store.save();
    }
    busy = false;
    render();
  }

  function restart() {
    Store.d.chess = { a: 0, b: 0, turn: "a", over: false, log: [] };
    Store.save();
    extraRoll = false;
    busy = false;
    render();
    App.toast("新的一局，开始");
  }

  function init() {
    App.$("#btnRoll").onclick = roll;
    App.$("#btnChessReset").onclick = () => {
      App.modal({
        eyebrow: "重开",
        title: "这一局的进度会清掉",
        text: "棋子和记录都会回到起点。",
        actions: [{ label: "算了" }, { label: "重开", primary: true, onClick: restart }]
      });
    };
    App.registerView("chess", { render: render });
  }

  return { init, render };
})();
