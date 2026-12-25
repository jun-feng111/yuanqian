/* ============================================================
   3D 场景引擎（Three.js 本地内置，无需外网 CDN）
   - 首页宠物小屋：3D 软萌小团子（呼吸、眨眼、耳朵尾巴摆动、眼神跟随、
     摸头、挠痒、抱抱、投喂、玩球），还有双人 Q 版小人来家里做客表演亲密动作
   - 飞行棋 3D 场景：35 格微缩奶油棋盘、立体骰子翻滚到指定点数、两个 Q 版小人
     逐格跳跃走棋，支持拥抱 / 亲亲 / 摸摸头 / 比心 / 转圈 / 挠痒等特写动作
   ============================================================ */
import * as THREE from "../vendor/three.module.min.js";

(function () {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const smooth = x => x * x * (3 - 2 * x);
  const easeOutBack = x => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const lerp = (a, b, t) => a + (b - a) * t;

  /* ---------- 共享几何与材质缓存 ---------- */
  const SPHERE = new THREE.SphereGeometry(1, 28, 20);
  const SPHERE_SOFT = new THREE.SphereGeometry(1, 20, 14);
  const CAPSULE_CACHE = new Map();
  const MAT_CACHE = new Map();

  function capsuleGeo(r, len) {
    const key = r.toFixed(3) + "_" + len.toFixed(3);
    if (!CAPSULE_CACHE.has(key)) CAPSULE_CACHE.set(key, new THREE.CapsuleGeometry(r, len, 6, 14));
    return CAPSULE_CACHE.get(key);
  }

  function mat(color, rough = 0.58, metal = 0, extra = {}) {
    const key = color + "_" + rough + "_" + metal + "_" + JSON.stringify(extra);
    if (!MAT_CACHE.has(key)) {
      MAT_CACHE.set(key, new THREE.MeshStandardMaterial(Object.assign({ color, roughness: rough, metalness: metal }, extra)));
    }
    return MAT_CACHE.get(key);
  }

  function ball(parent, radius, color, pos, scale, rough = 0.55) {
    const m = new THREE.Mesh(SPHERE, mat(color, rough));
    // scale 始终是相对 radius 的倍率（不传则为 1）
    m.scale.set(
      radius * (scale ? scale[0] : 1),
      radius * (scale ? scale[1] : 1),
      radius * (scale ? scale[2] : 1)
    );
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function roundedRectShape(w, d, r) {
    const s = new THREE.Shape();
    const x = -w / 2, y = -d / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + d - r);
    s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
    s.lineTo(x + r, y + d);
    s.quadraticCurveTo(x, y + d, x, y + d - r);
    s.lineTo(x, y + r);
    s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }

  function roundedBoxGeo(w, h, d, r = 0.1) {
    const rr = Math.min(r, w / 3, d / 3, h / 2.5);
    const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, rr), {
      depth: Math.max(0.02, h - rr * 1.1),
      bevelEnabled: true,
      bevelThickness: rr * 0.55,
      bevelSize: rr * 0.45,
      bevelSegments: 3,
      curveSegments: 10
    });
    geo.rotateX(-Math.PI / 2);
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    geo.translate(0, -(bb.min.y + bb.max.y) / 2, 0);
    return geo;
  }

  function heartGeometry(size = 1) {
    const s = new THREE.Shape();
    s.moveTo(0, 0.32);
    s.bezierCurveTo(0, 0.62, -0.55, 0.65, -0.55, 0.28);
    s.bezierCurveTo(-0.55, 0.0, -0.1, -0.18, 0, -0.5);
    s.bezierCurveTo(0.1, -0.18, 0.55, 0.0, 0.55, 0.28);
    s.bezierCurveTo(0.55, 0.65, 0, 0.62, 0, 0.32);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3, curveSegments: 14
    });
    g.center();
    g.scale(size, size, size);
    return g;
  }
  const HEART_GEO = heartGeometry(1);
  const HEART_MATS = [mat(0xe86a7a, 0.38), mat(0xf28d9d, 0.38), mat(0xd95066, 0.4), mat(0xf5a3a0, 0.4)];

  function starGeometry(r = 0.25) {
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      const x = Math.cos(a) * rr, y = -Math.sin(a) * rr;
      if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: r * 0.35, bevelEnabled: true, bevelThickness: r * 0.08, bevelSize: r * 0.06, bevelSegments: 2 });
    g.center();
    return g;
  }
  const STAR_GEO = starGeometry(0.25);

  /* ---------- 贴图工具 ---------- */
  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawHeart2D(ctx, cx, cy, size, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(size / 50, size / 50);
    ctx.beginPath();
    ctx.moveTo(0, 14);
    ctx.bezierCurveTo(-28, -6, -26, -26, -11, -26);
    ctx.bezierCurveTo(-4, -26, 0, -20, 0, -16);
    ctx.bezierCurveTo(0, -20, 4, -26, 11, -26);
    ctx.bezierCurveTo(26, -26, 28, -6, 0, 14);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function makeLabelSprite(text, opts = {}) {
    const canvas = document.createElement("canvas");
    canvas.width = 448; canvas.height = 128;
    const ctx = canvas.getContext("2d");
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(opts.w || 1.35, (opts.w || 1.35) * 128 / 448, 1);

    const api = {
      sprite: sp,
      setText(t) {
        ctx.clearRect(0, 0, 448, 128);
        if (t) {
          ctx.save();
          ctx.shadowColor = "rgba(80,40,30,0.16)";
          ctx.shadowBlur = 10;
          ctx.shadowOffsetY = 4;
          drawRoundRect(ctx, 24, 16, 400, 96, 48);
          ctx.fillStyle = opts.bg || "rgba(255,253,249,0.96)";
          ctx.fill();
          ctx.restore();
          ctx.strokeStyle = opts.border || "rgba(217,119,106,0.45)";
          ctx.lineWidth = 4;
          drawRoundRect(ctx, 24, 16, 400, 96, 48);
          ctx.stroke();
          ctx.fillStyle = opts.fg || "#8d463d";
          ctx.font = (opts.fontWeight || "700") + " 56px 'PingFang SC','Microsoft YaHei',sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(t).slice(0, 10), 224, 66);
        }
        tex.needsUpdate = true;
      }
    };
    api.setText(text);
    return api;
  }

  /* ---------- 灯光与环境 ---------- */
  function setupLights(scene, shadowSpan = 8) {
    const hemi = new THREE.HemisphereLight(0xfff8ef, 0xe8cab9, 1.45);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff0db, 2.35);
    key.position.set(-4.5, 8.5, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 28;
    key.shadow.camera.left = -shadowSpan;
    key.shadow.camera.right = shadowSpan;
    key.shadow.camera.top = shadowSpan;
    key.shadow.camera.bottom = -shadowSpan;
    key.shadow.bias = -0.0008;
    key.shadow.radius = 4;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffd5cb, 1.05);
    rim.position.set(5.5, 4.5, -5);
    scene.add(rim);
    return { hemi, key, rim };
  }

  function makeRenderer(container) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    canvas.className = "s3d-canvas";
    canvas.style.touchAction = "pan-y";
    container.appendChild(canvas);
    return renderer;
  }

  /* ============================================================
     Q 版人物模型（有肩、肘感、颈、髋关节，眼睛高光、腮红、发型配饰）
     ============================================================ */
  function createChibi(opts) {
    const skinColor = opts.skin || 0xffe3d2;
    const hairColor = opts.hair || 0x4a342c;
    const outfit = opts.outfit || 0x7fa6d4;
    const accent = opts.accent || 0xffffff;

    const root = new THREE.Group();
    const body = new THREE.Group(); // 髋部枢轴
    body.position.y = 0.30;
    root.add(body);

    // 躯干
    const torso = ball(body, 1, outfit, [0, 0.22, 0], [0.33, 0.33, 0.28], 0.68);
    if (opts.dress) {
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 0.34, 28), mat(outfit, 0.68));
      skirt.position.set(0, 0.06, 0);
      skirt.castShadow = true;
      skirt.receiveShadow = true;
      body.add(skirt);
      const hem = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.025, 8, 32), mat(accent, 0.65));
      hem.rotation.x = Math.PI / 2;
      hem.position.set(0, -0.11, 0);
      body.add(hem);
    } else {
      // 卫衣口袋和抽绳
      const pocket = new THREE.Mesh(roundedBoxGeo(0.30, 0.03, 0.16, 0.03), mat(opts.pocket || 0x6d95c4, 0.7));
      pocket.position.set(0, 0.15, 0.255);
      pocket.rotation.x = 0.18;
      body.add(pocket);
      [-0.06, 0.06].forEach(x => {
        const s = new THREE.Mesh(capsuleGeo(0.012, 0.1), mat(0xfff8ef, 0.5));
        s.position.set(x, 0.36, 0.275);
        s.rotation.x = 0.18;
        body.add(s);
      });
    }
    // 小领口
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.035, 8, 24), mat(accent, 0.6));
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.50, 0.02);
    body.add(collar);

    // 头部
    const head = new THREE.Group();
    head.position.set(0, 0.62, 0);
    body.add(head);
    ball(head, 1, skinColor, [0, 0.20, 0], [0.38, 0.36, 0.35], 0.52);
    // 耳朵
    ball(head, 0.065, skinColor, [-0.37, 0.19, 0], null, 0.5);
    ball(head, 0.065, skinColor, [0.37, 0.19, 0], null, 0.5);

    // 头发
    const hairBack = ball(head, 1, hairColor, [0, 0.24, -0.045], [0.40, 0.375, 0.365], 0.72);
    hairBack.castShadow = true;
    if (opts.dress) {
      // 长发两侧 + 后发 + 蝴蝶结
      ball(head, 1, hairColor, [-0.30, 0.02, -0.05], [0.12, 0.25, 0.24], 0.72);
      ball(head, 1, hairColor, [0.30, 0.02, -0.05], [0.12, 0.25, 0.24], 0.72);
      ball(head, 1, hairColor, [0, -0.02, -0.20], [0.32, 0.27, 0.18], 0.72);
      // 齐刘海（几撮圆润发片）
      [[-0.21, 0.35, 0.29, 0.11], [-0.08, 0.37, 0.32, 0.11], [0.06, 0.37, 0.32, 0.11], [0.20, 0.35, 0.29, 0.105]].forEach(p => {
        const f = ball(head, 1, hairColor, [p[0], p[1], p[2]], [p[3], p[3] * 1.25, 0.07], 0.72);
        f.rotation.z = p[0] * -0.9;
      });
      // 头顶小蝴蝶结
      const bow = new THREE.Group();
      bow.position.set(0.23, 0.53, 0.08);
      bow.rotation.z = -0.35;
      ball(bow, 1, 0xf08c98, [-0.065, 0.02, 0], [0.075, 0.055, 0.035], 0.5);
      ball(bow, 1, 0xf08c98, [0.065, 0.02, 0], [0.075, 0.055, 0.035], 0.5);
      ball(bow, 0.028, 0xe2707e, [0, 0.02, 0.02], null, 0.5);
      head.add(bow);
    } else {
      // 短发刘海 + 蓬松头顶
      ball(head, 1, hairColor, [0, 0.40, -0.02], [0.39, 0.23, 0.36], 0.72);
      [[-0.22, 0.34, 0.28], [-0.08, 0.36, 0.31], [0.08, 0.35, 0.31], [0.22, 0.33, 0.27]].forEach((p, i) => {
        const f = ball(head, 1, hairColor, p, [0.115, 0.13, 0.08], 0.72);
        f.rotation.z = (i - 1.5) * -0.25;
      });
      // 呆毛
      const ahoge = new THREE.Mesh(capsuleGeo(0.022, 0.10), mat(hairColor, 0.7));
      ahoge.position.set(0.03, 0.64, 0.02);
      ahoge.rotation.z = -0.45;
      head.add(ahoge);
    }

    // 五官
    const face = {};
    const mkEye = x => {
      const g = new THREE.Group();
      g.position.set(x, 0.18, 0.322);
      const eb = ball(g, 1, 0x2d201e, [0, 0, 0], [0.047, 0.06, 0.03], 0.22);
      eb.castShadow = false;
      const hi = ball(g, 1, 0xffffff, [-0.016, 0.022, 0.022], [0.016, 0.018, 0.012], 0.2);
      hi.castShadow = false;
      head.add(g);
      return g;
    };
    face.eyeL = mkEye(-0.13);
    face.eyeR = mkEye(0.13);

    const mkHappyEye = x => {
      const g = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 8, 18, Math.PI), mat(0x2d201e, 0.4));
      g.position.set(x, 0.165, 0.335);
      g.rotation.z = 0; // 上半圆即 ^ 弯眼
      head.add(g);
      return g;
    };
    face.happyL = mkHappyEye(-0.13);
    face.happyR = mkHappyEye(0.13);
    face.happyL.visible = face.happyR.visible = false;

    // 眉毛
    face.browL = ball(head, 1, hairColor, [-0.135, 0.275, 0.325], [0.045, 0.011, 0.012], 0.6);
    face.browR = ball(head, 1, hairColor, [0.135, 0.275, 0.325], [0.045, 0.011, 0.012], 0.6);

    // 嘴巴：微笑 / 亲亲嘟嘴 / 开心张嘴
    face.mouthSmile = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.009, 8, 18, Math.PI), mat(0x8c4c44, 0.5));
    face.mouthSmile.position.set(0, 0.095, 0.342);
    face.mouthSmile.rotation.z = Math.PI;
    head.add(face.mouthSmile);

    face.mouthKiss = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.011, 8, 16), mat(0xc65f63, 0.45));
    face.mouthKiss.position.set(0, 0.085, 0.345);
    face.mouthKiss.scale.set(1, 1.2, 1);
    head.add(face.mouthKiss);

    face.mouthOpen = ball(head, 1, 0xd96c6c, [0, 0.085, 0.332], [0.038, 0.03, 0.018], 0.5);
    face.mouthKiss.visible = face.mouthOpen.visible = false;

    // 腮红
    face.blushL = ball(head, 1, 0xff7d8e, [-0.21, 0.105, 0.286], [0.058, 0.03, 0.018], 0.9);
    face.blushR = ball(head, 1, 0xff7d8e, [0.21, 0.105, 0.286], [0.058, 0.03, 0.018], 0.9);
    face.blushL.material = face.blushL.material.clone();
    face.blushR.material = face.blushR.material.clone();
    face.blushL.material.transparent = face.blushR.material.transparent = true;
    face.blushL.material.opacity = face.blushR.material.opacity = 0.52;
    face.blushL.castShadow = face.blushR.castShadow = false;

    // 手臂（肩关节枢轴，手在 y=-0.30）
    function makeArm(side) {
      const g = new THREE.Group();
      g.position.set(side * 0.32, 0.44, 0);
      const sleeve = new THREE.Mesh(capsuleGeo(0.072, 0.15), mat(outfit, 0.68));
      sleeve.position.set(0, -0.11, 0);
      sleeve.castShadow = true;
      g.add(sleeve);
      const hand = ball(g, 0.068, skinColor, [0, -0.27, 0], null, 0.5);
      hand.name = "hand";
      root.add(g);
      // 把手臂挂到 body 上才能跟随身体倾斜
      body.add(g);
      return g;
    }
    const armL = makeArm(-1), armR = makeArm(1);

    // 腿（髋部枢轴）
    function makeLeg(side) {
      const g = new THREE.Group();
      g.position.set(side * 0.14, 0.29, 0);
      const leg = new THREE.Mesh(capsuleGeo(0.07, 0.12), mat(opts.dress ? 0xfff0e6 : 0x4d5f7a, 0.7));
      leg.position.set(0, -0.10, 0);
      leg.castShadow = true;
      g.add(leg);
      ball(g, 1, opts.dress ? 0xf2b8b5 : 0x33445e, [0, -0.24, 0.035], [0.085, 0.06, 0.12], 0.5);
      root.add(g);
      return g;
    }
    const legL = makeLeg(-1), legR = makeLeg(1);

    // 头顶名牌
    const label = makeLabelSprite(opts.name || "TA", {
      w: 1.38,
      bg: opts.dress ? "rgba(255,247,249,0.95)" : "rgba(246,250,255,0.95)",
      border: opts.dress ? "rgba(224,122,138,0.45)" : "rgba(110,152,204,0.45)",
      fg: opts.dress ? "#b94d63" : "#3f6496"
    });
    label.sprite.position.set(0, 1.34, 0);
    root.add(label.sprite);

    // 脚下柔和接触阴影，让小人稳稳站在棋格上
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext("2d");
    const grad = sctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, "rgba(90,50,35,0.32)");
    grad.addColorStop(0.55, "rgba(90,50,35,0.14)");
    grad.addColorStop(1, "rgba(90,50,35,0)");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(shadowCanvas);
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.86, 0.86),
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, 0.012, 0.02);
    root.add(contactShadow);

    let expr = "normal";
    let blushTarget = 0.5;
    function setExpression(e, blush) {
      expr = e;
      if (blush !== undefined) blushTarget = blush;
      const closed = e === "happy" || e === "kiss" || e === "pat" || e === "shy";
      face.eyeL.visible = face.eyeR.visible = !closed;
      face.happyL.visible = face.happyR.visible = closed;
      face.mouthSmile.visible = (e === "normal" || e === "happy" || e === "shy" || e === "pat");
      face.mouthKiss.visible = (e === "kiss");
      face.mouthOpen.visible = (e === "laugh" || e === "love");
    }

    const rig = {
      root, body, head, armL, armR, legL, legR, face, label, torso,
      name: opts.name || "TA",
      basePos: new THREE.Vector3(),
      baseYaw: 0,
      expr, blushTarget,
      setName(n) { if (n && n !== rig.name) { rig.name = n; label.setText(n); } },
      setExpression,
      resetPose(dt, rate = 10) {
        const k = 1 - Math.exp(-dt * rate);
        body.position.y = lerp(body.position.y, 0.30, k);
        body.rotation.x = lerp(body.rotation.x, 0, k);
        body.rotation.z = lerp(body.rotation.z, 0, k);
        body.scale.set(lerp(body.scale.x, 1, k), lerp(body.scale.y, 1, k), lerp(body.scale.z, 1, k));
        armL.quaternion.slerp(IDLE_QL, k);
        armR.quaternion.slerp(IDLE_QR, k);
        legL.rotation.x = lerp(legL.rotation.x, 0, k);
        legR.rotation.x = lerp(legR.rotation.x, 0, k);
      }
    };
    setExpression("normal", 0.5);
    return rig;
  }

  const IDLE_QL = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0, 0.18));
  const IDLE_QR = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0, -0.18));
  const DOWN_VEC = new THREE.Vector3(0, -1, 0);
  const TMP_Q = new THREE.Quaternion();

  // 让手伸向某个世界坐标（按权重平滑混合）
  function aimArmWorld(rig, arm, worldTarget, weight, slerpFactor = 1) {
    if (weight <= 0.001) return;
    rig.root.updateMatrixWorld(true);
    const localTarget = arm.parent.worldToLocal(worldTarget.clone());
    const dir = localTarget.clone().sub(arm.position);
    if (dir.lengthSq() < 0.00001) return;
    dir.normalize();
    TMP_Q.setFromUnitVectors(DOWN_VEC, dir);
    arm.quaternion.slerp(TMP_Q, clamp(weight, 0, 1) * clamp(slerpFactor, 0, 1));
  }

  function setBlush(rig, amount, dt) {
    const target = clamp(amount, 0.35, 2.2);
    const cur = lerp(rig.face.blushL.material.opacity, Math.min(0.95, 0.36 + target * 0.28), 1 - Math.exp(-dt * 8));
    rig.face.blushL.material.opacity = rig.face.blushR.material.opacity = cur;
    const s = 1 + (target - 0.5) * 0.28;
    rig.face.blushL.scale.set(0.058 * s, 0.03 * s, 0.018);
    rig.face.blushR.scale.set(0.058 * s, 0.03 * s, 0.018);
  }

  /* ---------- 卡通圆手（给宠物摸头用） ---------- */
  function makeHand() {
    const g = new THREE.Group();
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.22, 0.14, 20), mat(0xf2b5a8, 0.6));
    cuff.position.set(0, 0.32, 0);
    cuff.rotation.z = Math.PI;
    cuff.castShadow = true;
    g.add(cuff);
    ball(g, 1, 0xfff4e4, [0, 0.08, 0], [0.20, 0.20, 0.14], 0.5);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(capsuleGeo(0.045, 0.11), mat(0xfff4e4, 0.5));
      f.position.set(-0.11 + i * 0.073, -0.11, 0.02);
      f.rotation.x = 0.25;
      f.castShadow = true;
      g.add(f);
    }
    const thumb = new THREE.Mesh(capsuleGeo(0.048, 0.08), mat(0xfff4e4, 0.5));
    thumb.position.set(0.20, 0.06, 0.02);
    thumb.rotation.z = -0.8;
    g.add(thumb);
    return g;
  }

  /* ============================================================
     3D 小团子宠物模型
     ============================================================ */
  const PET_SKINS = {
    cream: { body: 0xfff2e4, earIn: 0xf6b7ad, belly: 0xfffcf6 },
    peach: { body: 0xffd6ca, earIn: 0xea918b, belly: 0xfff1ea },
    mint: { body: 0xdcf2e4, earIn: 0xf4b8b0, belly: 0xf6fffa },
    cocoa: { body: 0xe8cdb2, earIn: 0xd9887e, belly: 0xf8ead9 },
    lilac: { body: 0xe8defa, earIn: 0xf0a9b8, belly: 0xf8f4ff }
  };

  function createPetModel(skinKey) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    body.position.y = 0.62;
    root.add(body);

    const palette = PET_SKINS[skinKey] || PET_SKINS.cream;
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: palette.body, roughness: 0.46, metalness: 0,
      clearcoat: 0.28, clearcoatRoughness: 0.55
    });
    const mainBall = new THREE.Mesh(SPHERE, bodyMat);
    mainBall.scale.set(0.66, 0.58, 0.60);
    mainBall.castShadow = true;
    mainBall.receiveShadow = true;
    body.add(mainBall);

    // 肚皮（贴合椭球前表面、位于嘴巴下方）
    const belly = ball(body, 1, palette.belly, [0, -0.27, 0.48], [0.29, 0.21, 0.12], 0.6);

    // 耳朵（可摆动）
    function ear(side) {
      const g = new THREE.Group();
      g.position.set(side * 0.40, 0.44, -0.02);
      g.rotation.z = side * -0.32;
      const outer = new THREE.Mesh(SPHERE, bodyMat);
      outer.scale.set(0.20, 0.27, 0.13);
      outer.position.set(0, 0.12, 0);
      outer.castShadow = true;
      g.add(outer);
      const inner = new THREE.Mesh(SPHERE, new THREE.MeshStandardMaterial({ color: palette.earIn, roughness: 0.65 }));
      inner.scale.set(0.11, 0.17, 0.08);
      inner.position.set(0, 0.11, 0.075);
      g.add(inner);
      body.add(g);
      return { group: g, inner };
    }
    const earL = ear(-1), earR = ear(1);

    // 小手小脚
    const armL = new THREE.Group(), armR = new THREE.Group();
    armL.position.set(-0.58, -0.02, 0.14);
    armR.position.set(0.58, -0.02, 0.14);
    ball(armL, 0.15, palette.body, [0, -0.05, 0], [0.8, 1.2, 0.85], 0.48).material = bodyMat;
    ball(armR, 0.15, palette.body, [0, -0.05, 0], [0.8, 1.2, 0.85], 0.48).material = bodyMat;
    body.add(armL, armR);
    const footL = ball(body, 0.16, palette.body, [-0.30, -0.50, 0.22], [1.1, 0.7, 1.3], 0.5);
    const footR = ball(body, 0.16, palette.body, [0.30, -0.50, 0.22], [1.1, 0.7, 1.3], 0.5);
    footL.material = footR.material = bodyMat;

    // 小尾巴
    const tail = new THREE.Group();
    tail.position.set(0, -0.18, -0.54);
    const tailBall = ball(tail, 0.16, palette.body, [0, 0.05, -0.06], null, 0.5);
    tailBall.material = bodyMat;
    body.add(tail);

    // 脸上小爱心发饰
    const heartPin = new THREE.Mesh(HEART_GEO, HEART_MATS[0]);
    heartPin.scale.setScalar(0.16);
    heartPin.position.set(0.40, 0.42, 0.38);
    heartPin.rotation.z = -0.3;
    body.add(heartPin);

    // 五官（跟 chibi 逻辑类似）
    const face = {};
    const head = new THREE.Group(); // 脸部可微倾
    body.add(head);

    const mkEye = x => {
      const g = new THREE.Group();
      g.position.set(x, 0.10, 0.565);
      const eb = ball(g, 1, 0x33231f, [0, 0, 0], [0.068, 0.086, 0.045], 0.18);
      eb.castShadow = false;
      const hi = ball(g, 1, 0xffffff, [-0.024, 0.032, 0.034], [0.024, 0.026, 0.016], 0.2);
      hi.castShadow = false;
      head.add(g);
      return g;
    };
    face.eyeL = mkEye(-0.22);
    face.eyeR = mkEye(0.22);

    const mkHappyEye = x => {
      const g = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.017, 8, 18, Math.PI), mat(0x33231f, 0.4));
      g.position.set(x, 0.08, 0.58);
      head.add(g);
      return g;
    };
    face.happyL = mkHappyEye(-0.22);
    face.happyR = mkHappyEye(0.22);
    face.happyL.visible = face.happyR.visible = false;

    // 猫咪 w 嘴（两个小弧）
    face.mouthW = new THREE.Group();
    face.mouthW.position.set(0, -0.035, 0.615);
    [-1, 1].forEach(s => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.011, 8, 14, Math.PI), mat(0x6d4038, 0.5));
      m.position.set(s * 0.04, 0.01, 0);
      m.rotation.z = Math.PI;
      face.mouthW.add(m);
    });
    head.add(face.mouthW);

    face.mouthOpen = ball(head, 1, 0xe36f6f, [0, -0.06, 0.606], [0.075, 0.065, 0.025], 0.5);
    face.mouthOpen.visible = false;

    // 鼻子小圆点
    const nose = ball(head, 1, 0xd98880, [0, 0.025, 0.615], [0.022, 0.016, 0.012], 0.5);
    nose.castShadow = false;

    face.blushL = ball(head, 1, 0xff8090, [-0.35, -0.04, 0.525], [0.09, 0.045, 0.03], 0.95);
    face.blushR = ball(head, 1, 0xff8090, [0.35, -0.04, 0.525], [0.09, 0.045, 0.03], 0.95);
    face.blushL.material = face.blushL.material.clone();
    face.blushR.material = face.blushR.material.clone();
    face.blushL.material.transparent = face.blushR.material.transparent = true;
    face.blushL.material.opacity = face.blushR.material.opacity = 0.55;
    face.blushL.castShadow = face.blushR.castShadow = false;

    const state = { skinKey, bodyMat, happy: 0, mouthOpen: 0, mood: "happy" };

    return {
      root, body, head, earL, earR, armL, armR, tail, face, state, mainBall,
      setSkin(k) {
        const pal = PET_SKINS[k] || PET_SKINS.cream;
        state.skinKey = PET_SKINS[k] ? k : "cream";
        bodyMat.color.setHex(pal.body);
        earL.inner.material.color.setHex(pal.earIn);
        earR.inner.material.color.setHex(pal.earIn);
        belly.material.color.setHex(pal.belly);
      },
      setExpr(mode) {
        const happy = mode === "happy" || mode === "love" || mode === "laugh";
        face.eyeL.visible = face.eyeR.visible = !happy;
        face.happyL.visible = face.happyR.visible = happy;
        face.mouthOpen.visible = (mode === "eat" || mode === "laugh");
        face.mouthW.visible = !face.mouthOpen.visible;
      }
    };
  }

  function makeStrawberry() {
    const g = new THREE.Group();
    const berry = ball(g, 1, 0xef5350, [0, 0, 0], [0.22, 0.26, 0.22], 0.4);
    berry.rotation.x = Math.PI; // 尖端朝下一点（球形已够可爱）
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 2 / 5;
      ball(g, 0.08, 0x63ad6b, [Math.cos(a) * 0.07, 0.24, Math.sin(a) * 0.07], [1, 0.4, 1.6], 0.6).rotation.y = -a;
    }
    ball(g, 0.02, 0x7a4d3a, [0, 0.30, 0], null, 0.5);
    // 籽点
    for (let i = 0; i < 10; i++) {
      const a = i * 2.399, y = -0.12 + (i % 5) * 0.06;
      ball(g, 0.014, 0xfff2c2, [Math.cos(a) * 0.20, y, Math.sin(a) * 0.20], null, 0.4);
    }
    return g;
  }

  /* ============================================================
     粒子、气泡、宠物动作与双人动作编排（通用系统）
     ============================================================ */
  class FxLayer {
    constructor(scene) {
      this.scene = scene;
      this.items = [];
      this.bubbles = [];
    }
    hearts(pos, count = 8, spread = 0.6) {
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(HEART_GEO, HEART_MATS[i % HEART_MATS.length]);
        const s = (0.11 + Math.random() * 0.10);
        m.scale.setScalar(s);
        m.position.set(pos.x + (Math.random() - 0.5) * spread, pos.y + Math.random() * 0.25, pos.z + (Math.random() - 0.5) * spread);
        m.castShadow = false;
        this.scene.add(m);
        this.items.push({
          mesh: m, type: "heart",
          vx: (Math.random() - 0.5) * 0.6, vy: 0.85 + Math.random() * 0.8, vz: (Math.random() - 0.5) * 0.5,
          phase: Math.random() * 6, life: 0, max: 1.8 + Math.random() * 0.8, baseScale: s
        });
      }
    }
    confetti(pos, count = 28, spread = 1.6) {
      const colors = [0xf28d9d, 0xf6c96b, 0x8fc9a8, 0x8fb6e8, 0xc9a7eb, 0xf6a97b];
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.015), mat(colors[i % colors.length], 0.5));
        m.position.set(pos.x + (Math.random() - 0.5) * spread, pos.y + Math.random() * 0.5, pos.z + (Math.random() - 0.5) * spread);
        this.scene.add(m);
        this.items.push({
          mesh: m, type: "confetti",
          vx: (Math.random() - 0.5) * 2.2, vy: 1.5 + Math.random() * 2.5, vz: (Math.random() - 0.5) * 2.2,
          life: 0, max: 2.6 + Math.random(), baseScale: 1
        });
      }
    }
    sparkles(pos, count = 10, spread = 0.8) {
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(STAR_GEO, mat(0xf6cf6b, 0.3, 0.35));
        const s = 0.55 + Math.random() * 0.5;
        m.scale.setScalar(s);
        m.position.set(pos.x + (Math.random() - 0.5) * spread, pos.y + (Math.random() - 0.5) * spread, pos.z + (Math.random() - 0.5) * spread);
        this.scene.add(m);
        this.items.push({
          mesh: m, type: "star",
          vx: (Math.random() - 0.5) * 0.5, vy: 0.4 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.4,
          life: 0, max: 1.2 + Math.random() * 0.5, baseScale: s
        });
      }
    }
    bubble(pos, text, opts = {}) {
      // 清理过旧的同文本气泡，避免堆积
      const lb = makeLabelSprite(text, {
        w: 2.25,
        bg: opts.bg || "rgba(255,251,248,0.97)",
        border: opts.border || "rgba(224,122,138,0.55)",
        fg: opts.fg || "#c25562",
        fontWeight: "600"
      });
      lb.sprite.position.copy(pos);
      lb.sprite.scale.setScalar(0.001);
      this.scene.add(lb.sprite);
      this.bubbles.push({ lb, pos: pos.clone(), life: 0, max: opts.duration || 2.4, w: 2.25 });
    }
    update(dt, t) {
      for (let i = this.items.length - 1; i >= 0; i--) {
        const p = this.items[i];
        p.life += dt;
        const u = p.life / p.max;
        if (u >= 1) {
          this.scene.remove(p.mesh);
          if (p.type === "confetti") p.mesh.geometry.dispose();
          this.items.splice(i, 1);
          continue;
        }
        if (p.type === "heart") {
          p.mesh.position.x += (p.vx + Math.sin(t * 4 + p.phase) * 0.35) * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.mesh.rotation.y += dt * 2.4;
          p.mesh.rotation.z = Math.sin(t * 5 + p.phase) * 0.25;
          const k = u < 0.15 ? easeOutBack(u / 0.15) : (u > 0.75 ? 1 - (u - 0.75) / 0.25 : 1);
          p.mesh.scale.setScalar(Math.max(0.001, p.baseScale * k));
        } else if (p.type === "confetti") {
          p.vy -= 4.2 * dt;
          p.vy = Math.max(p.vy, -1.6);
          p.mesh.position.x += p.vx * dt + Math.sin(t * 5 + i) * 0.4 * dt;
          p.mesh.position.y += p.vy * dt;
          p.mesh.position.z += p.vz * dt;
          p.mesh.rotation.x += dt * 6;
          p.mesh.rotation.z += dt * 4;
          p.mesh.scale.setScalar(u > 0.8 ? (1 - u) / 0.2 : 1);
        } else {
          p.mesh.position.addScaledVector(new THREE.Vector3(p.vx, p.vy, p.vz), dt);
          p.mesh.rotation.y += dt * 4;
          p.mesh.rotation.z += dt * 2;
          p.mesh.scale.setScalar(Math.max(0.001, p.baseScale * Math.sin(Math.PI * u)));
        }
      }
      for (let i = this.bubbles.length - 1; i >= 0; i--) {
        const b = this.bubbles[i];
        b.life += dt;
        const u = b.life / b.max;
        if (u >= 1) {
          this.scene.remove(b.lb.sprite);
          b.lb.sprite.material.map.dispose();
          b.lb.sprite.material.dispose();
          this.bubbles.splice(i, 1);
          continue;
        }
        const s = u < 0.12 ? easeOutBack(u / 0.12) : (u > 0.85 ? (1 - u) / 0.15 : 1);
        b.lb.sprite.scale.set(b.w * s, b.w * (128 / 448) * s, 1);
        b.lb.sprite.position.set(b.pos.x, b.pos.y + Math.sin(t * 2.5) * 0.04 + u * 0.15, b.pos.z);
      }
    }
  }

  /* ---------- 双人动作编排器（纯过程式关键帧 + 手部指向） ---------- */
  const GESTURE_NAMES = { hug: "隔空抱抱", kiss: "隔空亲亲", pat: "摸摸头", heart: "隔空比心", spin: "开心转圈", tickle: "挠挠痒" };
  const GESTURE_DUR = { hug: 5.2, kiss: 5.4, pat: 4.8, heart: 4.8, spin: 4.8, tickle: 4.6 };

  class DuoChoreo {
    constructor(fx, stageCenter) {
      this.fx = fx;
      this.center = stageCenter.clone(); // 舞台地面中心
      this.act = null;
    }
    start(kind, rigs, opts = {}) {
      if (!GESTURE_DUR[kind]) kind = "heart";
      if (this.act) {
        if (this.act.props) this.act.props.forEach(p => { if (p.mesh.parent) p.mesh.parent.remove(p.mesh); });
        this.act = null;
      }
      const props = [];
      rigs.forEach(R => { if (R.label) R.label.sprite.visible = false; });
      if (kind === "heart") {
        const big = new THREE.Mesh(HEART_GEO, HEART_MATS[0]);
        big.scale.setScalar(0.001);
        big.position.set(this.center.x, this.center.y + 2.45, this.center.z);
        big.castShadow = true;
        this.sceneRef && this.sceneRef.add(big);
        props.push({ kind: "bigHeart", mesh: big });
      }
      this.act = {
        kind, t: 0, dur: GESTURE_DUR[kind], rigs,
        fired: {}, props, opts,
        homeA: rigs[0].root.position.clone(),
        homeB: rigs[1].root.position.clone(),
        homeYawA: rigs[0].root.rotation.y,
        homeYawB: rigs[1].root.rotation.y
      };
    }
    update(dt) {
      const a = this.act;
      if (!a) return false;
      a.t += dt;
      const t = a.t, c = this.center;
      const R0 = a.rigs[0], R1 = a.rigs[1];
      const kL = 1 - Math.exp(-dt * 11);
      const kFast = 1 - Math.exp(-dt * 15);
      const place = (R, x, y, z, yaw, lean = 0, tilt = 0) => {
        R.root.position.x = lerp(R.root.position.x, c.x + x, kL);
        R.root.position.y = lerp(R.root.position.y, c.y + y, kL);
        R.root.position.z = lerp(R.root.position.z, c.z + z, kL);
        R.root.rotation.y = lerp(R.root.rotation.y, yaw, kL);
        R.body.rotation.x = lerp(R.body.rotation.x, lean, kL);
        R.head.rotation.z = lerp(R.head.rotation.z, tilt, kL);
      };
      const breathe = Math.sin(t * 3.2) * 0.015;
      const poseLegsIdle = R => {
        R.legL.rotation.x = lerp(R.legL.rotation.x, 0, kL);
        R.legR.rotation.x = lerp(R.legR.rotation.x, 0, kL);
      };
      // 每帧先柔和归零四肢，再由动作覆盖
      R0.armL.quaternion.slerp(IDLE_QL, 1 - Math.exp(-dt * 9));
      R0.armR.quaternion.slerp(IDLE_QR, 1 - Math.exp(-dt * 9));
      R1.armL.quaternion.slerp(IDLE_QL, 1 - Math.exp(-dt * 9));
      R1.armR.quaternion.slerp(IDLE_QR, 1 - Math.exp(-dt * 9));

      if (a.kind === "hug") {
        // 斜对镜头拥抱（约50°，两张侧脸与腮红都清晰可见），手臂环抱腰背
        const uIn = smooth(seg(t, 0, 0.85));
        const uOut = smooth(seg(t, 4.1, 5.0));
        const nearX = lerp(lerp(1.05, 0.38, uIn), 0.66, uOut);
        const yawA = lerp(lerp(0.2, 0.62, uIn), 0.15, uOut);
        const yawB = lerp(lerp(-0.2, -0.62, uIn), -0.15, uOut);
        place(R0, -nearX, Math.abs(Math.sin(t * 9)) * 0.06 * (1 - uIn) * (uIn < 0.99 ? 1 : 0), 0, yawA, 0.18 * (1 - uOut), -0.18 * (1 - uOut));
        place(R1, nearX, 0, 0, yawB, 0.18 * (1 - uOut), 0.18 * (1 - uOut));
        const hugW = smooth(seg(t, 0.6, 1.0)) * (1 - smooth(seg(t, 3.9, 4.4)));
        // 世界坐标目标：环抱对方腰背与肩膀
        aimArmWorld(R0, R0.armL, new THREE.Vector3(c.x + 0.28, c.y + 0.74, c.z - 0.10), hugW, kFast);
        aimArmWorld(R0, R0.armR, new THREE.Vector3(c.x + 0.24, c.y + 0.92, c.z + 0.18), hugW, kFast);
        aimArmWorld(R1, R1.armL, new THREE.Vector3(c.x - 0.24, c.y + 0.92, c.z + 0.18), hugW, kFast);
        aimArmWorld(R1, R1.armR, new THREE.Vector3(c.x - 0.28, c.y + 0.74, c.z - 0.10), hugW, kFast);
        R0.body.scale.y = 1 + breathe + Math.sin(t * 8) * 0.018 * hugW;
        R1.body.scale.y = 1 + breathe - Math.sin(t * 8) * 0.018 * hugW;
        R0.setExpression(uOut > 0.4 ? "happy" : "happy", 1.5);
        R1.setExpression("happy", 1.5);
        setBlush(R0, 1.5, dt); setBlush(R1, 1.5, dt);
        if (t > 0.95 && !a.fired.b1) { a.fired.b1 = true; this.fx.bubble(new THREE.Vector3(c.x, c.y + 1.95, c.z + 0.3), "抱紧一点点 ♥"); }
        if (t > 0.7 && t < 3.9) {
          a.lastHeart = (a.lastHeart || 0) + dt;
          if (a.lastHeart > 0.42) { a.lastHeart = 0; this.fx.hearts(new THREE.Vector3(c.x, c.y + 1.55, c.z + 0.1), 2, 0.5); }
        }
        poseLegsIdle(R0); poseLegsIdle(R1);
      } else if (a.kind === "kiss") {
        const uIn = smooth(seg(t, 0, 0.9));
        const uLean = smooth(seg(t, 0.9, 1.45));
        const uShy = smooth(seg(t, 2.25, 2.85));
        const xIn = lerp(lerp(1.05, 0.44, uIn), 0.31, uLean);
        const xOut = lerp(xIn, 0.72, uShy);
        const yawA = lerp(lerp(0.2, 0.78, uIn), 0.2, uShy);
        const yawB = lerp(lerp(-0.2, -0.78, uIn), -0.1, uShy);
        place(R0, -xOut, 0, 0.05, yawA, lerp(0.08, 0.22, uLean) * (1 - uShy), lerp(0, -0.18, uLean) * (1 - uShy));
        place(R1, xOut, 0, -0.05, yawB, lerp(0.06, 0.12, uLean) * (1 - uShy), lerp(0, 0.16, uLean) * (1 - uShy));
        R0.setExpression("kiss", 1.3);
        R1.setExpression(uShy > 0.5 ? "shy" : "kiss", uShy > 0.5 ? 2.1 : 1.7);
        setBlush(R0, uShy > 0.5 ? 1.2 : 1.4, dt);
        setBlush(R1, 1.8, dt);
        // B 踮脚翘脚
        R1.legR.rotation.x = lerp(R1.legR.rotation.x, 0.75 * uLean * (1 - uShy), kL);
        // B 害羞捂脸
        const shyW = smooth(seg(t, 2.3, 2.8));
        rigLocalAim(R1, R1.armL, new THREE.Vector3(-0.16, 0.84, 0.36), shyW, kL);
        rigLocalAim(R1, R1.armR, new THREE.Vector3(0.16, 0.84, 0.36), shyW, kL);
        // A 挠头不好意思
        rigLocalAim(R0, R0.armR, new THREE.Vector3(0.12, 1.36, 0.12), shyW, kL);
        poseLegsIdle(R0);
        if (t > 1.45 && !a.fired.k1) {
          a.fired.k1 = true;
          this.fx.hearts(new THREE.Vector3(c.x, c.y + 1.18, c.z + 0.32), 12, 0.28);
          this.fx.bubble(new THREE.Vector3(c.x, c.y + 2.32, c.z + 0.2), "mua~ ♥", { bg: "rgba(255,241,244,0.98)", duration: 2.6 });
        }
      } else if (a.kind === "pat") {
        // R0 摸 R1 的头
        place(R0, -0.52, 0, 0, 0.62, 0.06, 0.05);
        place(R1, 0.52, 0, 0, -0.22, 0.04, -0.14 + Math.sin(t * 8) * 0.03);
        const w = smooth(seg(t, 0, 0.6)) * (1 - smooth(seg(t, 4.0, 4.6)));
        const patTarget = new THREE.Vector3(c.x + 0.52 + Math.sin(t * 9) * 0.09 * w, c.y + 1.48 - Math.abs(Math.sin(t * 9)) * 0.04, c.z + 0.08);
        aimArmWorld(R0, R0.armR, patTarget, w, kFast);
        R0.setExpression("happy", 1.1);
        R1.setExpression("pat", 1.4);
        setBlush(R0, 1.0, dt); setBlush(R1, 1.4, dt);
        if (t > 0.55 && !a.fired.p1) { a.fired.p1 = true; this.fx.bubble(new THREE.Vector3(c.x + 0.52, c.y + 2.05, c.z + 0.2), "嘿嘿，好舒服~"); }
        if (t > 0.6 && t < 3.9) {
          a.lastHeart = (a.lastHeart || 0) + dt;
          if (a.lastHeart > 0.45) { a.lastHeart = 0; this.fx.sparkles(new THREE.Vector3(c.x + 0.52, c.y + 1.55, c.z), 3, 0.6); this.fx.hearts(new THREE.Vector3(c.x + 0.52, c.y + 1.5, c.z), 1, 0.4); }
        }
        poseLegsIdle(R0); poseLegsIdle(R1);
      } else if (a.kind === "heart") {
        place(R0, -0.58, 0, 0, 0.12, -0.03, 0.04);
        place(R1, 0.58, 0, 0, -0.12, -0.03, -0.04);
        const w = smooth(seg(t, 0.2, 0.85)) * (1 - smooth(seg(t, 4.0, 4.6)));
        // 双手举过头顶比出爱心形状
        rigLocalAim(R0, R0.armL, new THREE.Vector3(-0.16, 1.42, 0.22), w, kL);
        rigLocalAim(R0, R0.armR, new THREE.Vector3(0.06, 1.48, 0.22), w, kL);
        rigLocalAim(R1, R1.armL, new THREE.Vector3(-0.06, 1.48, 0.22), w, kL);
        rigLocalAim(R1, R1.armR, new THREE.Vector3(0.16, 1.42, 0.22), w, kL);
        R0.setExpression("love", 1.3); R1.setExpression("love", 1.3);
        setBlush(R0, 1.3, dt); setBlush(R1, 1.3, dt);
        const big = a.props.find(p => p.kind === "bigHeart");
        if (big) {
          const sIn = smooth(seg(t, 1.1, 1.75));
          const pulse = 1 + Math.sin(t * 8) * 0.06;
          const shrink = 1 - smooth(seg(t, 3.5, 3.85));
          big.mesh.scale.setScalar(Math.max(0.001, 0.62 * sIn * pulse * shrink));
          big.mesh.rotation.y = Math.sin(t * 2.2) * 0.4;
          big.mesh.position.y = c.y + 2.35 + Math.sin(t * 3) * 0.05;
        }
        if (t > 1.5 && !a.fired.h1) { a.fired.h1 = true; this.fx.bubble(new THREE.Vector3(c.x, c.y + 3.0, c.z), "把小心心送给你 ♥"); }
        if (t > 3.5 && !a.fired.h2) {
          a.fired.h2 = true;
          this.fx.hearts(new THREE.Vector3(c.x, c.y + 2.35, c.z), 26, 1.8);
          this.fx.confetti(new THREE.Vector3(c.x, c.y + 2.4, c.z), 22, 1.6);
        }
        poseLegsIdle(R0); poseLegsIdle(R1);
      } else if (a.kind === "spin") {
        // 面对面拉手转圈圈
        const uIn = smooth(seg(t, 0, 0.7));
        const uOut = smooth(seg(t, 3.9, 4.7));
        const turn = t > 0.55 ? Math.sin(Math.min(t, 3.9) - 0.55) * 0.3 : 0;
        const orbit = smooth(seg(t, 0.5, 1.1)) * (1 - smooth(seg(t, 3.7, 4.3)));
        const angle = (t - 0.5) * 3.8 * orbit;
        const radius = lerp(0.95, 0.44, uIn) + (uOut * 0.3);
        const ax = -Math.cos(angle) * radius, az = -Math.sin(angle) * radius;
        const bx = Math.cos(angle) * radius, bz = Math.sin(angle) * radius;
        const jump = Math.abs(Math.sin(t * 8.5)) * 0.18 * orbit;
        place(R0, ax, jump, az, orbit > 0.2 ? (angle + Math.PI / 2) : lerp(0, 1.35, uIn), 0, 0);
        place(R1, bx, jump * 0.8, bz, orbit > 0.2 ? (angle - Math.PI / 2) : lerp(0, -1.35, uIn), 0, 0);
        // 拉手
        aimArmWorld(R0, R0.armR, new THREE.Vector3(c.x, c.y + 1.0, c.z), orbit * 0.95, kFast);
        aimArmWorld(R1, R1.armL, new THREE.Vector3(c.x, c.y + 1.0, c.z), orbit * 0.95, kFast);
        R0.setExpression("love", 1.3); R1.setExpression("love", 1.3);
        setBlush(R0, 1.3, dt); setBlush(R1, 1.3, dt);
        if (t > 0.5 && !a.fired.s1) { a.fired.s1 = true; this.fx.confetti(new THREE.Vector3(c.x, c.y + 2.1, c.z), 30, 1.8); this.fx.bubble(new THREE.Vector3(c.x, c.y + 2.3, c.z), "转圈圈咯~ ♪"); }
        if (t > 2.4 && !a.fired.s2) { a.fired.s2 = true; this.fx.hearts(new THREE.Vector3(c.x, c.y + 1.8, c.z), 16, 1.6); }
      } else if (a.kind === "tickle") {
        place(R0, -0.54, 0, 0, 0.7, 0.12, -0.06);
        const squirm = Math.sin(t * 19) * 0.14 * smooth(seg(t, 0.4, 0.7)) * (1 - smooth(seg(t, 3.7, 4.2)));
        place(R1, 0.55, Math.abs(Math.sin(t * 11)) * 0.09, 0, -0.28, -0.16, squirm);
        const w = smooth(seg(t, 0.2, 0.65)) * (1 - smooth(seg(t, 3.6, 4.2)));
        aimArmWorld(R0, R0.armR, new THREE.Vector3(c.x + 0.40, c.y + 0.78 + Math.sin(t * 28) * 0.06, c.z + 0.26), w, kFast);
        R0.setExpression("happy", 1.0);
        R1.setExpression("laugh", 1.5);
        setBlush(R0, 1.0, dt); setBlush(R1, 1.6, dt);
        if (t > 0.6 && !a.fired.t1) { a.fired.t1 = true; this.fx.bubble(new THREE.Vector3(c.x + 0.55, c.y + 2.1, c.z + 0.2), "哈哈哈别挠啦~"); }
        if (t > 0.6 && t < 3.6) {
          a.lastHeart = (a.lastHeart || 0) + dt;
          if (a.lastHeart > 0.35) { a.lastHeart = 0; this.fx.sparkles(new THREE.Vector3(c.x + 0.55, c.y + 1.3, c.z), 3, 0.9); }
        }
      }

      // 收尾清理道具 & 结束动作
      if (t >= a.dur) {
        a.props.forEach(p => { if (p.mesh.parent) p.mesh.parent.remove(p.mesh); });
        a.rigs.forEach(R => { if (R.label) R.label.sprite.visible = true; });
        this.act = null;
        return false;
      }
      return true;
    }
  }

  function rigLocalAim(rig, arm, localBodyTarget, weight, kL) {
    // 在 body 局部坐标系下给手一个目标点（转向世界再平滑 slerp）
    if (weight <= 0.001) return;
    const worldT = rig.body.localToWorld(localBodyTarget.clone());
    aimArmWorld(rig, arm, worldT, weight, kL);
  }

  /* ============================================================
     场景一：首页 3D 宠物小屋
     ============================================================ */
  const PET_PHRASES = ["喵~ 喜欢你", "再摸一下下", "贴贴~", "今天也很想你", "嘿嘿，好舒服", "要一直在一起哦"];
  const PET_HAPPY_PHRASES = ["好耶！喜欢你！", "抱抱最开心了", "爱你们哟 ♥", "今天心情超好"];

  class PetScene {
    constructor(container) {
      this.container = container;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(33, 1, 0.1, 80);
      this.renderer = makeRenderer(container);
      setupLights(this.scene, 6);

      this.fx = new FxLayer(this.scene);
      this.pointer = new THREE.Vector2(0, 0);
      this.raycaster = new THREE.Raycaster();
      this.azimuth = 0; this.targetAzimuth = 0;
      this.elev = 0; this.targetElev = 0;
      this.lastDragEnd = 0;

      // 小屋地台与地毯
      const floor = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.7, 0.26, 48), mat(0xf3e3d3, 0.75));
      floor.position.y = -0.13;
      floor.receiveShadow = true;
      this.scene.add(floor);

      const rug = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.05, 0.05, 48), mat(0xfbe9e3, 0.85));
      rug.position.y = 0.025;
      rug.receiveShadow = true;
      this.scene.add(rug);
      const rugRing = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.025, 8, 64), mat(0xefc5b8, 0.8));
      rugRing.rotation.x = Math.PI / 2;
      rugRing.position.y = 0.055;
      this.scene.add(rugRing);

      // 半圆暖色背景墙（完整包裹背后的娃娃屋一角：θ∈[0.5π,1.5π] 对应 x=±r 到背后 z=-r）
      const wallGeo = new THREE.CylinderGeometry(2.58, 2.58, 2.7, 48, 1, true, Math.PI * 0.5, Math.PI);
      const wall = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ color: 0xfcefe6, roughness: 0.9, side: THREE.DoubleSide }));
      wall.position.y = 1.35;
      wall.receiveShadow = true;
      this.scene.add(wall);

      // 墙面圆形小窗与窗框（贴在后方弧形墙上）
      const windowGroup = new THREE.Group();
      const winAng = Math.PI * 0.64; // 左后方
      windowGroup.position.set(Math.sin(winAng) * 2.53, 1.78, Math.cos(winAng) * 2.53);
      windowGroup.rotation.y = winAng + Math.PI; // 朝向屋内圆心
      const winGlow = new THREE.Mesh(new THREE.CircleGeometry(0.40, 32), new THREE.MeshBasicMaterial({ color: 0xfff5d6 }));
      windowGroup.add(winGlow);
      const winFrame = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.042, 10, 32), mat(0xe3b892, 0.6));
      windowGroup.add(winFrame);
      const bar1 = new THREE.Mesh(roundedBoxGeo(0.05, 0.82, 0.05, 0.015), mat(0xe3b892, 0.6));
      const bar2 = bar1.clone(); bar2.rotation.z = Math.PI / 2;
      windowGroup.add(bar1, bar2);
      this.scene.add(windowGroup);

      // 墙顶一圈暖色小灯串（贴在弧形墙内侧）与木色顶边条
      const wallRim = new THREE.Mesh(new THREE.TorusGeometry(2.58, 0.055, 10, 56, Math.PI), mat(0xe6c19f, 0.6));
      wallRim.rotation.x = -Math.PI / 2;
      wallRim.position.y = 2.7;
      this.scene.add(wallRim);

      const hemiWarm = new THREE.AmbientLight(0xffe8d2, 0.28);
      this.scene.add(hemiWarm);

      for (let i = 0; i <= 14; i++) {
        const ang = Math.PI * (0.55 + 0.90 * (i / 14)); // 右后 → 正后 → 左后
        const xx = Math.sin(ang) * 2.50, zz = Math.cos(ang) * 2.50;
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd28a : 0xffb3a3 }));
        bulb.position.set(xx, 2.36 - Math.sin((i / 14) * Math.PI) * 0.12, zz);
        this.scene.add(bulb);
      }

      // 软靠垫（宠物的好朋友座位）
      const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.62, 0.20, 32), mat(0xf4c7bd, 0.8));
      cushion.position.set(-1.42, 0.12, -0.55);
      cushion.scale.set(1, 1, 0.88);
      cushion.castShadow = cushion.receiveShadow = true;
      this.scene.add(cushion);

      // 绿植盆栽
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.36, 20), mat(0xd98e73, 0.7));
      pot.position.set(1.55, 0.18, -0.85);
      pot.castShadow = pot.receiveShadow = true;
      this.scene.add(pot);
      [[0, 0.42, 0], [-0.14, 0.36, 0.04], [0.14, 0.38, 0.02], [0, 0.34, 0.13], [0.03, 0.36, -0.13]].forEach((p, i) => {
        const leaf = ball(this.scene, 0.16, i % 2 ? 0x8ab888 : 0xa4cba0, [1.55 + p[0], p[1], -0.85 + p[2]], [0.7, 1.35, 0.55], 0.6);
        leaf.rotation.z = -p[0] * 3;
      });

      // 小玩具球（可点）
      this.ball = new THREE.Group();
      const bMain = new THREE.Mesh(new THREE.SphereGeometry(0.20, 24, 18), mat(0xf4c167, 0.45));
      bMain.castShadow = true;
      const bBand = new THREE.Mesh(new THREE.TorusGeometry(0.198, 0.025, 8, 32), mat(0xe97f73, 0.45));
      bBand.rotation.x = Math.PI / 2.6;
      this.ball.add(bMain, bBand);
      this.ball.position.set(1.28, 0.20, 0.78);
      this.scene.add(this.ball);
      this.ballAnim = 0;

      // 宠物
      this.pet = createPetModel("cream");
      this.pet.root.position.set(0, 0.05, 0.1);
      this.scene.add(this.pet.root);

      // 双人小人（默认藏起来，发糖时登场）
      this.rigA = createChibi({ name: "我", hair: 0x34241d, outfit: 0x7ea6d6, pocket: 0x6a92c2, accent: 0xf7efe6 });
      this.rigB = createChibi({ name: "TA", hair: 0x6e4431, outfit: 0xf29aa4, accent: 0xfff3f1, dress: true });
      this.rigA.root.visible = this.rigB.root.visible = false;
      this.scene.add(this.rigA.root, this.rigB.root);

      this.duo = new DuoChoreo(this.fx, new THREE.Vector3(0, 0.05, 0.55));
      this.duo.sceneRef = this.scene;
      this.duoActiveTimer = 0;

      // 宠物独立动作状态
      this.petAct = null;
      this.petHand = makeHand();
      this.petHand.visible = false;
      this.scene.add(this.petHand);
      this.strawberry = null;
      this.nextBlink = 2.2;
      this.blinkT = -1;
      this.petExprTimer = 0;
      this.moodLevel = 80;
      this.petMode = "normal";
      this.heartTimer = 0;

      this.bindEvents();
      this.resize();
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(container);
    }

    bindEvents() {
      const el = this.renderer.domElement;
      let down = false, sx = 0, sy = 0, moved = 0, lastX = 0, lastStroke = 0, strokeFlip = 0, lastDir = 0;

      const updatePointer = e => {
        const r = el.getBoundingClientRect();
        this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      };

      el.addEventListener("pointerdown", e => {
        down = true; moved = 0;
        sx = e.clientX; sy = e.clientY; lastX = e.clientX;
        updatePointer(e);
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      });

      el.addEventListener("pointermove", e => {
        updatePointer(e);
        if (!down) return;
        const dx = e.clientX - lastX, dy = e.clientY - sy;
        moved += Math.abs(dx) + Math.abs(dy);
        lastX = e.clientX;
        sy = e.clientY;
        this.targetAzimuth = clamp(this.targetAzimuth - dx * 0.0055, -0.85, 0.85);
        // 如果手指在宠物身上来回滑动 -> 直接摸头！
        const hits = this.hitPet(e);
        const dir = dx > 1 ? 1 : dx < -1 ? -1 : 0;
        const now = performance.now();
        if (hits && dir !== 0) {
          if (lastDir !== 0 && dir !== lastDir && now - lastStroke > 350) {
            lastStroke = now;
            strokeFlip++;
            if (strokeFlip % 2 === 1) this.triggerPetAction("petPat");
          }
          lastDir = dir;
        }
      });

      function noop() {}

      const finish = e => {
        if (!down) return;
        down = false;
        this.lastDragEnd = performance.now();
        const dist = Math.hypot(e.clientX - sx, e.clientY - sy);
        if (dist < 8) {
          updatePointer(e);
          const rect = el.getBoundingClientRect();
          const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
          const ballHit = this.raycaster.intersectObject(this.ball, true);
          if (ballHit.length) { this.ballAnim = 2.0; this.triggerPetAction("petBall"); return; }
          const petHit = this.raycaster.intersectObject(this.pet.root, true);
          if (petHit.length) { this.triggerPetAction("petPat"); return; }
        }
      };
      el.addEventListener("pointerup", finish);
      el.addEventListener("pointercancel", () => { down = false; });
      el.addEventListener("pointerleave", () => { this.pointer.set(0, 0); });
    }

    hitPet(e) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
      return this.raycaster.intersectObject(this.pet.root, true).length > 0;
    }

    resize() {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // 窄屏稍微拉远一点保证构图完整
      this.baseCamDist = w / h < 0.85 ? 7.4 : 6.4;
      this.camera.updateProjectionMatrix();
    }

    setNames(a, b) {
      this.rigA.setName(a || "我");
      this.rigB.setName(b || "TA");
    }

    setSkin(skin) { this.pet.setSkin(skin || "cream"); }

    setMood(level) {
      this.moodLevel = level;
    }

    triggerPetAction(kind) {
      if (kind === "feed") {
        if (this.petAct && this.petAct.kind === "feed") return;
        this.clearPetActProps();
        const s = makeStrawberry();
        s.position.set(0, 2.6, 0.95);
        this.scene.add(s);
        this.strawberry = s;
        this.petAct = { kind: "feed", t: 0, dur: 3.8 };
      } else if (kind === "petPat") {
        if (!this.petAct || this.petAct.kind !== "petPat") {
          this.clearPetActProps();
          this.petAct = { kind: "petPat", t: 0, dur: 2.4 };
        } else {
          this.petAct.t = Math.max(0, this.petAct.t - 0.3); // 连续摸头就延长快乐
        }
      } else if (kind === "petTickle") {
        this.clearPetActProps();
        this.petAct = { kind: "petTickle", t: 0, dur: 2.5 };
      } else if (kind === "petHug") {
        this.clearPetActProps();
        this.petAct = { kind: "petHug", t: 0, dur: 2.8 };
      } else if (kind === "petBall") {
        this.petAct = { kind: "petBall", t: 0, dur: 2.4 };
      }
    }

    clearPetActProps() {
      if (this.strawberry) { this.scene.remove(this.strawberry); this.strawberry = null; }
      this.petHand.visible = false;
      this.pet.face.mouthOpen.scale.set(0.075, 0.065, 0.025);
    }

    playCoupleGesture(kind, giver = "a") {
      this.duoActiveTimer = GESTURE_DUR[kind] || 4.8;
      this.rigA.root.scale.setScalar(1);
      this.rigB.root.scale.setScalar(1);
      // 摸摸头/挠痒时让发起方站在左侧伸手去逗对方
      let rigs = [this.rigA, this.rigB];
      if (kind === "pat" || kind === "tickle") {
        if (giver === "b") {
          this.rigB.root.position.set(-0.9, 0.05, 0.6);
          this.rigA.root.position.set(0.9, 0.05, 0.6);
        } else {
          this.rigA.root.position.set(-0.9, 0.05, 0.6);
          this.rigB.root.position.set(0.9, 0.05, 0.6);
        }
        if (giver === "b") {
          // 交换对象引用让 giver 在前
          rigs = [this.rigB, this.rigA];
        }
      } else {
        this.rigA.root.position.set(-1.05, 0.05, 0.6);
        this.rigB.root.position.set(1.05, 0.05, 0.6);
      }
      this.duoRigs = rigs;
      this.duo.start(kind, rigs);
      this.rigA.root.visible = this.rigB.root.visible = true;
      this.petExprTimer = 3.5;
      this.pet.setExpr("love");
    }

    update(dt, t) {
      this.fx.update(dt, t);

      // 镜头缓动（拖动后 4 秒轻柔回正 + 微呼吸感）
      if (performance.now() - this.lastDragEnd > 4000 && Math.abs(this.targetAzimuth) > 0.02) {
        this.targetAzimuth = lerp(this.targetAzimuth, Math.sin(t * 0.45) * 0.10, dt * 0.8);
      }
      this.azimuth = lerp(this.azimuth, this.targetAzimuth, 1 - Math.exp(-dt * 8));
      const dist = this.baseCamDist || 6.4;
      const focusY = this.duoActiveTimer > 0 ? 0.95 : 0.78;
      this.camera.position.set(Math.sin(this.azimuth) * dist, (this.duoActiveTimer > 0 ? 2.45 : 2.55) + Math.sin(t * 0.6) * 0.05, Math.cos(this.azimuth) * dist);
      this.camera.lookAt(0, focusY, 0.12);

      // ---------- 宠物更新 ----------
      const P = this.pet;
      P.state.happy = Math.max(0, P.state.happy - dt * 0.5);
      let py = 0.05, pz = 0.1, px = 0;
      const act = this.petAct;
      let acted = false;

      if (act) {
        act.t += dt;
        const at = act.t;
        P.setExpr("happy");
        if (act.kind === "feed" && this.strawberry) {
          const drop = smooth(seg(at, 0, 0.65));
          this.strawberry.position.set(0, lerp(2.6, 0.72, drop), 0.92);
          this.strawberry.rotation.y += dt * 2;
          P.body.rotation.x = lerp(P.body.rotation.x, 0.14, 0.1);
          // 咬 4 口
          if (at > 0.7) {
            const eatT = at - 0.7;
            const bite = Math.floor(eatT / 0.55);
            const chomp = Math.abs(Math.sin(eatT * 11));
            P.face.mouthOpen.scale.set(0.075 * (0.8 + chomp * 0.5), 0.065 * (0.8 + chomp * 0.7), 0.025);
            P.body.scale.set(1 + chomp * 0.05, 1 - chomp * 0.06, 1 + chomp * 0.04);
            P.head.rotation.x = Math.sin(eatT * 22) * 0.08;
            const rem = Math.max(0.05, 1 - (at - 0.7) / 2.2);
            this.strawberry.scale.setScalar(rem);
            P.setExpr(at % 0.6 > 0.5 ? "love" : "eat");
            if (bite > 0 && this.lastBite !== bite && bite <= 4) {
              this.lastBite = bite;
              this.fx.sparkles(new THREE.Vector3(0, 0.8, 1.0), 3, 0.4);
            }
          }
          if (at > 2.95) {
            if (this.strawberry) { this.scene.remove(this.strawberry); this.strawberry = null; }
            P.body.rotation.x = 0;
            P.body.scale.set(1, 1, 1);
            this.triggerPetAction("petHug");
            this.fx.bubble(new THREE.Vector3(0, 1.95, 0.4), "吧唧吧唧…吃饱啦 ♥", { duration: 2.4 });
          }
        } else if (act.kind === "petPat") {
          this.petHand.visible = true;
          const press = Math.abs(Math.sin(at * 9));
          this.petHand.position.set(Math.sin(at * 9) * 0.18, 1.48 - press * 0.06, 0.22);
          this.petHand.rotation.set(0.35, 0, -0.15 + Math.sin(at * 9) * 0.12);
          P.body.scale.set(1 + press * 0.03, 1 - press * 0.06, 1 + press * 0.03);
          P.head.rotation.z = Math.sin(at * 9) * 0.07;
          P.earL.group.rotation.z = 0.32 - Math.abs(Math.sin(at * 6)) * 0.25;
          P.earR.group.rotation.z = -0.32 + Math.abs(Math.sin(at * 6 + 1)) * 0.25;
          this.heartTimer += dt;
          if (this.heartTimer > 0.35) { this.heartTimer = 0; this.fx.hearts(new THREE.Vector3(0, 1.45, 0.2), 2, 0.5); }
          if (!act.said) {
            act.said = true;
            this.fx.bubble(new THREE.Vector3(0, 2.0, 0.4), Math.random() > 0.35 ? "再摸一下下~" : "好舒服呀 ♥");
          }
        } else if (act.kind === "petTickle") {
          this.petHand.visible = true;
          this.petHand.position.set(0.62, 0.85, 0.5);
          this.petHand.rotation.set(0.3, 0, Math.sin(at * 30) * 0.3);
          P.body.rotation.z = Math.sin(at * 22) * 0.14;
          py += Math.abs(Math.sin(at * 14)) * 0.14;
          P.setExpr("laugh");
          if (!act.said) { act.said = true; this.fx.bubble(new THREE.Vector3(0, 2.0, 0.4), "哈哈哈痒死啦~"); this.fx.sparkles(new THREE.Vector3(0, 1.3, 0.4), 10, 1); }
        } else if (act.kind === "petHug") {
          const u = seg(at, 0, 0.45);
          const hop = Math.sin(Math.PI * Math.min(1, (at % 1.2) / 0.6)) * 0.28;
          py += hop;
          pz += Math.sin(Math.PI * u) * 0.55;
          P.armL.rotation.z = lerp(P.armL.rotation.z, 1.2, 0.12);
          P.armR.rotation.z = lerp(P.armR.rotation.z, -1.2, 0.12);
          P.setExpr("love");
          P.body.rotation.z = Math.sin(at * 8) * 0.1;
          if (!act.said) { act.said = true; this.fx.hearts(new THREE.Vector3(0, 1.4, 0.4), 14, 1); this.fx.bubble(new THREE.Vector3(0, 2.05, 0.5), "抱住你啦！啵~", { duration: 2.2 }); }
        } else if (act.kind === "petBall") {
          const hop = Math.abs(Math.sin(at * 7)) * 0.35;
          py += hop;
          px = Math.sin(at * 3) * 0.55;
          pz += 0.35 + Math.cos(at * 3) * 0.15;
          P.root.rotation.y = Math.sin(at * 3) * 0.35;
          P.setExpr("love");
          if (!act.said) { act.said = true; this.fx.bubble(new THREE.Vector3(0, 2.0, 0.4), "球球！一起玩~", { duration: 2 }); }
        }

        if (at >= act.dur) {
          this.petAct = null;
          this.lastBite = 0;
          this.clearPetActProps();
        }
      }

      // 空闲时的灵动状态
      const breathe = Math.sin(t * 2.3);
      if (!act || act.kind !== "feed" || act.t >= 3.0) {
        if (!act) {
          P.body.scale.x = lerp(P.body.scale.x, 1 + breathe * 0.018, 0.1);
          P.body.scale.y = lerp(P.body.scale.y, 1 - breathe * 0.02, 0.1);
          P.body.scale.z = lerp(P.body.scale.z, 1 + breathe * 0.018, 0.1);
          P.body.rotation.x = lerp(P.body.rotation.x, this.moodLevel < 40 ? 0.08 : 0, 0.08);
          P.body.rotation.z = lerp(P.body.rotation.z, Math.sin(t * 1.1) * 0.03, 0.06);
          py += Math.abs(Math.sin(t * 2.3)) * 0.03 + (this.moodLevel >= 80 ? Math.max(0, Math.sin(t * 2.4)) * 0.04 : 0);
        }
      }

      // 双人表演时宠物跳上左侧粉坐垫站着鼓掌加油（跳跃放在目标值内，不做反馈叠加）
      if (this.duoActiveTimer > 0) {
        this.duoActiveTimer -= dt;
        const kc = 1 - Math.exp(-dt * 6);
        px = lerp(P.root.position.x, -1.42, kc);
        pz = lerp(P.root.position.z, -0.50, kc);
        this.petFloorY = lerp(this.petFloorY != null ? this.petFloorY : 0.05, 0.22, kc);
        py = this.petFloorY + Math.abs(Math.sin(t * 8)) * 0.16;
        P.root.rotation.y = lerp(P.root.rotation.y, 0.55, 0.08);
        P.armL.rotation.z = lerp(P.armL.rotation.z, 1.1 + Math.sin(t * 12) * 0.3, 0.15);
        P.armR.rotation.z = lerp(P.armR.rotation.z, -1.1 - Math.sin(t * 12) * 0.3, 0.15);
        P.setExpr("love");
        this.duo.update(dt);
      } else if (!this.duo.act) {
        if (this.rigA.root.visible) {
          // 缩小退场
          const sc = Math.max(0.001, this.rigA.root.scale.x - dt * 4);
          this.rigA.root.scale.setScalar(sc);
          this.rigB.root.scale.setScalar(sc);
          if (sc < 0.05) {
            this.rigA.root.visible = this.rigB.root.visible = false;
            this.rigA.root.scale.setScalar(1);
            this.rigB.root.scale.setScalar(1);
          }
        }
        if (!act) {
          const kh = 1 - Math.exp(-dt * 4);
          px = lerp(P.root.position.x, 0, kh);
          pz = lerp(P.root.position.z, 0.1, kh);
          this.petFloorY = lerp(this.petFloorY != null ? this.petFloorY : 0.05, 0.05, kh);
          py = this.petFloorY + Math.abs(Math.sin(t * 2.3)) * 0.03;
        }
        P.root.rotation.y = lerp(P.root.rotation.y, this.pointer.x * 0.32, 0.06);
      }

      if (!this.duo.act && act) {
        // 宠物独立动作时手部自然复位
        P.armL.rotation.z = lerp(P.armL.rotation.z, 0.22, 0.1);
        P.armR.rotation.z = lerp(P.armR.rotation.z, -0.22, 0.1);
      }

      P.root.position.set(px, py, pz);
      P.tail.rotation.y = Math.sin(t * (this.moodLevel > 60 ? 8 : 3.5)) * 0.55;

      // 耳朵呼吸摆动
      if (!act || act.kind !== "petPat") {
        P.earL.group.rotation.z = lerp(P.earL.group.rotation.z, 0.32 + Math.sin(t * 2.1) * 0.06, 0.1);
        P.earR.group.rotation.z = lerp(P.earR.group.rotation.z, -0.32 - Math.cos(t * 1.9) * 0.06, 0.1);
      }

      // 眨眼
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) { this.blinkT = 0.16; this.nextBlink = 2.4 + Math.random() * 2.8; }
      if (this.blinkT >= 0) {
        this.blinkT -= dt;
        P.face.eyeL.scale.y = P.face.eyeR.scale.y = 0.15;
        if (this.blinkT < 0) { P.face.eyeL.scale.y = P.face.eyeR.scale.y = 1; }
      } else if (!act) {
        P.setExpr(this.petExprTimer > 0 ? "love" : (this.moodLevel >= 60 ? "normal" : "normal"));
        if (this.petExprTimer > 0) this.petExprTimer -= dt;
      }

      // 眼神跟随鼠标/手指
      const lookX = clamp(this.pointer.x, -1, 1), lookY = clamp(this.pointer.y, -1, 1);
      if (!act || act.kind !== "petPat") P.head.rotation.x = lerp(P.head.rotation.x, -lookY * 0.14, 0.08);
      P.head.rotation.y = lerp(P.head.rotation.y, lookX * 0.25, 0.08);
      if (!act) P.head.rotation.z = lerp(P.head.rotation.z, 0, 0.1);

      // 玩具球弹跳
      if (this.ballAnim > 0) {
        this.ballAnim -= dt;
        this.ball.position.y = 0.2 + Math.abs(Math.sin(this.ballAnim * 10)) * 0.7 * Math.min(1, this.ballAnim);
        this.ball.rotation.z += dt * 6;
        if (this.ballAnim <= 0) this.ball.position.y = 0.2;
      }

      this.renderer.render(this.scene, this.camera);
    }
  }

  /* ============================================================
     场景二：3D 飞行棋棋盘 + 立体骰子 + 双人角色动作
     ============================================================ */
  const COLS = 7;
  const SPACING = 1.24;
  const TILE_W = 1.08;
  const TILE_TOP_Y = 0.24;
  const STAGE_Z = 4.65; // 棋盘前方的小舞台（圆毯）

  const TILE_STYLE = {
    start:    { bg: "#4b6584", top: "#5b7899", label: "起点", num: 0xffffff },
    truth:    { bg: "#f9e4dc", top: "#fdf0ea", label: "真心话", num: "#b55446", icon: "?" },
    dare:     { bg: "#f6e6c6", top: "#fcf4e3", label: "大冒险", num: "#a9782b", icon: "!" },
    intimate: { bg: "#f8dce3", top: "#fdeef2", label: "亲密", num: "#bd5575", icon: "heart" },
    moveF:    { bg: "#deedda", top: "#eff8ec", label: "顺风+2", num: "#4e7c42", icon: "up" },
    moveB:    { bg: "#dde8f6", top: "#eef4fc", label: "逆风-2", num: "#4a6c99", icon: "down" },
    lucky:    { bg: "#f8e9b8", top: "#fdf6df", label: "幸运卡", num: "#9d7722", icon: "star" },
    rest:     { bg: "#ebe6e1", top: "#f7f4f0", label: "歇一格", num: "#7c7067", icon: "rest" },
    end:      { bg: "#d9776a", top: "#e78b7e", label: "终点", num: "#ffffff", icon: "heart" }
  };

  function makeTileTexture(type, idx) {
    const st = TILE_STYLE[type] || TILE_STYLE.rest;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = st.top;
    ctx.fillRect(0, 0, 512, 512);

    // 外圈柔和边线（加粗让相邻棋格分界更清楚）
    ctx.strokeStyle = st.bg;
    ctx.lineWidth = 24;
    drawRoundRect(ctx, 14, 14, 484, 484, 72);
    ctx.stroke();

    // 序号
    ctx.fillStyle = st.num;
    ctx.font = "700 78px 'Georgia','Times New Roman',serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(String(idx), 46, 32);

    // 中心图案（矢量绘制，跨平台清晰一致）
    const cx = 256, cy = 262;
    ctx.save();
    if (st.icon === "heart") {
      drawHeart2D(ctx, cx, cy + 10, 175, st.num);
    } else if (st.icon === "up" || st.icon === "down") {
      ctx.fillStyle = st.num;
      ctx.beginPath();
      if (st.icon === "up") {
        ctx.moveTo(cx, cy - 85); ctx.lineTo(cx + 90, cy + 10); ctx.lineTo(cx + 38, cy + 10);
        ctx.lineTo(cx + 38, cy + 88); ctx.lineTo(cx - 38, cy + 88); ctx.lineTo(cx - 38, cy + 10); ctx.lineTo(cx - 90, cy + 10);
      } else {
        ctx.moveTo(cx, cy + 85); ctx.lineTo(cx + 90, cy - 10); ctx.lineTo(cx + 38, cy - 10);
        ctx.lineTo(cx + 38, cy - 88); ctx.lineTo(cx - 38, cy - 88); ctx.lineTo(cx - 38, cy - 10); ctx.lineTo(cx - 90, cy - 10);
      }
      ctx.closePath();
      ctx.fill();
    } else if (st.icon === "star") {
      ctx.fillStyle = st.num;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5;
        const r = i % 2 === 0 ? 96 : 42;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    } else if (st.icon === "?") {
      ctx.fillStyle = st.num;
      ctx.font = "800 205px Georgia, serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", cx, cy + 10);
    } else if (st.icon === "!") {
      ctx.fillStyle = st.num;
      ctx.font = "800 205px Georgia, serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("!", cx, cy + 10);
    } else if (st.icon === "rest") {
      // 小咖啡杯
      ctx.fillStyle = st.num;
      drawRoundRect(ctx, cx - 56, cy - 36, 96, 82, 20);
      ctx.fill();
      ctx.strokeStyle = st.num;
      ctx.lineWidth = 16;
      ctx.beginPath(); ctx.arc(cx + 48, cy + 4, 28, -Math.PI / 2, Math.PI / 2); ctx.stroke();
      ctx.lineWidth = 10;
      [-18, 12].forEach(ox => {
        ctx.beginPath(); ctx.moveTo(cx + ox, cy - 52); ctx.quadraticCurveTo(cx + ox - 12, cy - 74, cx + ox, cy - 94); ctx.stroke();
      });
    } else {
      // start / end 文字
      ctx.fillStyle = st.num;
      ctx.font = "700 112px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(st.label, cx, cy + 8);
    }
    ctx.restore();

    // 底部小标签
    if (type !== "start" && type !== "end") {
      ctx.fillStyle = st.num;
      ctx.font = "700 42px 'PingFang SC','Microsoft YaHei',sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(st.label, cx, 478);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  function makeDieFaceTexture(n) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff6e9";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = "#e3ad94";
    ctx.lineWidth = 12;
    drawRoundRect(ctx, 10, 10, 236, 236, 42);
    ctx.stroke();
    const pipPos = {
      1: [[0.5, 0.5]],
      2: [[0.28, 0.28], [0.72, 0.72]],
      3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
      4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
      5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
      6: [[0.28, 0.25], [0.72, 0.25], [0.28, 0.5], [0.72, 0.5], [0.28, 0.75], [0.72, 0.75]]
    };
    (pipPos[n] || pipPos[1]).forEach(([px, py], i) => {
      ctx.beginPath();
      ctx.arc(px * 256, py * 256, n === 1 ? 36 : 26, 0, Math.PI * 2);
      ctx.fillStyle = n === 1 || n === 4 ? "#d9534f" : "#3b2e2a";
      ctx.fill();
    });
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // 骰子 6 个面材质顺序：+X, -X, +Y, -Y, +Z, -Z → 对应点数 3, 4, 1, 6, 2, 5
  const DIE_MATS = [3, 4, 1, 6, 2, 5].map(n => new THREE.MeshStandardMaterial({
    map: makeDieFaceTexture(n), roughness: 0.34, metalness: 0.02
  }));
  // 让点数 n 转到顶面 (+Y) 的欧拉角（保证牌面朝向镜头端正）
  const DIE_FACE_EULER = {
    1: new THREE.Euler(0, 0, 0),
    6: new THREE.Euler(Math.PI, 0, 0),
    3: new THREE.Euler(0, 0, Math.PI / 2),  // +X (3) 转到 +Y: 绕Z转 -90°？验证：x 轴绕 Z 旋转 -90° → (0,-1,0)，+90° → (0,+1,0)。故用 -π/2? 见下面精确计算
    4: new THREE.Euler(0, 0, -Math.PI / 2),
    2: new THREE.Euler(-Math.PI / 2, 0, 0), // +Z (2) 绕 X 旋转 +90°: z→ -y? 绕 X 旋转 θ: z' = y sinθ + z cosθ, y' = y cosθ - z sinθ。要把 (0,0,1) 转到 (0,1,0)：y' = -sinθ = 1 → θ = -π/2。对！
    5: new THREE.Euler(Math.PI / 2, 0, 0)
  };
  DIE_FACE_EULER[3] = new THREE.Euler(0, 0, -Math.PI / 2); // 向量 (1,0,0) 绕 Z 旋转 θ: x'=cosθ, y'=sinθ。要 y'=1 → θ=+π/2! 修正如下：
  DIE_FACE_EULER[3] = new THREE.Euler(0, 0, Math.PI / 2);
  DIE_FACE_EULER[4] = new THREE.Euler(0, 0, -Math.PI / 2);
  // 再核对 X/Y 向量旋转公式：y' = y cosθ - z sinθ；对 +Z(0,0,1): y' = -sinθ，θ = -π/2 得 y'=1 ✓，z' = cosθ = 0 ✓
  // 对 +X(1,0,0) 绕 Z 旋转：x' = x cosθ - y sinθ = cosθ；y' = x sinθ + y cosθ = sinθ → θ = +π/2 得 y'=1 ✓
  DIE_FACE_EULER[3] = new THREE.Euler(0, 0, Math.PI / 2);
  DIE_FACE_EULER[4] = new THREE.Euler(0, 0, -Math.PI / 2);

  class ChessScene {
    constructor(container, DATA) {
      this.container = container;
      this.DATA = DATA;
      this.END = DATA.tiles.length - 1;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 120);
      this.renderer = makeRenderer(container);
      setupLights(this.scene, 9);

      this.fx = new FxLayer(this.scene);
      this.tilePos = [];
      this.tileMeshes = [];
      this.luckyStars = [];
      this.clouds = [];
      this.azimuth = 0.0; this.targetAzimuth = 0.0;
      this.zoomMul = 1.0; this.targetZoom = 1.0;
      this.camPos = new THREE.Vector3(0, 9.5, 11.5);
      this.camLook = new THREE.Vector3(0, 0, 0.6);
      this.camFocusTimer = 0;

      this.buildBoard();

      // 两个 Q 版角色
      this.rigA = createChibi({ name: "我", hair: 0x34241d, outfit: 0x7ea6d6, pocket: 0x6a92c2, accent: 0xf7efe6 });
      this.rigB = createChibi({ name: "TA", hair: 0x6e4431, outfit: 0xf29aa4, accent: 0xfff3f1, dress: true });
      this.scene.add(this.rigA.root, this.rigB.root);

      this.tileA = 0; this.tileB = 0;
      this.posA = new THREE.Vector3(); this.posB = new THREE.Vector3();
      this.hopA = null; this.hopB = null;
      this.idlePhaseA = 0; this.idlePhaseB = 1.6;
      this.nextBlinkA = 2.1; this.nextBlinkB = 3.3;
      this.blinkA = -1; this.blinkB = -1;

      this.duo = new DuoChoreo(this.fx, new THREE.Vector3(0, 0.04, STAGE_Z));
      this.duo.sceneRef = this.scene;
      this.stageReturnTimer = 0;

      // 立体骰子
      this.dice = new THREE.Mesh(roundedBoxGeo(0.68, 0.68, 0.68, 0.1), DIE_MATS);
      // roundedBoxGeo 是 ExtrudeGeometry，材质分组只有一个！改用 BoxGeometry 保证 6 面 6 材质精确
      this.scene.remove(this.dice);
      this.dice = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 0.64), DIE_MATS);
      this.dice.castShadow = true;
      this.dice.position.set(0, 1.2, 4.0);
      this.scene.add(this.dice);
      this.dieRoll = null;

      this.raycaster = new THREE.Raycaster();
      this.pointer = new THREE.Vector2();

      this.bindControls();
      this.resize();
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(container);
    }

    tileWorld(i) {
      const row = Math.floor(i / COLS);
      const col = row % 2 === 0 ? i % COLS : COLS - 1 - (i % COLS);
      const x = (col - (COLS - 1) / 2) * SPACING;
      const z = (row - 2) * SPACING;
      return new THREE.Vector3(x, TILE_TOP_Y, z);
    }

    buildBoard() {
      // 大草地圆盘 + 奶油棋盘木底座
      const meadow = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 7.7, 0.36, 64), mat(0xdfeedd, 0.9));
      meadow.position.y = -0.58;
      meadow.receiveShadow = true;
      this.scene.add(meadow);

      const baseOuter = new THREE.Mesh(roundedBoxGeo(COLS * SPACING + 0.9, 0.42, 5 * SPACING + 0.9, 0.32), mat(0xedd9c5, 0.65));
      baseOuter.position.y = -0.14;
      baseOuter.receiveShadow = baseOuter.castShadow = true;
      this.scene.add(baseOuter);

      const baseInner = new THREE.Mesh(roundedBoxGeo(COLS * SPACING + 0.45, 0.12, 5 * SPACING + 0.45, 0.24), mat(0xfbf3ea, 0.75));
      baseInner.position.y = 0.07;
      baseInner.receiveShadow = true;
      this.scene.add(baseInner);

      // 35 格立体圆角砖 + 顶面图案
      for (let i = 0; i <= this.END; i++) {
        const type = this.DATA.tiles[i] || "rest";
        const st = TILE_STYLE[type] || TILE_STYLE.rest;
        const pos = this.tileWorld(i);
        this.tilePos.push(pos);

        const block = new THREE.Mesh(roundedBoxGeo(TILE_W, 0.20, TILE_W, 0.16), mat(parseInt(st.bg.slice(1), 16), 0.58));
        block.position.set(pos.x, 0.14, pos.z);
        block.castShadow = block.receiveShadow = true;
        block.userData.tileIdx = i;
        this.scene.add(block);
        this.tileMeshes.push(block);

        const topMat = new THREE.MeshStandardMaterial({ map: makeTileTexture(type, i), roughness: 0.55 });
        const top = new THREE.Mesh(new THREE.PlaneGeometry(TILE_W * 0.96, TILE_W * 0.96), topMat);
        top.rotation.x = -Math.PI / 2;
        top.position.set(pos.x, 0.242, pos.z);
        top.receiveShadow = true;
        this.scene.add(top);

        // 格子上的立体小装饰
        if (type === "intimate") {
          const h = new THREE.Mesh(HEART_GEO, HEART_MATS[1]);
          h.scale.setScalar(0.16);
          h.position.set(pos.x + 0.32, 0.34, pos.z - 0.30);
          h.rotation.x = -0.3;
          this.scene.add(h);
          this.luckyStars.push({ mesh: h, baseY: 0.34, phase: i, spin: 0.8 });
        } else if (type === "lucky") {
          const star = new THREE.Mesh(STAR_GEO, mat(0xf2c14e, 0.3, 0.45));
          star.scale.setScalar(1.35);
          star.position.set(pos.x + 0.26, 0.38, pos.z - 0.26);
          star.rotation.x = -0.5;
          star.castShadow = true;
          this.scene.add(star);
          this.luckyStars.push({ mesh: star, baseY: 0.38, phase: i, spin: 2.0 });
        } else if (type === "moveF" || type === "moveB") {
          // 立体小箭头锥
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.24, 16), mat(type === "moveF" ? 0x7bb574 : 0x7aa0d8, 0.45));
          cone.position.set(pos.x + 0.28, 0.36, pos.z - 0.26);
          if (type === "moveB") cone.rotation.z = Math.PI;
          this.scene.add(cone);
        }
      }

      // 终点小皇冠/爱心奖杯台
      const endP = this.tileWorld(this.END);
      const trophy = new THREE.Group();
      const bigHeart = new THREE.Mesh(HEART_GEO, HEART_MATS[0]);
      bigHeart.scale.setScalar(0.42);
      bigHeart.position.y = 0.62;
      bigHeart.castShadow = true;
      trophy.add(bigHeart);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 0.32, 16), mat(0xf2c14e, 0.3, 0.5));
      stem.position.y = 0.26;
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.10, 0.22, 20), mat(0xf2c14e, 0.3, 0.5));
      cup.position.y = 0.12;
      trophy.add(stem, cup);
      trophy.position.set(endP.x - 0.3, TILE_TOP_Y, endP.z - 0.2);
      this.scene.add(trophy);
      this.luckyStars.push({ mesh: bigHeart, baseY: endP.y + 0.62, phase: 3, spin: 1.2, isTrophy: true, group: trophy });

      // 起点小花旗
      const startP = this.tileWorld(0);
      [-0.38, 0.38].forEach(ox => {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.62, 8), mat(0xd4b594, 0.5));
        pole.position.set(startP.x + ox, TILE_TOP_Y + 0.3, startP.z - 0.4);
        const flag = new THREE.Mesh(roundedBoxGeo(0.22, 0.03, 0.14, 0.01), mat(ox < 0 ? 0x7ea6d6 : 0xf29aa4, 0.5));
        flag.position.set(startP.x + ox + 0.09, TILE_TOP_Y + 0.56, startP.z - 0.4);
        this.scene.add(pole, flag);
      });

      // 前方互动小舞台（玫瑰圆毯 + 金色细边）
      const stageRug = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.72, 0.08, 48), mat(0xfbe4e6, 0.85));
      stageRug.position.set(0, 0.0, STAGE_Z);
      stageRug.receiveShadow = true;
      this.scene.add(stageRug);
      const stageTrim = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.028, 8, 64), mat(0xe8b66d, 0.45, 0.2));
      stageTrim.rotation.x = Math.PI / 2;
      stageTrim.position.set(0, 0.045, STAGE_Z);
      this.scene.add(stageTrim);
      // 舞台后面放两朵小花
      [-1.7, 1.7].forEach(ox => {
        ball(this.scene, 0.14, 0xf3b6c2, [ox, 0.22, STAGE_Z - 0.4], null, 0.6);
        ball(this.scene, 0.09, 0xf6d16b, [ox, 0.33, STAGE_Z - 0.4], null, 0.5);
      });

      // 棋盘四角小树丛
      const treeSpots = [[-5.2, -2.8], [5.2, -2.8], [-5.2, 2.4], [5.4, 2.0]];
      treeSpots.forEach(([x, z], idx) => {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 0.6, 12), mat(0xb98d6b, 0.7));
        trunk.position.set(x, -0.05, z);
        trunk.castShadow = true;
        this.scene.add(trunk);
        const c1 = idx % 2 ? 0x9ec796 : 0xb0d3a6;
        ball(this.scene, 0.56, c1, [x, 0.52, z], null, 0.7);
        ball(this.scene, 0.42, c1, [x - 0.34, 0.34, z + 0.12], null, 0.7);
        ball(this.scene, 0.40, c1, [x + 0.34, 0.36, z - 0.1], null, 0.7);
      });

      // 天上慢慢飘的小云朵
      [[-4.5, 3.4, -4.2], [4.8, 3.8, -4.6], [0.2, 4.4, -5.6]].forEach((p, i) => {
        const cg = new THREE.Group();
        ball(cg, 0.42, 0xffffff, [0, 0, 0], [1.2, 0.85, 1], 0.9).castShadow = false;
        ball(cg, 0.32, 0xffffff, [-0.42, -0.08, 0], null, 0.9).castShadow = false;
        ball(cg, 0.34, 0xffffff, [0.42, -0.06, 0.04], null, 0.9).castShadow = false;
        cg.position.set(p[0], p[1], p[2]);
        this.scene.add(cg);
        this.clouds.push({ group: cg, baseX: p[0], phase: i * 2.2 });
      });
    }

    bindControls() {
      const el = this.renderer.domElement;
      let down = false, sx = 0, sy = 0, moved = 0, lx = 0, ly = 0;
      el.style.touchAction = "none"; // 棋盘允许双指/单指自由旋转视角（页面滚动可点外部）

      el.addEventListener("pointerdown", e => {
        down = true; moved = 0; sx = lx = e.clientX; sy = ly = e.clientY;
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      });
      el.addEventListener("pointermove", e => {
        const r = el.getBoundingClientRect();
        this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
        if (!down) return;
        const dx = e.clientX - lx, dy = e.clientY - ly;
        lx = e.clientX; ly = e.clientY;
        moved += Math.abs(dx) + Math.abs(dy);
        this.targetAzimuth = clamp(this.targetAzimuth - dx * 0.006, -1.3, 1.3);
        this.targetElev = clamp((this.targetElev || 0) + dy * 0.004, -0.35, 0.55);
        this.camFocusTimer = 0; // 用户操作时取消特写锁定
      });
      el.addEventListener("pointerup", e => {
        if (!down) return;
        down = false;
        if (moved < 8) {
          // 点小人或点舞台也能触发摸头小互动
          const rect = el.getBoundingClientRect();
          const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
          const hitA = this.raycaster.intersectObject(this.rigA.root, true);
          const hitB = this.raycaster.intersectObject(this.rigB.root, true);
          if (hitA.length || hitB.length) {
            // 直接镜头推近看谁点的谁（若两人分开则单独摸头卖萌，交上层调用）
            this.fx.hearts(new THREE.Vector3(hitA.length ? this.rigA.root.position.x : this.rigB.root.position.x, 1.5, hitA.length ? this.rigA.root.position.z : this.rigB.root.position.z), 5, 0.5);
          }
        }
      });
      el.addEventListener("pointercancel", () => { down = false; });
      el.addEventListener("wheel", e => {
        e.preventDefault();
        this.targetZoom = clamp(this.targetZoom + e.deltaY * 0.001, 0.7, 1.35);
      }, { passive: false });
    }

    resize() {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.narrowFactor = this.camera.aspect < 1.25 ? Math.min(1.9, 1.25 / this.camera.aspect) : 1;
      this.camera.updateProjectionMatrix();
    }

    setNames(a, b) {
      this.rigA.setName(a || "我");
      this.rigB.setName(b || "TA");
    }

    piecePosForTile(idx, otherIdx, sideSign = 0) {
      const p = this.tilePos[clamp(idx, 0, this.END)] || this.tilePos[0];
      const same = idx === otherIdx;
      const dx = same ? sideSign * 0.32 : 0;
      const dz = same ? (sideSign < 0 ? 0.18 : -0.16) : 0;
      return new THREE.Vector3(p.x + dx, TILE_TOP_Y + 0.01, p.z + dz);
    }

    syncPositions(a, b) {
      if (this.duo.act || this.stageReturnTimer > 0) {
        // 表演期间只记录逻辑位置，表演完自动跳回正确格子
        this.tileA = a; this.tileB = b;
        return;
      }
      this.updateTargetTiles(a, b);
    }

    updateTargetTiles(a, b) {
      if (a !== this.tileA) {
        const from = this.rigA.root.position.clone();
        const toP = this.piecePosForTile(a, b, -1);
        const dist = Math.hypot(toP.x - from.x, toP.z - from.z);
        this.hopA = { from, to: toP, t: 0, dur: clamp(dist * 0.22, 0.16, 0.55), height: clamp(0.32 + dist * 0.06, 0.34, 0.85) };
        this.tileA = a;
      }
      if (b !== this.tileB) {
        const from = this.rigB.root.position.clone();
        const toP = this.piecePosForTile(b, a, 1);
        const dist = Math.hypot(toP.x - from.x, toP.z - from.z);
        this.hopB = { from, to: toP, t: 0, dur: clamp(dist * 0.22, 0.16, 0.55), height: clamp(0.32 + dist * 0.06, 0.34, 0.85) };
        this.tileB = b;
      }
    }

    snapInitial(a, b) {
      this.tileA = a; this.tileB = b;
      this.hopA = this.hopB = null;
      this.rigA.root.position.copy(this.piecePosForTile(a, b, -1));
      this.rigB.root.position.copy(this.piecePosForTile(b, a, 1));
    }

    rollDice(n) {
      const p = this.dice.position;
      this.dieRoll = {
        t: 0, dur: 0.62, start: p.clone(),
        targetPos: new THREE.Vector3(p.x * 0.4, TILE_TOP_Y + 0.35, p.z - 0.8),
        endEuler: DIE_FACE_EULER[n] || DIE_FACE_EULER[1],
        spinX: 4 + Math.random() * 4, spinY: 5 + Math.random() * 4, spinZ: 3 + Math.random() * 3,
        settled: false
      };
    }

    setDice(n) {
      if (!this.dieRoll) {
        const e = DIE_FACE_EULER[n] || DIE_FACE_EULER[1];
        this.dice.rotation.set(e.x, e.y, e.z);
      }
    }

    playGesture(kind, opts = {}) {
      const rigs = (kind === "pat" || kind === "tickle") && opts.giver === "b"
        ? [this.rigB, this.rigA] : [this.rigA, this.rigB];
      this.duoRigs = rigs;
      this.duo.start(kind, rigs);
      this.duo.sceneRef = this.scene;
      this.hopA = this.hopB = null;
      this.stageReturnTimer = (GESTURE_DUR[kind] || 4.8) + 1.1;
      // 把镜头平滑推近到舞台
      this.focusStage(STAGE_Z, (GESTURE_DUR[kind] || 4.8) * 0.9);
    }

    focusStage(z, duration) {
      this.camFocusTimer = duration || 4.5;
      this.focusTargetPos = new THREE.Vector3(0, 2.65, z + 4.4);
      this.focusLookAt = new THREE.Vector3(0, 1.02, z);
    }

    resetCamera() {
      this.targetAzimuth = 0;
      this.targetElev = 0;
      this.targetZoom = 1;
      this.camFocusTimer = 0;
    }

    updateActor(rig, hop, dt, t, phase, otherPos) {
      const R = rig;
      if (this.duo.act) {
        // 动作编排接管位置（在 duo.update 中设置）
        R.root.rotation.y = R.root.rotation.y;
        return;
      }
      if (this.stageReturnTimer > 0 && this.stageReturnTimer < 0.95) {
        // 返回各自棋格阶段：跳回目标格
        const isA = rig === this.rigA;
        const target = this.piecePosForTile(isA ? this.tileA : this.tileB, isA ? this.tileB : this.tileA, isA ? -1 : 1);
        const k = 1 - Math.exp(-dt * 7);
        R.root.position.lerp(target, k);
        R.root.position.y = lerp(R.root.position.y, target.y + Math.abs(Math.sin(t * 12)) * 0.12, k);
        R.root.rotation.y = lerp(R.root.rotation.y, 0, k);
        R.setExpression("happy", 0.9);
        return;
      }
      if (hop) {
        hop.t += dt;
        const u = clamp(hop.t / hop.dur, 0, 1);
        R.root.position.lerpVectors(hop.from, hop.to, u);
        R.root.position.y = lerp(hop.from.y, hop.to.y, u) + Math.sin(Math.PI * u) * hop.height;
        // 面向行进方向
        const dx = hop.to.x - hop.from.x, dz = hop.to.z - hop.from.z;
        if (Math.hypot(dx, dz) > 0.05) {
          const targetYaw = Math.atan2(dx, dz) * 0.55; // 稍微侧向镜头也能看清脸
          R.root.rotation.y = lerp(R.root.rotation.y, targetYaw, 0.3);
        }
        R.body.rotation.x = lerp(R.body.rotation.x, 0.22, 0.3);
        R.body.scale.set(1.04, 0.96, 1.04);
        R.legL.rotation.x = -0.4; R.legR.rotation.x = 0.35;
        if (u >= 1) {
          if (hop === this.hopA) { this.hopA = null; this.fx.sparkles(hop.to.clone().add(new THREE.Vector3(0, 0.1, 0)), 3, 0.5); }
          else { this.hopB = null; this.fx.sparkles(hop.to.clone().add(new THREE.Vector3(0, 0.1, 0)), 3, 0.5); }
        }
      } else {
        const isA = rig === this.rigA;
        const target = this.piecePosForTile(isA ? this.tileA : this.tileB, isA ? this.tileB : this.tileA, isA ? -1 : 1);
        const k = 1 - Math.exp(-dt * 10);
        R.root.position.x = lerp(R.root.position.x, target.x, k);
        R.root.position.z = lerp(R.root.position.z, target.z, k);
        R.root.position.y = lerp(R.root.position.y, target.y, k);
        R.root.rotation.y = lerp(R.root.rotation.y, this.pointer.x * 0.28 + Math.sin(t * 0.8 + phase) * 0.12, 0.05);
        R.body.rotation.x = lerp(R.body.rotation.x, 0, k);
        R.body.scale.x = lerp(R.body.scale.x, 1, k);
        R.body.scale.z = lerp(R.body.scale.z, 1, k);
        R.body.scale.y = lerp(R.body.scale.y, 1 + Math.sin(t * 3 + phase) * 0.018, k);
        R.legL.rotation.x = lerp(R.legL.rotation.x, 0, k);
        R.legR.rotation.x = lerp(R.legR.rotation.x, 0, k);
        R.armL.quaternion.slerp(IDLE_QL, k);
        R.armR.quaternion.slerp(IDLE_QR, k);
        R.head.rotation.x = lerp(R.head.rotation.x, 0, k);
        R.head.rotation.z = lerp(R.head.rotation.z, Math.sin(t * 1.2 + phase) * 0.04, k);

        if (R.expr !== "normal") {
          R._idleExprT = (R._idleExprT || 0) + dt;
          if (R._idleExprT > 1.5) { R.setExpression("normal", 0.5); R._idleExprT = 0; }
        }
        setBlush(R, 0.55, dt);
      }

      // 眨眼
      const nextKey = rig === this.rigA ? "nextBlinkA" : "nextBlinkB";
      const bKey = rig === this.rigA ? "blinkA" : "blinkB";
      this[nextKey] -= dt;
      if (this[nextKey] <= 0) { this[bKey] = 0.15; this[nextKey] = 2.3 + Math.random() * 3; }
      if (this[bKey] >= 0) {
        this[bKey] -= dt;
        R.face.eyeL.scale.y = R.face.eyeR.scale.y = 0.15;
        if (this[bKey] < 0) R.face.eyeL.scale.y = R.face.eyeR.scale.y = 1;
      }
    }

    update(dt, t) {
      this.fx.update(dt, t);

      // 角色表情头部位移在 duo.update 之后重置：先调用动作编排，再处理空闲
      const inDuo = this.duo.act ? true : false;
      if (this.stageReturnTimer > 0) {
        this.stageReturnTimer -= dt;
        if (this.duo.act) {
          // 先复位四肢 lerp（duo.update 内部已做），设置身体呼吸
          this.rigA.body.rotation.y = 0;
          this.duo.update(dt);
        } else if (this.stageReturnTimer < 1.0) {
          // 回格过程中 duo.update 不再接管，交给 updateActor
        }
      }

      this.updateActor(this.rigA, this.hopA, dt, t, 0);
      this.updateActor(this.rigB, this.hopB, dt, t, 1.7);

      if (!this.duo.act && this.stageReturnTimer > 0.95) {
        // 动作刚结束、镜头还在拉回、角色还没开始跳回的瞬间，平滑归位
        this.rigA.armL.quaternion.slerp(IDLE_QL, 1 - Math.exp(-dt * 8));
        this.rigA.armR.quaternion.slerp(IDLE_QR, 1 - Math.exp(-dt * 8));
        this.rigB.armL.quaternion.slerp(IDLE_QL, 1 - Math.exp(-dt * 8));
        this.rigB.armR.quaternion.slerp(IDLE_QR, 1 - Math.exp(-dt * 8));
      }

      // 骰子翻滚动画
      if (this.dieRoll) {
        const d = this.dieRoll;
        d.t += dt;
        const u = clamp(d.t / d.dur, 0, 1);
        if (u < 0.8) {
          const w = u / 0.8;
          this.dice.position.x = lerp(d.start.x, d.targetPos.x, w) + Math.sin(t * 30) * 0.05 * (1 - w);
          this.dice.position.z = lerp(d.start.z, d.targetPos.z, w);
          this.dice.position.y = TILE_TOP_Y + 0.35 + Math.sin(Math.PI * w) * 2.0 + (1 - w) * 1.5;
          this.dice.rotation.x += dt * 22;
          this.dice.rotation.y += dt * 18;
          this.dice.rotation.z += dt * 15;
        } else {
          const s = (u - 0.8) / 0.2;
          this.dice.position.y = TILE_TOP_Y + 0.34 + Math.abs(Math.sin(s * Math.PI)) * 0.28 * (1 - s);
          const e = d.endEuler;
          this.dice.rotation.x = lerp(this.dice.rotation.x % (Math.PI * 2), e.x, 0.45);
          this.dice.rotation.y = lerp(this.dice.rotation.y % (Math.PI * 2), e.y, 0.45);
          this.dice.rotation.z = lerp(this.dice.rotation.z % (Math.PI * 2), e.z, 0.45);
          if (u >= 1) {
            this.dice.position.copy(d.targetPos);
            this.dice.rotation.set(e.x, e.y, e.z);
            this.fx.sparkles(d.targetPos.clone(), 6, 0.7);
            this.dieRoll = null;
          }
        }
      }

      // 小星星和爱心轻轻浮动旋转
      this.luckyStars.forEach(s => {
        if (s.isTrophy) { s.group.rotation.y = Math.sin(t * 0.8) * 0.25; return; }
        s.mesh.rotation.y += dt * s.spin;
        s.mesh.position.y = s.baseY + Math.sin(t * 2.4 + s.phase) * 0.03;
      });
      this.clouds.forEach(c => {
        c.group.position.x = c.baseX + Math.sin(t * 0.18 + c.phase) * 0.8;
      });

      // 镜头控制：特写 or 棋盘全景
      this.azimuth = lerp(this.azimuth, this.targetAzimuth, 1 - Math.exp(-dt * 8));
      this.targetElev = this.targetElev || 0;
      this.zoomMul = lerp(this.zoomMul, this.targetZoom, 1 - Math.exp(-dt * 6));
      if (this.camFocusTimer > 0) {
        this.camFocusTimer -= dt;
        this.camPos.lerp(this.focusTargetPos, 1 - Math.exp(-dt * 3.5));
        this.camLook.lerp(this.focusLookAt, 1 - Math.exp(-dt * 4));
      } else {
        const nf = this.narrowFactor || 1;
        const baseY = (10.6 + this.targetElev * 8) * this.zoomMul * (nf > 1 ? Math.min(1.25, 1 + (nf - 1) * 0.45) : 1);
        const baseR = 10.9 * this.zoomMul * nf;
        const ox = Math.sin(this.azimuth) * baseR;
        const oz = Math.cos(this.azimuth) * baseR;
        const overviewPos = new THREE.Vector3(ox, baseY, oz + 1.85);
        const overviewLook = new THREE.Vector3(0, -0.2, 1.85);
        this.camPos.lerp(overviewPos, 1 - Math.exp(-dt * 4));
        this.camLook.lerp(overviewLook, 1 - Math.exp(-dt * 4));
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      this.renderer.render(this.scene, this.camera);
    }
  }

  /* ============================================================
     初始化与统一对外接口
     ============================================================ */
  const impl = {
    _ready: true,
    petScene: null,
    chessScene: null,
    activeDpr: Math.min(window.devicePixelRatio || 1, 2),

    ensurePet(container) {
      if (!container || this.petScene) return;
      try {
        this.petScene = new PetScene(container);
        container.classList.add("is-3d-ready");
      } catch (e) {
        console.warn("宠物 3D 初始化失败，已回退 2D 模式", e);
        container.classList.add("use-2d-fallback");
      }
    },

    ensureChess(container, data) {
      if (!container || this.chessScene) return;
      try {
        this.chessScene = new ChessScene(container, data);
        container.classList.add("is-3d-ready");
      } catch (e) {
        console.warn("飞行棋 3D 初始化失败，已回退 2D 棋盘", e);
        container.classList.add("use-2d-fallback");
      }
    },

    // 宠物小屋
    setPetNames(a, b) { if (this.petScene) this.petScene.setNames(a, b); },
    setPetSkin(skin) { if (this.petScene) this.petScene.setSkin(skin); },
    setPetMood(level) { if (this.petScene) this.petScene.setMood(level); },
    petAction(kind) { if (this.petScene) this.petScene.triggerPetAction(kind); },
    petCoupleGesture(kind, giver) {
      if (this.petScene) {
        const p = this.petScene;
        p.setNames(window.Store && Store.d.profile ? Store.d.profile.aName : "我", window.Store && Store.d.profile ? Store.d.profile.bName : "TA");
        p.playCoupleGesture(kind, giver || "a");
      }
    },
    hasPet3D() { return !!(this.petScene && !this.petScene.container.classList.contains("use-2d-fallback")); },

    // 飞行棋
    chessFrame(posA, posB, extra) {
      const cs = this.chessScene;
      if (!cs) return;
      if (extra && extra.names) cs.setNames(extra.names[0], extra.names[1]);
      if (!cs._posInited) {
        cs._posInited = true;
        cs.snapInitial(posA, posB);
        if (extra && extra.dice) cs.setDice(extra.dice);
      } else {
        cs.syncPositions(posA, posB);
      }
    },
    chessRollDice(n) {
      if (this.chessScene) this.chessScene.rollDice(n);
      this.setDiceLast = n;
    },
    chessSetDice(n) { if (this.chessScene) this.chessScene.setDice(n); },
    chessGesture(kind, opts) {
      if (this.chessScene) {
        const c = this.chessScene;
        if (opts && opts.names) c.setNames(opts.names[0], opts.names[1]);
        c.playGesture(kind, opts || {});
      }
    },
    chessResetCam() { if (this.chessScene) this.chessScene.resetCamera(); },
    hasChess3D() { return !!(this.chessScene && !this.chessScene.container.classList.contains("use-2d-fallback")); }
  };

  // 把外部排队的方法调用执行一遍
  const pending = window.__stage3dQ || [];
  window.__stage3dImpl = impl;
  window.__stage3dQ = [];
  pending.forEach(([method, args]) => {
    try { if (typeof impl[method] === "function") impl[method](...args); } catch (e) { console.error(e); }
  });
  try { window.dispatchEvent(new CustomEvent("weweb:stage3d-ready")); } catch (e) {}

  // 全局唯一 RAF 驱动：只渲染当前可见的场景，省电省性能
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    if (!document.hidden) {
      const ps = impl.petScene;
      if (ps && ps.container.offsetParent !== null) ps.update(dt, t);
      const cs = impl.chessScene;
      if (cs && cs.container.offsetParent !== null) cs.update(dt, t);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
