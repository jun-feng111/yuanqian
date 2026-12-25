/* ============================================================
   时光轴：每天各留一句话 + 心情 + 可选照片
   照片单独上传（按 photoId 引用），文字和照片引用同步上云
   ============================================================ */
window.Timeline = (function () {
  let who = "a";
  let mood = "";
  let photoData = "";

  function renderMoods() {
    const row = App.$("#moodRow");
    row.innerHTML = DATA.moods.map(m =>
      '<button class="mood' + (m.e === mood ? " is-active" : "") + '" data-mood="' + m.e + '" title="' + App.esc(m.t) + '">' + m.e + "</button>"
    ).join("");
    App.$$(".mood", row).forEach(b => {
      b.onclick = () => {
        mood = mood === b.dataset.mood ? "" : b.dataset.mood;
        renderMoods();
      };
    });
  }

  function setWho(w) {
    who = w;
    App.$$("#whoSwitch .who").forEach(b => b.classList.toggle("is-active", b.dataset.who === w));
  }

  function compress(file, cb) {
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        let max = 960;
        let quality = 0.78;
        let result = "";
        for (let i = 0; i < 7; i++) {
          let w = img.width, h = img.height;
          const k = Math.min(1, max / Math.max(w, h));
          w = Math.max(1, Math.round(w * k));
          h = Math.max(1, Math.round(h * k));
          const cv = document.createElement("canvas");
          cv.width = w; cv.height = h;
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          result = cv.toDataURL("image/jpeg", quality);
          if (result.length <= 340000) break;
          quality = Math.max(0.5, quality * 0.8);
          if (quality <= 0.55) max = Math.round(max * 0.82);
        }
        cb(result);
      };
      img.onerror = () => cb("");
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  }

  function fillRemotePhotos(root) {
    const boxes = App.$$("[data-pid-box]", root);
    boxes.forEach(box => {
      const pid = box.getAttribute("data-pid-box");
      if (!pid) return;
      box.textContent = "照片加载中…";
      Store.fetchPhoto(pid).then(dataUrl => {
        if (!box.isConnected) return;
        const img = document.createElement("img");
        img.className = "tl-photo";
        img.loading = "lazy";
        img.alt = "当天照片";
        img.src = dataUrl;
        box.replaceWith(img);
      }).catch(() => {
        if (!box.isConnected) return;
        box.textContent = Store.isLoggedIn() ? "照片还没同步过来，点这里重试" : "登录同步后可查看这张照片（点这里重试）";
        box.onclick = () => fillRemotePhotos(box.parentElement || root);
      });
    });
  }

  function renderTimeline() {
    const wrap = App.$("#timeline");
    const list = Store.d.entries.slice().sort((a, b) => b.ts - a.ts);
    const p = Store.d.profile;

    App.$("#entryCount").textContent = list.length ? "共 " + list.length + " 条" : "";

    if (!list.length) {
      wrap.innerHTML = '<p class="empty">第一条，就从今天开始吧。</p>';
      return;
    }

    const groups = [];
    list.forEach(e => {
      const g = groups[groups.length - 1];
      if (g && g.date === e.date) g.items.push(e);
      else groups.push({ date: e.date, items: [e] });
    });

    wrap.innerHTML = groups.map(g => {
      let label = App.fmtDayWeek(g.date);
      if (p.startDate) {
        const n = App.dayDiff(p.startDate, g.date);
        if (n >= 0) label += " · 第 " + (n + 1) + " 天";
      }
      const items = g.items.map(e => {
        const src = e.photo || (e.photoId ? Store.getLocalPhoto(e.photoId) : "");
        const pidAttr = e.photoId ? App.esc(e.photoId) : "";
        const photoHtml = src
          ? '<img class="tl-photo" src="' + src + '" alt="当天照片" loading="lazy" />'
          : (pidAttr ? '<div class="tl-photo-wait" data-pid-box="' + pidAttr + '">照片加载中…</div>' : "");
        return '<article class="tl-item" data-who="' + e.who + '" data-id="' + e.id + '">' +
          '<div class="tl-card">' +
          '<div class="tl-top">' +
          '<span class="tl-who">' + App.esc(e.who === "a" ? p.aName : p.bName) + "</span>" +
          '<span class="tl-mood">' + (e.mood || "") + "</span>" +
          '<span class="tl-time">' + App.fmtTime(e.ts) + "</span>" +
          "</div>" +
          (e.text ? '<p class="tl-text">' + App.esc(e.text) + "</p>" : "") +
          photoHtml +
          "</div>" +
          '<button class="tl-del" title="删掉这条">×</button>' +
          "</article>";
      }).join("");
      return '<div class="tl-day"><p class="tl-day-label">' + App.esc(label) + "</p>" + items + "</div>";
    }).join("");

    fillRemotePhotos(wrap);

    App.$$(".tl-del", wrap).forEach(btn => {
      btn.onclick = () => {
        const id = btn.closest(".tl-item").dataset.id;
        Store.d.entries = Store.d.entries.filter(x => x.id !== id);
        // 云端删除标记写在 Store.d.deleted 里，由 Store.save() 统一维护
        const snapBefore = Store.d.deleted;
        Store.d.deleted = JSON.parse(JSON.stringify(snapBefore || { entries: {}, wishes: {} }));
        if (!Store.d.deleted.entries) Store.d.deleted.entries = {};
        Store.d.deleted.entries[id] = Date.now();
        Store.save();
        renderTimeline();
        App.toast("删掉了");
      };
    });
  }

  function render() {
    renderMoods();
    setWho(who);
    renderTimeline();
  }

  function resetComposer() {
    mood = "";
    photoData = "";
    App.$("#entryText").value = "";
    App.$("#photoName").textContent = "";
    App.$("#entryPhoto").value = "";
    renderMoods();
  }

  function focusComposer(w) {
    if (w) setWho(w);
    setTimeout(() => App.$("#entryText").focus(), 260);
  }

  function init() {
    App.$$("#whoSwitch .who").forEach(b => {
      b.onclick = () => setWho(b.dataset.who);
    });

    App.$("#entryPhoto").onchange = e => {
      const f = e.target.files[0];
      if (!f) return;
      App.$("#photoName").textContent = "处理中…";
      compress(f, data => {
        photoData = data;
        App.$("#photoName").textContent = data ? "已附上一张" : "这张图读不了";
      });
    };

    App.$("#btnSaveEntry").onclick = () => {
      const text = App.$("#entryText").value.trim();
      if (!text && !photoData && !mood) {
        App.toast("写点什么再记吧");
        return;
      }
      const id = App.uid();
      const entry = {
        id: id,
        who: who,
        mood: mood,
        text: text,
        date: App.today(),
        ts: Date.now(),
        updatedAt: Date.now()
      };
      if (photoData) {
        const pid = ("p" + id).slice(0, 70);
        Store.putLocalPhoto(pid, photoData);
        entry.photoId = pid;
      }
      Store.d.entries.push(entry);
      Store.save();
      resetComposer();
      renderTimeline();
      App.toast(Store.isLoggedIn() ? "记下了，会自动同步给 TA" : "记下了");
      if (window.Pet && Pet.onAction) Pet.onAction();
      App.renderHome();
    };

    App.registerView("timeline", { render: render });
  }

  return { init, render, focusComposer };
})();
