/* ============================================================
   数据层：
   - 未连接云端时：和原来一样只存本机 localStorage
   - 连接 Cloudflare 后：本地立即生效 + 后台自动同步到 Workers/D1
   - 冷静室 calm 只存在本机，绝不上传
   ============================================================ */
window.Store = (function () {
  const KEY = "weweb.v1";
  const TOKEN_KEY = "weweb.token";
  const DIRTY_KEY = "weweb.dirty";
  const APIBASE_KEY = "weweb.apiBase";
  const LASTSYNC_KEY = "weweb.lastSync";
  const PPHOTO_PREFIX = "weweb.pphoto.";

  const Merge = window.WewebMerge;
  const SHARED_KEYS = ["profile", "box", "pet", "chess", "tasks", "entries", "wishes", "deleted", "_meta"];

  let token = "";
  let dirty = false;
  let firstMerge = false;
  let localRev = 0;
  let snap = {};
  let pushTimer = null;
  let pollTimer = null;
  let syncRunning = null;
  let syncAgain = false;
  let memoryOnly = false;
  let mem = null;

  function defaults() {
    return {
      profile: {
        aName: "我", bName: "TA", startDate: "", meetDate: "",
        cityA: "深圳", cityB: "南宁", petName: "小团子"
      },
      entries: [],
      box: { date: "", index: -1, opened: false, doneDates: [] },
      calm: [], // 只存本机
      wishes: [],
      pet: { fedDate: "", feedCount: 0, petSeq: 0, skin: "cream", gesture: null },
      chess: null,
      tasks: { truth: "", dare: "", intimate: "" },
      _meta: {},
      deleted: { entries: {}, wishes: {} }
    };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function merge(base, patch) {
    if (!patch || typeof patch !== "object") return base;
    Object.keys(patch).forEach(k => {
      const v = patch[k];
      if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
        merge(base[k], v);
      } else {
        base[k] = v;
      }
    });
    return base;
  }

  function snapshotAll() {
    snap = {};
    SHARED_KEYS.forEach(k => { snap[k] = JSON.stringify(api.d[k]); });
  }

  function setDirty(v) {
    dirty = v;
    try { localStorage.setItem(DIRTY_KEY, v ? "1" : "0"); } catch (e) {}
  }

  function persistLocal() {
    try {
      localStorage.setItem(KEY, JSON.stringify(api.d));
    } catch (e) {
      memoryOnly = true;
      mem = clone(api.d);
      if (window.App && App.toast) App.toast("本机存储快满了，导出备份后可清理旧内容");
    }
  }

  function apiBase() {
    try {
      const v = (localStorage.getItem(APIBASE_KEY) || "").replace(/\/+$/, "");
      if (v) return v;
    } catch (e) {}
    return String(window.WEWEB_DEFAULT_API || "").replace(/\/+$/, "");
  }

  function apiFetch(method, path, body, timeoutMs) {
    const base = apiBase();
    if (!base && /\.github\.io$/i.test(location.hostname)) {
      return Promise.reject(Object.assign(
        new Error("当前是网页版（GitHub Pages），请在下方「同步服务器地址」填入接口地址后再连接"),
        { status: 0 }
      ));
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers["Authorization"] = "Bearer " + token;

    return fetch(base + path, {
      method: method,
      headers: headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal
    }).then(r => r.text().then(text => {
      let j = null;
      try { j = text ? JSON.parse(text) : {}; } catch (e) {
        j = { error: !r.ok ? "同步服务器地址不对或暂不可用（HTTP " + r.status + "）" : "响应格式不对" };
      }
      if (!r.ok) {
        const err = new Error((j && j.error) || ("请求失败 HTTP " + r.status));
        err.status = r.status;
        throw err;
      }
      return j;
    })).catch(e => {
      if (e && e.name === "AbortError") {
        const err = new Error("连接服务器超时");
        err.status = 0;
        throw err;
      }
      if (e && e.status !== undefined) throw e;
      const err = new Error("连不上同步服务器");
      err.status = 0;
      throw err;
    }).finally(() => clearTimeout(timer));
  }

  function setStatus(st, detail) {
    api.status = st;
    api.statusDetail = detail || "";
    paintStatus();
  }

  function paintStatus() {
    const badge = document.getElementById("syncBadge");
    const map = {
      "local": ["本机模式", ""],
      "needLogin": ["需重新登录", "err"],
      "syncing": ["同步中…", "busy"],
      "synced": ["已同步", "ok"],
      "offline": ["离线·待同步", "err"]
    };
    const item = map[api.status] || map.local;

    if (badge) {
      badge.textContent = item[0];
      badge.className = "sync-badge" + (item[1] ? " is-" + item[1] : "");
    }

    const stText = document.getElementById("syncStateText");
    if (stText) {
      const label = {
        "local": "未连接云端",
        "needLogin": "口令失效，需重新登录",
        "syncing": "正在同步…",
        "synced": "已连接 · 云端同步正常",
        "offline": "暂时连不上云端"
      }[api.status] || "未连接云端";
      stText.textContent = label;
    }

    const detail = document.getElementById("syncDetail");
    if (detail) {
      let s = "";
      if (api.status === "local") {
        s = "当前数据只存在这台浏览器里。连接上方口令后，两台手机就能互相同步。";
      } else if (api.lastSyncAt) {
        s = "上次同步成功：" + App.fmtTime(api.lastSyncAt) + "。两人同时写会按条目自动合并，不会互相覆盖。";
      } else {
        s = "已保存登录状态，打开页面时会自动同步。";
      }
      if (api.status === "offline" && api.statusDetail) s += "（" + api.statusDetail + "）";
      detail.textContent = s;
    }
  }

  function putPending(pid, dataUrl) {
    api.photoCache[pid] = dataUrl;
    try { localStorage.setItem(PPHOTO_PREFIX + pid, dataUrl); } catch (e) {}
  }

  function makePid(seed) {
    const base = String(seed || "").replace(/[^A-Za-z0-9_-]/g, "");
    return ("p" + base + Date.now().toString(36)).slice(0, 70);
  }

  /* 把本地新出现的照片（包括旧版本直接存在 entry.photo 的）转为 photoId + 待上传文件 */
  function migrateEntryPhotos() {
    api.d.entries.forEach(e => {
      if (e && typeof e.photo === "string" && e.photo.indexOf("data:image") === 0) {
        const pid = e.photoId || makePid(e.id);
        putPending(pid, e.photo);
        e.photoId = pid;
        delete e.photo;
        e.updatedAt = Date.now();
      }
    });
  }

  function diffAndStamp() {
    const now = Date.now();

    Merge.SCALARS.forEach(k => {
      const cur = JSON.stringify(api.d[k]);
      if (cur !== snap[k]) api.d._meta[k] = now;
    });

    Merge.LISTS.forEach(k => {
      const oldArr = JSON.parse(snap[k] || "[]");
      const oldMap = {};
      oldArr.forEach(it => { if (it && it.id) oldMap[it.id] = it; });
      const seen = {};
      let listChanged = false;

      api.d[k].forEach(it => {
        if (!it || !it.id) return;
        seen[it.id] = true;
        const old = oldMap[it.id];
        if (!old || JSON.stringify(old) !== JSON.stringify(it)) {
          if (!old || Number(it.updatedAt || 0) === Number(old.updatedAt || 0)) it.updatedAt = now;
          listChanged = true;
        }
      });

      Object.keys(oldMap).forEach(id => {
        if (!seen[id]) {
          if (!api.d.deleted || typeof api.d.deleted !== "object") api.d.deleted = { entries: {}, wishes: {} };
          if (!api.d.deleted[k]) api.d.deleted[k] = {};
          api.d.deleted[k][id] = now;
          listChanged = true;
        }
      });

      if (listChanged) api.d._meta[k] = now;
    });
  }

  function adoptShared(sharedData, mergeIntoCurrent) {
    const localCalm = Array.isArray(api.d.calm) ? api.d.calm : [];
    const incoming = Merge.toShared(sharedData || {});
    if (mergeIntoCurrent) {
      const merged = Merge.mergeShared(incoming, Merge.toShared(api.d));
      SHARED_KEYS.forEach(k => { api.d[k] = merged[k]; });
    } else {
      SHARED_KEYS.forEach(k => { api.d[k] = clone(incoming[k]); });
    }
    api.d.calm = localCalm;
    snapshotAll();
    persistLocal();
  }

  function localStorageKeysWithPrefix(prefix) {
    const keys = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) keys.push(k);
      }
    } catch (e) {}
    return keys;
  }

  async function uploadPendingPhotos() {
    const keys = localStorageKeysWithPrefix(PPHOTO_PREFIX);
    for (const k of keys) {
      const pid = k.slice(PPHOTO_PREFIX.length);
      const data = localStorage.getItem(k);
      if (!data) continue;
      await apiFetch("POST", "/api/photo", { id: pid, data: data }, 30000);
      try { localStorage.removeItem(k); } catch (e) {}
      api.photoCache[pid] = data;
    }
  }

  async function runSyncCycle() {
    const startRev = localRev;
    await uploadPendingPhotos();

    const remote = await apiFetch("GET", "/api/state", undefined, 20000);
    let result;

    if (!remote.data || !remote.version) {
      result = await apiFetch("PUT", "/api/state", { data: Merge.toShared(api.d) }, 30000);
      firstMerge = false;
    } else if (firstMerge && api.d.entries.length === 0 && api.d.wishes.length === 0) {
      // 全新手机首次连接且本机没有任何日记/愿望：直接采用云端数据，不覆盖 TA 的资料
      firstMerge = false;
      result = { version: remote.version, data: remote.data, updatedAt: remote.updatedAt };
    } else if (!dirty && !firstMerge) {
      // 本地没有未上传修改：直接拉取云端结果，省去一次写库（飞行棋轮询更轻量）
      result = { version: remote.version, data: remote.data, updatedAt: remote.updatedAt };
    } else {
      const localShared = Merge.toShared(api.d);
      const payload = Merge.mergeShared(remote.data, localShared);
      if (firstMerge) {
        // 全新手机首次连接：没填过纪念日/名字的默认资料不覆盖云端已有资料（字段和时间戳成对替换）
        const localUntouchedProfile = !api.d.profile.startDate && api.d.profile.aName === "我" && api.d.profile.bName === "TA";
        if (localUntouchedProfile) {
          payload.profile = clone(remote.data.profile);
          payload._meta.profile = (remote.data._meta && remote.data._meta.profile) || 0;
        }
        ["box", "pet", "chess", "tasks"].forEach(k => {
          if (!localShared._meta[k] && remote.data[k] !== undefined) {
            payload[k] = clone(remote.data[k]);
            payload._meta[k] = (remote.data._meta && remote.data._meta[k]) || 0;
          }
        });
      }
      result = await apiFetch("PUT", "/api/state", { data: payload }, 30000);
      firstMerge = false;
    }

    const changedDuringSync = localRev !== startRev;
    const beforeText = JSON.stringify(api.d);
    adoptShared(result.data, changedDuringSync);

    if (changedDuringSync) {
      localRev++;
      setDirty(true);
      syncAgain = true;
    } else {
      setDirty(false);
    }

    api.lastSyncAt = Date.now();
    try { localStorage.setItem(LASTSYNC_KEY, String(api.lastSyncAt)); } catch (e) {}

    if (beforeText !== JSON.stringify(api.d) || (window.App && App.currentView() === "home")) {
      window.dispatchEvent(new CustomEvent("weweb:applied"));
    }
  }

  function syncNow() {
    if (!token) {
      setStatus("needLogin");
      return Promise.resolve();
    }
    if (syncRunning) {
      syncAgain = true;
      return syncRunning;
    }

    setStatus("syncing");
    syncRunning = (async () => {
      try {
        do {
          syncAgain = false;
          await runSyncCycle();
        } while (syncAgain && token);
        if (token) setStatus("synced");
      } catch (e) {
        if (e && e.status === 401) {
          token = "";
          try { localStorage.removeItem(TOKEN_KEY); } catch (err) {}
          stopPolling();
          setStatus("needLogin", e.message);
          if (window.App && App.toast) App.toast("同步登录失效了，请重新输入口令");
        } else {
          setStatus("offline", e && e.message ? e.message : "网络异常");
        }
      } finally {
        syncRunning = null;
      }
    })();

    return syncRunning;
  }

  function schedulePush() {
    clearTimeout(pushTimer);
    if (!token) return;
    pushTimer = setTimeout(() => { syncNow(); }, 800);
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  function startPolling() {
    stopPolling();
    let lastRun = Date.now();
    // 每秒检查一次是否到轮询时间：飞行棋页或有未结算棋步时 2 秒一次，平时 4.5 秒一次（隔空互动及时送达）。
    // 弹窗打开时仍继续后台拉取（页面 DOM 有 weweb:applied 的弹窗保护，不会被重绘打断）。
    pollTimer = setInterval(() => {
      if (!token || document.hidden) { lastRun = Date.now(); return; }
      const chessEl = document.getElementById("view-chess");
      const inChess = !!(chessEl && chessEl.classList.contains("is-active"));
      const hasPending = !!(api.d && api.d.chess && api.d.chess.pending);
      const gap = (inChess || hasPending) ? 2000 : 4500;
      if (Date.now() - lastRun >= gap) {
        lastRun = Date.now();
        syncNow();
      }
    }, 1000);
  }

  const api = {
    d: null,
    status: "local",
    statusDetail: "",
    lastSyncAt: 0,
    photoCache: {},

    load() {
      const base = defaults();
      let raw = null;
      try { raw = localStorage.getItem(KEY); } catch (e) { memoryOnly = true; }
      if (raw) {
        try { merge(base, JSON.parse(raw)); } catch (e) {}
      } else if (memoryOnly && mem) {
        merge(base, mem);
      }

      const oldEntries = Array.isArray(base.entries) ? clone(base.entries) : [];
      const shared = Merge.toShared(base);
      SHARED_KEYS.forEach(k => { base[k] = shared[k]; });

      // 把旧版直接存在 entry.photo 里的照片迁到独立的待上传存储
      oldEntries.forEach((oe, idx) => {
        if (oe && typeof oe.photo === "string" && oe.photo.indexOf("data:image") === 0) {
          const target = api.d.entries.find(e => e.id === oe.id) || api.d.entries[idx];
          if (target) {
            const pid = target.photoId || makePid(target.id);
            putPending(pid, oe.photo);
            target.photoId = pid;
          }
        }
      });

      api.d = base;

      try {
        token = localStorage.getItem(TOKEN_KEY) || "";
        dirty = localStorage.getItem(DIRTY_KEY) === "1";
        api.lastSyncAt = Number(localStorage.getItem(LASTSYNC_KEY) || 0) || 0;
      } catch (e) {}

      snapshotAll();
      persistLocal();
      return api.d;
    },

    save() {
      migrateEntryPhotos();
      diffAndStamp();
      snapshotAll();
      persistLocal();
      localRev++;
      setDirty(true);
      schedulePush();
      return true;
    },

    saveNow() {
      api.save();
      clearTimeout(pushTimer);
      return syncNow();
    },

    isMemoryOnly() { return memoryOnly; },
    isLoggedIn() { return !!token; },
    isDirty() { return dirty; },

    login(password, customBase) {
      if (customBase !== undefined) {
        const v = String(customBase || "").trim().replace(/\/+$/, "");
        try {
          if (v) localStorage.setItem(APIBASE_KEY, v);
          else localStorage.removeItem(APIBASE_KEY);
        } catch (e) {}
      }
      setStatus("syncing");
      return apiFetch("POST", "/api/login", { password: password }).then(res => {
        token = res.token;
        try { localStorage.setItem(TOKEN_KEY, token); } catch (e) {}
        firstMerge = true;
        setDirty(true);
        startPolling();
        return syncNow();
      }).then(() => {
        if (!token) throw new Error("登录未成功");
      });
    },

    logout() {
      token = "";
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
      stopPolling();
      clearTimeout(pushTimer);
      setStatus("local");
    },

    syncNow: syncNow,
    paintStatus: paintStatus,

    initCloud() {
      paintStatus();
      window.addEventListener("online", () => { if (token) syncNow(); });
      document.addEventListener("visibilitychange", () => { if (!document.hidden && token) syncNow(); });
      if (token) {
        startPolling();
        syncNow();
      }
    },

    putLocalPhoto: putPending,

    getLocalPhoto(pid) {
      if (api.photoCache[pid]) return api.photoCache[pid];
      try {
        const s = localStorage.getItem(PPHOTO_PREFIX + pid);
        if (s) { api.photoCache[pid] = s; return s; }
      } catch (e) {}
      return null;
    },

    fetchPhoto(pid) {
      const cached = api.getLocalPhoto(pid);
      if (cached) return Promise.resolve(cached);
      if (!token) return Promise.reject(new Error("登录同步后可查看云端照片"));
      return apiFetch("GET", "/api/photo/" + encodeURIComponent(pid), undefined, 30000).then(r => {
        api.photoCache[pid] = r.data;
        return r.data;
      });
    },

    reset() {
      api.d = defaults();
      localStorageKeysWithPrefix(PPHOTO_PREFIX).forEach(k => {
        try { localStorage.removeItem(k); } catch (e) {}
      });
      try { localStorage.removeItem(KEY); } catch (e) {}
      snapshotAll();
      persistLocal();
      if (token) {
        setDirty(false);
        syncNow();
      } else {
        setDirty(false);
      }
    },

    exportJSON() {
      return JSON.stringify({ app: "weweb", version: 2, exportedAt: new Date().toISOString(), data: api.d }, null, 2);
    },

    importJSON(text) {
      const obj = JSON.parse(text);
      const patch = obj && obj.data ? obj.data : obj;
      if (!patch || typeof patch !== "object") throw new Error("文件内容不对");
      api.d = merge(defaults(), patch);
      api.save();
      return true;
    }
  };

  return api;
})();
