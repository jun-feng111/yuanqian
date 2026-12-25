/* ============================================================
   时光轴：每天各留一句话 + 心情 + 可选照片 + 语音悄悄话
   以及「时光胶囊」：写给未来的信，到约定日期才能拆火漆印
   - 语音用 Web Audio 录 PCM 编码为 WAV（iOS / 安卓 / 桌面全兼容），
     与照片共用 /api/photo 分块上传（audioId 引用，绝不进 shared JSON）
   ============================================================ */
window.Timeline = (function () {
  let who = "a";
  let mood = "";
  let photoData = "";

  // 录音状态
  let recActive = false;
  let recStart = 0;
  let recTimer = null;
  let recStream = null;
  let recCtx = null;
  let recProc = null;
  let recChunks = [];
  let audioData = null; // { dataUrl, dur }

  // 播放器单例
  let curAudio = null;
  let curAid = "";

  function sfx(n) { if (window.SoundFx) SoundFx.play(n); }

  function renderMoods() {
    const row = App.$("#moodRow");
    if (!row) return;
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

  /* ================= 语音悄悄话 ================= */
  const BARS = [5, 11, 8, 16, 13, 20, 9, 15, 22, 12, 18, 8, 14, 20, 10, 6];

  function voicePillHtml(aid, dur, extraLabel) {
    if (!aid) return "";
    const bars = BARS.map((h, i) => '<i style="height:' + h + "px;animation-delay:" + (i * 0.07).toFixed(2) + 's"></i>').join("");
    const d = Math.max(1, Math.round(Number(dur) || 3));
    return '<button type="button" class="vc-pill" data-audio-aid="' + App.esc(aid) + '" data-dur="' + d + '">' +
      '<span class="vc-play-ico"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5.5v13l10-6.5z"/></svg></span>' +
      '<span class="vc-bars">' + bars + "</span>" +
      '<span class="vc-meta">' + (extraLabel ? App.esc(extraLabel) + " · " : "") + '<b class="vc-sec">' + d + '</b>"</span>' +
      "</button>";
  }

  function paintPlayState(aid, playing) {
    App.$$("[data-audio-aid]").forEach(btn => {
      if (btn.getAttribute("data-audio-aid") === aid) btn.classList.toggle("is-playing", playing);
      else if (playing) btn.classList.remove("is-playing");
    });
  }

  function stopCurrentAudio() {
    if (curAudio) {
      try { curAudio.pause(); } catch (e) {}
    }
    if (curAid) paintPlayState(curAid, false);
    curAudio = null;
    curAid = "";
  }

  function playAudio(aid) {
    if (!aid) return;
    if (curAid === aid && curAudio) {
      if (curAudio.paused) {
        curAudio.play().then(() => paintPlayState(aid, true)).catch(() => {});
      } else {
        curAudio.pause();
        paintPlayState(aid, false);
      }
      return;
    }
    stopCurrentAudio();
    const btn = App.$('[data-audio-aid="' + aid + '"]');
    if (btn) btn.classList.add("is-loading");

    Store.fetchPhoto(aid).then(dataUrl => {
      App.$$('[data-audio-aid="' + aid + '"]').forEach(b => b.classList.remove("is-loading"));
      const au = new Audio(dataUrl);
      curAudio = au;
      curAid = aid;
      au.onended = () => { paintPlayState(aid, false); if (curAid === aid) { curAid = ""; curAudio = null; } };
      au.onpause = () => { paintPlayState(aid, false); };
      au.onerror = () => { paintPlayState(aid, false); App.toast("这段语音播放失败了，再点一次试试"); };
      au.play().then(() => { paintPlayState(aid, true); sfx("tap"); }).catch(() => {
        paintPlayState(aid, false);
        App.toast("浏览器拦了一下自动播放，再点一次即可听");
      });
    }).catch(() => {
      App.$$('[data-audio-aid="' + aid + '"]').forEach(b => b.classList.remove("is-loading"));
      App.toast(Store.isLoggedIn() ? "语音还没传过来，稍等几秒再点试试" : "本机缓存里没找到这段语音");
    });
    void btn;
  }

  /* ---------- WAV 编码（PCM16 mono，目标 16000Hz） ---------- */
  function encodeWavDataUrl(chunks, srcRate) {
    let total = 0;
    chunks.forEach(c => { total += c.length; });
    if (!total) return null;
    const all = new Float32Array(total);
    let off = 0;
    chunks.forEach(c => { all.set(c, off); off += c.length; });

    const targetRate = 16000;
    const ratio = srcRate / targetRate;
    const outLen = Math.max(1, Math.floor(all.length / ratio));
    const pcm = new Int16Array(outLen);
    const floats = new Float32Array(outLen);
    let peak = 0;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos), i1 = Math.min(all.length - 1, i0 + 1);
      const frac = pos - i0;
      const v = (all[i0] || 0) * (1 - frac) + (all[i1] || 0) * frac;
      floats[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    const gain = peak > 0.005 ? Math.min(3.5, 0.86 / peak) : 1;
    for (let i = 0; i < outLen; i++) {
      const s = Math.max(-1, Math.min(1, floats[i] * gain));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }

    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(buf);
    const wstr = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
    wstr(0, "RIFF");
    view.setUint32(4, 36 + pcm.length * 2, true);
    wstr(8, "WAVE");
    wstr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    wstr(36, "data");
    view.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);

    const bytes = new Uint8Array(buf);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return { dataUrl: "data:audio/wav;base64," + btoa(bin), samples: pcm.length, rate: targetRate };
  }

  function paintRecUI(sec) {
    const bar = App.$("#voiceBar");
    if (!bar) return;
    bar.hidden = false;
    bar.classList.add("is-recording");
    bar.innerHTML =
      '<div class="vc-rec-row"><span class="vc-rec-dot"></span><span class="vc-rec-label">正在录音…</span>' +
      '<span class="vc-rec-time">' + sec.toFixed(1) + "s</span>" +
      '<span class="vc-rec-max">/ 20s</span>' +
      '<button type="button" class="btn btn-mini btn-primary" id="btnStopRec">停止</button></div>' +
      '<div class="vc-rec-wave">' + BARS.map((h, i) => '<i style="height:' + (h + 4) + "px;animation-delay:" + (i * 0.06).toFixed(2) + 's"></i>').join("") + "</div>";
    const stopBtn = App.$("#btnStopRec");
    if (stopBtn) stopBtn.onclick = () => stopRecording(false);
  }

  function renderVoiceDraft() {
    const bar = App.$("#voiceBar");
    if (!bar || recActive) return;
    if (!audioData) {
      bar.hidden = true;
      bar.innerHTML = "";
      bar.classList.remove("is-recording");
      return;
    }
    bar.hidden = false;
    bar.classList.remove("is-recording");
    bar.innerHTML =
      '<div class="vc-draft-row">' +
      voicePillHtml("preview_local", Math.round(audioData.dur), "试听") +
      '<span class="vc-draft-ok">已录好一段悄悄话，点「记下来」就会发给 TA</span>' +
      '<button type="button" class="icon-btn" id="btnDelDraftAudio" title="删掉重录">×</button>' +
      "</div>";
    const prev = bar.querySelector('[data-audio-aid="preview_local"]');
    if (prev) {
      prev.onclick = e => {
        e.stopPropagation();
        if (curAid === "__preview__" && curAudio) {
          if (curAudio.paused) curAudio.play().catch(() => {}); else curAudio.pause();
          paintPlayState("preview_local", !curAudio.paused);
          return;
        }
        stopCurrentAudio();
        const au = new Audio(audioData.dataUrl);
        curAudio = au; curAid = "__preview__";
        au.onended = () => { prev.classList.remove("is-playing"); curAid = ""; curAudio = null; };
        au.onpause = () => prev.classList.remove("is-playing");
        au.play().then(() => prev.classList.add("is-playing")).catch(() => {});
      };
    }
    const del = App.$("#btnDelDraftAudio");
    if (del) del.onclick = () => { audioData = null; stopCurrentAudio(); renderVoiceDraft(); };
  }

  function cleanupRecStream() {
    if (recStream) {
      try { recStream.getTracks().forEach(t => t.stop()); } catch (e) {}
    }
    recStream = null;
    if (recProc) {
      try { recProc.disconnect(); } catch (e) {}
    }
    recProc = null;
    if (recCtx) {
      try { recCtx.close(); } catch (e) {}
    }
    recCtx = null;
    if (recTimer) { clearInterval(recTimer); recTimer = null; }
    recActive = false;
  }

  function stopRecording(cancelled) {
    if (!recActive) return;
    const dur = Math.max(0.5, (Date.now() - recStart) / 1000);
    const chunks = recChunks.slice();
    const srcRate = recCtx ? recCtx.sampleRate : 16000;
    cleanupRecStream();

    if (cancelled) {
      audioData = null;
      renderVoiceDraft();
      App.toast("已取消这段录音");
      return;
    }
    const res = encodeWavDataUrl(chunks, srcRate);
    if (!res || res.dataUrl.length > 1100000) {
      audioData = null;
      renderVoiceDraft();
      App.toast("这段语音太长了，录短一点点（20 秒内）再试吧");
      return;
    }
    audioData = { dataUrl: res.dataUrl, dur: Math.min(20, Math.max(1, dur)) };
    sfx("chime");
    renderVoiceDraft();
  }

  async function startRecording() {
    if (recActive) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      App.toast("当前环境不支持麦克风录音，可以直接打字留话～");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;

      recStream = stream; recCtx = ctx; recProc = proc;
      recChunks = [];
      proc.onaudioprocess = e => {
        const data = e.inputBuffer.getChannelData(0);
        recChunks.push(new Float32Array(data));
      };
      src.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);

      recActive = true;
      recStart = Date.now();
      sfx("pop");
      App.toast("开始录音啦，说给 TA 听吧（最长 20 秒）");
      paintRecUI(0);
      recTimer = setInterval(() => {
        const sec = (Date.now() - recStart) / 1000;
        const timeEl = App.$(".vc-rec-time");
        if (timeEl) timeEl.textContent = sec.toFixed(1) + "s";
        if (sec >= 20) stopRecording(false);
      }, 100);
    } catch (err) {
      cleanupRecStream();
      App.toast("麦克风没开成：在浏览器里允许麦克风权限后再试（或直接打字）");
    }
  }

  /* ================= 时光胶囊 ================= */
  function renderCapsules() {
    const wrap = App.$("#capsuleList");
    if (!wrap) return;
    const list = (Store.d.capsules || []).slice().sort((a, b) => {
      const aOpen = !a.openDate || App.today() >= a.openDate;
      const bOpen = !b.openDate || App.today() >= b.openDate;
      if (aOpen !== bOpen) return aOpen ? -1 : 1; // 可拆的排前面
      return String(a.openDate || "").localeCompare(String(b.openDate || "")) || (b.ts - a.ts);
    });

    if (!list.length) {
      wrap.innerHTML = '<div class="cp-empty">还没有时光胶囊。写一封信给未来某一天打开吧——到那天之前，连自己都拆不开火漆印。</div>';
      return;
    }

    const today = App.today();
    wrap.innerHTML = list.map(c => {
      const days = c.openDate ? App.dayDiff(today, c.openDate) : 0;
      const canOpen = !c.openDate || days <= 0;
      const fromName = c.from === "b" ? Store.d.profile.bName : Store.d.profile.aName;
      let stateTxt = "";
      if (!canOpen) stateTxt = "🔒 还有 " + days + " 天 · " + App.fmtDay(c.openDate) + " 可拆";
      else if (c.openedAt) stateTxt = "✨ 已拆封 · 随时可以回看";
      else stateTxt = "✨ 今天到期啦，快来拆信";

      return '<div class="cp-card' + (canOpen ? " is-ready" : " is-locked") + '" data-cpid="' + App.esc(c.id) + '">' +
        '<button type="button" class="cp-open" data-cact="openCap" data-id="' + App.esc(c.id) + '">' +
        '<div class="cp-envelope"><span class="cp-flap"></span><span class="cp-wax">' + (canOpen ? "✦" : "♥") + "</span></div>" +
        '<div class="cp-body">' +
        '<p class="cp-title">' + App.esc(c.title || "给未来的我们") + "</p>" +
        '<p class="cp-meta">' + App.esc(fromName || "TA") + " 封存 · " + App.esc(stateTxt) + "</p>" +
        "</div>" +
        '<span class="cp-arrow">' + (canOpen ? "拆" : "›") + "</span>" +
        "</button>" +
        "</div>";
    }).join("");
  }

  function deleteCapsule(id) {
    Store.d.capsules = (Store.d.capsules || []).filter(x => x.id !== id);
    Store.save();
    renderCapsules();
    App.toast("这颗胶囊已删掉");
  }

  function confirmDeleteCapsule(c) {
    App.modal({
      eyebrow: "确认删除",
      title: "要删掉「" + (c.title || "这颗胶囊") + "」吗？",
      text: "删掉后两边手机上的这封信都会消失，没法恢复。",
      actions: [
        { label: "留着它" },
        { label: "确认删掉", primary: true, onClick: () => { deleteCapsule(c.id); } }
      ]
    });
  }

  function openCapsuleModal(id) {
    const c = (Store.d.capsules || []).find(x => x.id === id);
    if (!c) return;
    const days = c.openDate ? App.dayDiff(App.today(), c.openDate) : 0;
    const fromName = c.from === "b" ? Store.d.profile.bName : Store.d.profile.aName;

    if (c.openDate && days > 0) {
      sfx("soft");
      App.modal({
        eyebrow: "时光胶囊 · 封印中",
        title: "还不到拆信的时候",
        html: '<div class="cp-modal-seal"><span>♥</span></div>' +
          '<p class="m-text center">这颗胶囊约定在 <b>' + App.esc(App.fmtDayWeek(c.openDate)) + '</b> 开启。<br>还有 <b>' + days + "</b> 天，把这份期待好好留给那一天吧。</p>",
        actions: [
          { label: "删掉", onClick: () => { setTimeout(() => confirmDeleteCapsule(c), 30); return false; } },
          { label: "把期待留给那一天", primary: true }
        ]
      });
      return;
    }

    if (!c.openedAt) {
      c.openedAt = Date.now();
      Store.save();
    }
    sfx("love");
    if (window.Connect) Connect.burstHearts(null, window.innerHeight * 0.35, 26, ["💌", "💗", "✨", "💕"]);
    App.modal({
      eyebrow: "时光胶囊已拆封 · " + fromName + " 写于 " + App.fmtDayWeek(App.dayStr(new Date(c.ts))).split(" ")[0],
      title: c.title || "给未来的我们",
      html: '<div class="cp-letter"><p class="cp-letter-body">' + App.esc(c.text) + '</p><p class="cp-letter-sign">—— ' + App.esc(fromName) + "，写于 " + App.esc(App.fmtDay(App.dayStr(new Date(c.ts)))) + '</p></div><p class="cp-opened-meta">拆封于 ' + App.esc(App.fmtDayWeek(App.dayStr(new Date(c.openedAt || Date.now()))).split(" ")[0]) + " · 这份心意已被好好收下</p>",
      actions: [
        { label: "删掉", onClick: () => { setTimeout(() => confirmDeleteCapsule(c), 30); return false; } },
        { label: "收进心里 ♥", primary: true }
      ]
    });
    renderCapsules();
  }

  function newCapsuleModal() {
    const defDate = App.dayStr(new Date(Date.now() + 100 * 86400000));
    const me = App.mySide ? App.mySide() : "a";
    App.modal({
      eyebrow: "Lovestruck 同款 · 时光胶囊",
      title: "封一颗时光胶囊",
      html:
        '<div class="form-grid">' +
        '<label class="field"><span>信封标题</span><input class="inp" id="capTitle" maxlength="30" value="给未来某一天打开的你们" /></label>' +
        '<label class="field"><span>开启日期（到这天才能拆开看内容）</span><input class="inp" id="capDate" type="date" value="' + defDate + '" /></label>' +
        "</div>" +
        '<div class="chip-row" style="margin:8px 0 10px">' +
        [["30 天后", 30], ["100 天后", 100], ["半年后", 182], ["一年后", 365]].map(([label, d], i) =>
          '<button type="button" class="chip' + (i === 1 ? " is-active" : "") + '" data-cap-days="' + d + '">' + label + "</button>"
        ).join("") +
        "</div>" +
        '<label class="field"><span>想对未来的我们说的话</span><textarea class="ta" id="capText" rows="5" maxlength="2000" placeholder="亲爱的未来的我们：&#10;当你读到这封信的时候……"></textarea></label>' +
        '<p class="muted small">封存人：' + App.esc(me === "b" ? Store.d.profile.bName : Store.d.profile.aName) + "（可在时光轴切换我是谁，胶囊会记录你的名字）</p>",
      actions: [
        { label: "先不封" },
        { label: "封上火漆印 ♥", primary: true, onClick: () => {
          const title = ((document.getElementById("capTitle") || {}).value || "").trim() || "给未来的我们";
          const text = ((document.getElementById("capText") || {}).value || "").trim();
          const openDate = (document.getElementById("capDate") || {}).value || "";
          if (!text) { App.toast("给未来写点什么再封吧"); return false; }
          if (!openDate) { App.toast("选一个开启日期吧"); return false; }
          const now = Date.now();
          const cap = {
            id: "cp" + App.uid(),
            title: title,
            text: text,
            openDate: openDate,
            from: me,
            openedAt: 0,
            ts: now,
            updatedAt: now
          };
          Store.d.capsules = (Store.d.capsules || []).concat([cap]);
          Store.save();
          sfx("chime");
          renderCapsules();
          App.toast("火漆印封好啦！到 " + App.fmtDay(openDate) + " 就能拆开 ♥");
        } }
      ]
    });
    const dateInp = App.$("#capDate");
    App.$$("[data-cap-days]").forEach(b => {
      b.onclick = () => {
        const d = Number(b.getAttribute("data-cap-days")) || 100;
        const dt = new Date(Date.now() + d * 86400000);
        if (dateInp) dateInp.value = App.dayStr(dt);
        App.$$("[data-cap-days]").forEach(x => x.classList.toggle("is-active", x === b));
      };
    });
    if (dateInp) dateInp.onchange = () => { App.$$("[data-cap-days]").forEach(x => x.classList.remove("is-active")); };
  }

  /* ================= 列表与主流程 ================= */
  function renderTimeline() {
    const wrap = App.$("#timeline");
    if (!wrap) return;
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
        const audioHtml = e.audioId ? '<div class="tl-audio">' + voicePillHtml(e.audioId, e.audioDur) + "</div>" : "";
        return '<article class="tl-item" data-who="' + e.who + '" data-id="' + e.id + '">' +
          '<div class="tl-card">' +
          '<div class="tl-top">' +
          '<span class="tl-who">' + App.esc(e.who === "a" ? p.aName : p.bName) + "</span>" +
          '<span class="tl-mood">' + (e.mood || "") + "</span>" +
          '<span class="tl-time">' + App.fmtTime(e.ts) + "</span>" +
          "</div>" +
          (e.text ? '<p class="tl-text">' + App.esc(e.text) + "</p>" : "") +
          audioHtml +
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
        Store.d.deleted = JSON.parse(JSON.stringify(Store.d.deleted || {}));
        if (!Store.d.deleted.entries) Store.d.deleted.entries = {};
        Store.d.deleted.entries[id] = Date.now();
        Store.save();
        sfx("soft");
        renderTimeline();
        App.toast("删掉了");
      };
    });
  }

  function render() {
    renderMoods();
    setWho(who);
    renderCapsules();
    renderTimeline();
  }

  function resetComposer() {
    mood = "";
    photoData = "";
    audioData = null;
    App.$("#entryText").value = "";
    App.$("#photoName").textContent = "";
    App.$("#entryPhoto").value = "";
    renderVoiceDraft();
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

    const btnVoice = App.$("#btnVoice");
    if (btnVoice) btnVoice.onclick = () => {
      if (recActive) stopRecording(false);
      else startRecording();
    };

    const btnCap = App.$("#btnNewCapsule");
    if (btnCap) btnCap.onclick = newCapsuleModal;

    const capList = App.$("#capsuleList");
    if (capList) capList.addEventListener("click", e => {
      const b = e.target.closest("[data-cact]");
      if (!b) return;
      const id = b.getAttribute("data-id");
      if (b.getAttribute("data-cact") === "openCap") openCapsuleModal(id);
      else if (b.getAttribute("data-cact") === "delCap") {
        deleteCapsule(id);
      }
    });

    // 全局语音胶囊点击委托（时光轴、首页今日打卡、弹窗里都能播）
    document.addEventListener("click", e => {
      const b = e.target && e.target.closest ? e.target.closest("[data-audio-aid]") : null;
      if (!b) return;
      const aid = b.getAttribute("data-audio-aid");
      if (aid && aid !== "preview_local") playAudio(aid);
    });

    App.$("#btnSaveEntry").onclick = () => {
      if (recActive) stopRecording(false);
      const text = App.$("#entryText").value.trim();
      if (!text && !photoData && !mood && !audioData) {
        App.toast("写点什么，或者录一句悄悄话再记吧");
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
      if (audioData) {
        const aid = ("a" + id).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 70);
        Store.putLocalPhoto(aid, audioData.dataUrl);
        entry.audioId = aid;
        entry.audioDur = Math.max(1, Math.round(audioData.dur));
      }
      Store.d.entries.push(entry);
      Store.save();
      sfx("chime");
      resetComposer();
      renderTimeline();
      App.renderHome();
      App.toast(Store.isLoggedIn()
        ? (entry.audioId ? "语音悄悄话已记下，会连同声音一起同步给 TA ♥" : "记下了，会自动同步给 TA")
        : "记下了");
      if (window.Pet && Pet.onAction) Pet.onAction();
    };

    App.registerView("timeline", { render: render });
  }

  return { init, render, focusComposer, voicePillHtml, playAudio, _test: { encodeWavDataUrl } };
})();
