/* ============================================================
   纯 Web Audio 合成音效 + 轻震反馈 + 本地静音记忆
   - 零外部音频文件（离线/国内网络同样秒开）
   - 首次用户交互后才创建 AudioContext，遵守浏览器自动播放策略
   - 静音开关同时关掉轻震，夜间躺被窝玩不吵人
   ============================================================ */
window.SoundFx = (function () {
  const MUTE_KEY = "weweb.mute";
  let ctx = null;
  let master = null;
  let muted = false;
  let unlocked = false;

  try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}

  function ensureCtx() {
    if (muted) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.32;
        master.connect(ctx.destination);
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      unlocked = true;
      return ctx;
    } catch (e) {
      return null;
    }
  }

  // 柔和拨弦/木琴质感音符：正弦主音 + 弱泛音 + 快速衰减包络
  function tone(freq, at, dur, type, vol, glideTo) {
    const c = ctx;
    if (!c || !master) return;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, at);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + dur);

    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol || 0.25, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);

    osc.connect(g);
    g.connect(master);
    osc.start(at);
    osc.stop(at + dur + 0.03);
  }

  // 极短的敲击/纸张摩擦噪声（用于翻牌、掷骰）
  function noise(at, dur, vol, cutoff) {
    const c = ctx;
    if (!c || !master) return;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff || 1600, at);
    const g = c.createGain();
    g.gain.setValueAtTime(vol || 0.2, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    src.start(at);
  }

  const RECIPES = {
    tap: t => { tone(660, t, 0.07, "sine", 0.12, 520); },
    pop: t => { tone(420, t, 0.11, "sine", 0.26, 860); },
    flip: t => { noise(t, 0.13, 0.18, 2400); tone(587.33, t + 0.06, 0.22, "sine", 0.18); },
    dice: t => {
      for (let i = 0; i < 5; i++) {
        noise(t + i * 0.065, 0.04, 0.22, 2000 + i * 150);
        tone(220 + Math.random() * 90, t + i * 0.065, 0.04, "triangle", 0.12);
      }
    },
    step: t => { tone(523.25, t, 0.07, "triangle", 0.14); },
    chime: t => { tone(880, t, 0.5, "sine", 0.2); tone(1318.5, t + 0.11, 0.55, "sine", 0.16); },
    love: t => {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, t + i * 0.085, 0.65, "sine", 0.2));
    },
    kiss: t => { tone(700, t, 0.12, "sine", 0.2, 1150); tone(1046.5, t + 0.13, 0.4, "sine", 0.18); },
    heartbeat: t => {
      tone(78, t, 0.16, "sine", 0.45, 52);
      tone(72, t + 0.22, 0.2, "sine", 0.36, 48);
    },
    win: t => {
      [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5].forEach((f, i) => {
        tone(f, t + i * 0.1, i === 5 ? 0.8 : 0.25, "triangle", 0.2);
      });
    },
    soft: t => { tone(440, t, 0.18, "sine", 0.12); }
  };

  function play(name) {
    if (muted) return;
    const c = ensureCtx();
    if (!c || c.state === "suspended") {
      // 还没解锁声音（例如纯后台收到消息时）：不硬播，避免控制台报错
      return;
    }
    try {
      const fn = RECIPES[name] || RECIPES.pop;
      fn(c.currentTime + 0.005);
    } catch (e) {}
  }

  function buzz(pattern) {
    if (muted) return;
    try {
      if (navigator.vibrate) navigator.vibrate(pattern || 12);
    } catch (e) {}
  }

  function toggle() {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
    if (!muted) play("chime");
    paintBtn();
    return muted;
  }

  function paintBtn() {
    const btn = document.getElementById("btnSound");
    if (!btn) return;
    btn.classList.toggle("is-muted", muted);
    btn.setAttribute("aria-label", muted ? "开启音效" : "关闭音效");
    btn.title = muted ? "已静音 · 点我开启轻音效" : "轻音效已开 · 点我静音";
    btn.innerHTML = muted
      ? '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M16 9l5 6M21 9l-5 6"/></svg>'
      : '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 010 7"/><path d="M18.5 5.5a9 9 0 010 13"/></svg>';
  }

  function init() {
    paintBtn();
    const btn = document.getElementById("btnSound");
    if (btn) btn.onclick = () => toggle();

    // 首次触摸/点击页面即解锁音频上下文（只执行一次）
    const unlock = () => {
      if (!unlocked && !muted) ensureCtx();
    };
    document.addEventListener("pointerdown", unlock, { passive: true });

    // 切底部导航给一个极轻的「嗒」声（首次加载不播）
    document.addEventListener("click", e => {
      const item = e.target && e.target.closest ? e.target.closest(".nav-item") : null;
      if (item) play("tap");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return { play, buzz, toggle, isMuted: () => muted, paintBtn, init };
})();
