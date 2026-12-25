/* ============================================================
   核心：工具函数 / 路由 / 首页 / 天气 / 设置
   ============================================================ */
window.App = (function () {
  const views = {};
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function today() {
    const d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function parseDay(str) {
    if (!str) return null;
    const p = String(str).split("-").map(Number);
    if (p.length < 3 || !p[0]) return null;
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function dayDiff(a, b) {
    const A = parseDay(a), B = parseDay(b);
    if (!A || !B) return null;
    return Math.round((B - A) / 86400000);
  }
  const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  function fmtDay(str) {
    const d = parseDay(str);
    if (!d) return "";
    return (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }
  function fmtDayWeek(str) {
    const d = parseDay(str);
    if (!d) return "";
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 周" + WEEK[d.getDay()];
  }
  function fmtTime(ts) {
    const d = new Date(ts);
    return pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function dayStr(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add("is-in"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("is-in");
      setTimeout(() => { el.hidden = true; }, 260);
    }, 1900);
  }

  /* ---------- 弹层 ---------- */
  function modal(opt) {
    const box = $("#modal"), body = $("#modalBody"), foot = $("#modalFoot");
    body.innerHTML =
      (opt.eyebrow ? '<p class="m-eyebrow">' + esc(opt.eyebrow) + "</p>" : "") +
      (opt.big ? '<p class="m-big">' + esc(opt.big) + "</p>" : "") +
      (opt.title ? '<h2 class="m-title">' + esc(opt.title) + "</h2>" : "") +
      (opt.html || "") +
      (opt.text ? '<p class="m-text">' + esc(opt.text) + "</p>" : "");
    foot.innerHTML = "";
    (opt.actions || [{ label: "好" }]).forEach(a => {
      const b = document.createElement("button");
      b.className = "btn " + (a.primary ? "btn-primary" : "btn-ghost");
      b.textContent = a.label;
      b.onclick = () => {
        if (typeof a.onClick === "function") {
          const r = a.onClick({ close });
          if (r === false) return; // 返回 false 表示表单校验未过，保留弹窗与输入内容
        }
        close();
      };
      foot.appendChild(b);
    });
    box.hidden = false;
    function close() { box.hidden = true; }
    box.onclick = e => { if (e.target === box && opt.dismissible !== false) close(); };
    return { close };
  }

  /* ---------- 路由 ---------- */
  function registerView(name, mod) { views[name] = mod; }

  function navigate(name) {
    $$(".nav-item").forEach(b => b.classList.toggle("is-active", b.dataset.view === name));
    $$(".view").forEach(v => v.classList.toggle("is-active", v.id === "view-" + name));
    if (views[name] && views[name].render) views[name].render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function refresh(name) {
    const n = name || currentView();
    if (views[n] && views[n].render) views[n].render();
    if (n !== "home" && views.home) views.home.render();
  }

  function currentView() {
    const active = $(".view.is-active");
    return active ? active.id.replace("view-", "") : "home";
  }

  /* ---------- 首页 ---------- */
  function renderHome() {
    const p = Store.d.profile;

    // 相处天数
    if (p.startDate) {
      const n = dayDiff(p.startDate, today());
      $("#dayNum").textContent = n >= 0 ? n + 1 : 0;
      $("#heroSub").textContent = "从 " + fmtDayWeek(p.startDate) + " 那天开始";
    } else {
      $("#dayNum").textContent = "—";
      $("#heroSub").textContent = "在设置里填上你们的开始日期吧";
    }
    const heroNamesEl = $("#heroNames");
    if (heroNamesEl) heroNamesEl.textContent = (p.aName || "我") + "  ♥  " + (p.bName || "TA");

    // 下次见面
    const meetNum = $("#meetNum"), meetSub = $("#meetSub");
    if (p.meetDate) {
      const d = dayDiff(today(), p.meetDate);
      if (d === 0) { meetNum.innerHTML = "就是今天<small>见面愉快</small>"; meetSub.textContent = fmtDayWeek(p.meetDate); }
      else if (d > 0) { meetNum.innerHTML = d + "<small>天</small>"; meetSub.textContent = fmtDayWeek(p.meetDate); }
      else {
        meetNum.innerHTML = Math.abs(d) + "<small>天前</small>";
        meetSub.textContent = "该约下一次了";
      }
    } else {
      meetNum.textContent = "未设置";
      meetSub.textContent = "在设置里填下次见面的日子";
    }

    // 今日打卡
    const t = today();
    const slots = $("#todaySlots");
    $("#todayDate").textContent = fmtDayWeek(t);
    slots.innerHTML = ["a", "b"].map(who => {
      const e = Store.d.entries.filter(x => x.date === t && x.who === who).slice(-1)[0];
      const name = who === "a" ? p.aName : p.bName;
      if (e) {
        const voiceHtml = (e.audioId && window.Timeline && Timeline.voicePillHtml)
          ? '<div class="slot-voice">' + Timeline.voicePillHtml(e.audioId, e.audioDur, "语音") + "</div>" : "";
        return '<div class="slot done"><span class="slot-who">' + esc(name) + "</span>" +
          (e.text || e.mood ? '<span class="slot-main">' + esc(e.mood || "") + " " + esc(e.text || "") + "</span>" : '<span class="slot-main">留了一段声音给 TA</span>') +
          voiceHtml + "</div>";
      }
      return '<div class="slot"><span class="slot-who">' + esc(name) + "</span>" +
        '<span class="slot-empty">今天还没留话</span></div>';
    }).join("");

    if (window.Pet) Pet.paint();
    if (window.Connect) Connect.render();
    renderWeather();
  }

  /* ---------- 天气 ---------- */
  const WX = {
    0: ["晴", "☀️"], 1: ["大致晴", "🌤"], 2: ["多云", "⛅"], 3: ["阴", "☁️"],
    45: ["雾", "🌫"], 48: ["雾凇", "🌫"],
    51: ["小毛雨", "🌦"], 53: ["毛毛雨", "🌦"], 55: ["密毛雨", "🌦"],
    56: ["冻雨", "🌧"], 57: ["冻雨", "🌧"],
    61: ["小雨", "🌧"], 63: ["中雨", "🌧"], 65: ["大雨", "🌧"],
    66: ["冻雨", "🌧"], 67: ["强冻雨", "🌧"],
    71: ["小雪", "❄️"], 73: ["中雪", "❄️"], 75: ["大雪", "❄️"], 77: ["雪粒", "❄️"],
    80: ["阵雨", "🌦"], 81: ["强阵雨", "🌧"], 82: ["暴雨", "⛈"],
    85: ["阵雪", "❄️"], 86: ["强阵雪", "❄️"],
    95: ["雷阵雨", "⛈"], 96: ["雷阵雨伴冰雹", "⛈"], 99: ["强雷暴", "⛈"]
  };
  let wxBusy = false;
  let wxCache = null;

  function geocode(city) {
    const key = "weweb.geo." + city;
    try {
      const c = localStorage.getItem(key);
      if (c) return Promise.resolve(JSON.parse(c));
    } catch (e) {}
    return fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&format=json&name=" + encodeURIComponent(city))
      .then(r => r.json())
      .then(j => {
        if (!j.results || !j.results.length) throw new Error("找不到这个城市");
        const g = { lat: j.results[0].latitude, lon: j.results[0].longitude, name: j.results[0].name };
        try { localStorage.setItem(key, JSON.stringify(g)); } catch (e) {}
        return g;
      });
  }

  function cityWeather(city) {
    if (!city) return Promise.resolve(null);
    return geocode(city).then(g =>
      fetch("https://api.open-meteo.com/v1/forecast?latitude=" + g.lat + "&longitude=" + g.lon +
        "&current=temperature_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1")
        .then(r => r.json())
        .then(j => ({
          city: city,
          temp: Math.round(j.current.temperature_2m),
          feels: Math.round(j.current.apparent_temperature),
          code: j.current.weather_code,
          hi: Math.round(j.daily.temperature_2m_max[0]),
          lo: Math.round(j.daily.temperature_2m_min[0]),
          offset: j.utc_offset_seconds
        }))
    );
  }

  function cityClock(offset) {
    if (typeof offset !== "number") return "";
    const d = new Date(Date.now() + offset * 1000);
    return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  }

  function renderWeather() {
    const grid = $("#weatherGrid");
    if (!grid || wxBusy) return;
    const p = Store.d.profile;
    const ca = p.cityA, cb = p.cityB;
    if (!ca && !cb) {
      grid.innerHTML = '<p class="muted">在设置里填上你们各自的城市，这里会显示实时天气。</p>';
      return;
    }

    const sig = ca + "|" + cb;
    if (wxCache && wxCache.sig === sig && Date.now() - wxCache.ts < 600000) {
      grid.innerHTML = wxCache.html;
      return;
    }

    wxBusy = true;
    grid.innerHTML = '<p class="muted">正在看天…</p>';

    Promise.all([
      cityWeather(ca).catch(() => null),
      cityWeather(cb).catch(() => null)
    ]).then(list => {
      const ok = list.filter(Boolean);
      if (!ok.length) {
        grid.innerHTML = '<p class="muted">天气没取到，可能是断网了。等会儿再点刷新。</p>';
        return;
      }
      let diffLine = "";
      if (list[0] && list[1]) {
        const dh = (list[0].offset - list[1].offset) / 3600;
        diffLine = dh === 0 ? "两座城市没有时差，此刻是同一个时间。" :
          "两座城市相差 " + Math.abs(dh) + " 小时" + (dh > 0 ? "（" + esc(ca) + " 更早）" : "（" + esc(cb) + " 更早）") + "。";
      }
      const html = list.map(w => {
        if (!w) return '<div class="wx"><p class="wx-city">—</p><p class="wx-desc">这座城市的天气没取到</p></div>';
        const m = WX[w.code] || ["天气不明", "🌡"];
        return '<div class="wx">' +
          '<p class="wx-city">' + esc(w.city) + "</p>" +
          '<div class="wx-line"><span class="wx-temp">' + w.temp + "°</span>" +
          '<span class="wx-desc">' + m[1] + " " + m[0] + "</span></div>" +
          '<p class="wx-meta">' + w.lo + "° ~ " + w.hi + "° · 体感 " + w.feels + "° · 当地 " + cityClock(w.offset) + "</p>" +
          "</div>";
      }).join("") + (diffLine ? '<p class="muted" style="grid-column:1/-1;margin:6px 0 0">' + diffLine + "</p>" : "");
      grid.innerHTML = html;
      wxCache = { sig: sig, html: html, ts: Date.now() };
    }).finally(() => { wxBusy = false; });
  }

  /* ---------- 设置 ---------- */
  function renderSettings() {
    const p = Store.d.profile;
    $("#setAName").value = p.aName || "";
    $("#setBName").value = p.bName || "";
    $("#setStart").value = p.startDate || "";
    $("#setMeet").value = p.meetDate || "";
    $("#setCityA").value = p.cityA || "";
    $("#setCityB").value = p.cityB || "";
    $("#setPetName").value = p.petName || "";
    $("#setTruth").value = Store.d.tasks.truth || "";
    $("#setDare").value = Store.d.tasks.dare || "";
    $("#setIntimate").value = Store.d.tasks.intimate || "";
  }

  function bindSettings() {
    $("#btnSaveProfile").onclick = () => {
      const p = Store.d.profile;
      p.aName = $("#setAName").value.trim() || "我";
      p.bName = $("#setBName").value.trim() || "TA";
      p.startDate = $("#setStart").value;
      p.meetDate = $("#setMeet").value;
      p.cityA = $("#setCityA").value.trim();
      p.cityB = $("#setCityB").value.trim();
      p.petName = $("#setPetName").value.trim() || "小团子";
      Store.save();
      toast("存好了");
      wxCache = null;
      refresh();
    };

    $("#btnSaveTasks").onclick = () => {
      Store.d.tasks.truth = $("#setTruth").value;
      Store.d.tasks.dare = $("#setDare").value;
      Store.d.tasks.intimate = $("#setIntimate").value;
      Store.save();
      toast("任务库更新了，下一局生效");
    };

    $("#btnExport").onclick = () => {
      const blob = new Blob([Store.exportJSON()], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "weweb-backup-" + today().replace(/-/g, "") + ".json";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    };

    $("#btnImport").onclick = () => $("#importFile").click();
    $("#importFile").onchange = e => {
      const f = e.target.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try {
          Store.importJSON(rd.result);
          toast("导入成功");
          refresh();
        } catch (err) {
          toast("这个文件读不了");
        }
      };
      rd.readAsText(f);
      e.target.value = "";
    };

    $("#btnWipe").onclick = () => {
      const logged = Store.isLoggedIn();
      modal({
        eyebrow: "确认一下",
        title: logged ? "清空这台设备的缓存？" : "要清空全部内容吗",
        text: logged
          ? "只会清掉这台浏览器里的本地数据（含本机冷静室笔记），云端共享内容会马上重新拉回来。"
          : "时光轴、愿望池、宠物、棋局都会消失，清完没法恢复。建议先导出备份。",
        actions: [
          { label: "算了" },
          { label: "确定清空", primary: true, onClick: () => { Store.reset(); toast(logged ? "正在从云端拉回" : "已清空"); refresh(); } }
        ]
      });
    };
  }

  function bindSyncUI() {
    const badge = $("#syncBadge");
    if (badge) badge.onclick = () => navigate("settings");

    const passInp = $("#syncPass");
    const apiInp = $("#syncApiBase");
    const btnLogin = $("#btnSyncLogin");

    btnLogin.onclick = () => {
      const pass = passInp.value;
      if (!pass.trim()) {
        if (Store.isLoggedIn()) { Store.syncNow(); return; }
        toast("先输入你们设定的同步口令");
        return;
      }
      btnLogin.disabled = true;
      Store.login(pass, apiInp.value)
        .then(() => {
          passInp.value = "";
          toast(Store.status === "synced" ? "连上了，数据已同步" : "已登录，联网后会自动同步");
        })
        .catch(err => {
          toast(err && err.message ? err.message : "口令不对");
        })
        .finally(() => { btnLogin.disabled = false; Store.paintStatus(); });
    };

    passInp.onkeydown = e => { if (e.key === "Enter") btnLogin.click(); };
    if (apiInp) {
      try { apiInp.value = localStorage.getItem("weweb.apiBase") || window.WEWEB_DEFAULT_API || ""; } catch (e) { apiInp.value = window.WEWEB_DEFAULT_API || ""; }
    }

    $("#btnSyncNow").onclick = () => {
      if (!Store.isLoggedIn()) { toast("先输入口令连接同步"); return; }
      Store.syncNow().then(() => toast(Store.status === "synced" ? "已同步最新内容" : "暂时没连上，稍后自动重试"));
    };

    $("#btnSyncLogout").onclick = () => {
      Store.logout();
      toast("这台设备已断开同步，本地内容保留");
    };

    window.addEventListener("weweb:applied", () => {
      Store.paintStatus();
      const modalEl = $("#modal");
      if (modalEl && !modalEl.hidden) return; // 弹层打开时不打断
      const active = document.activeElement;
      const typingEl = active && (active.tagName === "TEXTAREA" ||
        (active.tagName === "INPUT" && ["button", "submit", "checkbox", "radio"].indexOf(active.type) === -1));
      if (typingEl) {
        // 输入中不整体重绘当前表单页，避免光标跳走或正在填的内容闪动；首页与信号卡局部刷新
        renderHome();
        const v = currentView();
        if (v === "chess" || v === "box") refresh();
      } else {
        refresh();
      }
    });
  }

  function mySide() {
    try {
      const v = localStorage.getItem("weweb.chess.side");
      return v === "b" ? "b" : "a";
    } catch (e) { return "a"; }
  }

  function setMySide(side) {
    if (side !== "a" && side !== "b") return;
    try { localStorage.setItem("weweb.chess.side", side); } catch (e) {}
    if (window.Chess && Chess.setMySide) Chess.setMySide(side);
    if (window.Connect) Connect.render();
    if (currentView() === "box" && window.Play) Play.render();
  }

  /* ---------- 启动 ---------- */
  function init() {
    Store.load();

    $$(".nav-item").forEach(b => {
      b.onclick = () => navigate(b.dataset.view);
    });

    registerView("home", { render: renderHome });
    registerView("settings", { render: renderSettings });

    bindSettings();
    bindSyncUI();

    $("#btnWeather").onclick = () => { wxCache = null; wxBusy = false; renderWeather(); };

    $("#btnWrite").onclick = () => {
      navigate("timeline");
      if (window.Timeline) Timeline.focusComposer("a");
    };
    $("#btnTodayBox").onclick = () => {
      navigate("box");
      if (window.Box) Box.openToday();
    };

    // 各模块初始化（Connect/Play 自带幂等保护）
    ["Timeline", "Box", "Calm", "Wish", "Pet", "Chess", "Connect", "Play"].forEach(k => {
      if (window[k] && typeof window[k].init === "function") window[k].init();
    });

    navigate("home");
    Store.initCloud();

    if (!Store.d.profile.startDate) {
      setTimeout(() => {
        modal({
          eyebrow: "先认识一下",
          title: "你们俩，叫什么",
          html:
            '<div class="form-grid" style="margin:6px 0 4px">' +
            '<label class="field"><span>我的名字</span><input class="inp" id="obA" maxlength="8" placeholder="我" /></label>' +
            '<label class="field"><span>TA 的名字</span><input class="inp" id="obB" maxlength="8" placeholder="TA" /></label>' +
            '<label class="field"><span>在一起的第一天</span><input class="inp" id="obD" type="date" /></label>' +
            '<label class="field"><span>宠物叫什么</span><input class="inp" id="obP" maxlength="8" placeholder="小团子" /></label>' +
            "</div>",
          actions: [
            {
              label: "这台是新手机，去连接同步",
              onClick: () => {
                navigate("settings");
                setTimeout(() => { const el = $("#syncPass"); if (el) el.focus(); }, 120);
              }
            },
            {
              label: "先自己填，就这样开始", primary: true, onClick: () => {
              const p = Store.d.profile;
              p.aName = ($("#obA").value || "我").trim();
              p.bName = ($("#obB").value || "TA").trim();
              p.startDate = $("#obD").value || today();
              p.petName = ($("#obP").value || "小团子").trim();
              Store.save();
              refresh();
              toast("开始记录啦");
            }
            }
          ]
        });
      }, 400);
    }

    if (Store.isMemoryOnly()) {
      setTimeout(() => toast("这个浏览器不让存数据，刷新就没了"), 1600);
    }
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    $, $$, esc, pad, today, dayStr, parseDay, dayDiff, fmtDay, fmtDayWeek, fmtTime, uid, pick,
    toast, modal, registerView, navigate, refresh, currentView, renderHome, renderWeather,
    mySide, setMySide
  };
})();
