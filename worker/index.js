import Merge from "./merge.js";

const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_BODY = 2_000_000;
const MAX_STATE_CHARS = 1_500_000;
const MAX_PHOTO_CHARS = 1_200_000; // 图片压缩后约 340KB，20 秒 WAV 语音约 850KB，均低于此上限
const CHUNK_SIZE = 30_000;
const TOKEN_TTL = 180 * 24 * 3600; // 令牌有效期 180 天

// 简单的内存限流（同一 Worker 实例内生效），用来挡住暴力猜口令
const loginTries = new Map();

function bytesToB64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64UrlToBytes(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

async function hmacSign(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

async function issueToken(secret) {
  const payload = { exp: Math.floor(Date.now() / 1000) + TOKEN_TTL };
  const body = bytesToB64Url(enc.encode(JSON.stringify(payload)));
  const sig = await hmacSign(secret, "weweb-token:" + body);
  return body + "." + bytesToB64Url(sig);
}

async function verifyToken(token, secret) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) return false;
    const expected = await hmacSign(secret, "weweb-token:" + parts[0]);
    if (!equalBytes(expected, b64UrlToBytes(parts[1]))) return false;
    const payload = JSON.parse(dec.decode(b64UrlToBytes(parts[0])));
    return typeof payload.exp === "number" && payload.exp > Math.floor(Date.now() / 1000);
  } catch (e) {
    return false;
  }
}

function isAllowedOrigin(o, curOrigin) {
  return o.origin === curOrigin ||
    o.hostname === "localhost" ||
    o.hostname === "127.0.0.1" ||
    o.hostname === "jun-feng111.github.io";
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  let allow = "";
  try {
    const o = new URL(origin);
    const cur = new URL(request.url);
    if (isAllowedOrigin(o, cur.origin)) {
      allow = origin;
    }
  } catch (e) {}

  const h = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  };
  if (allow) {
    h["Access-Control-Allow-Origin"] = allow;
    h["Vary"] = "Origin";
  }
  return h;
}

function json(request, body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: corsHeaders(request)
  });
}

async function readJson(request) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > MAX_BODY) {
    const err = new Error("请求体太大");
    err.status = 413;
    throw err;
  }
  const text = await request.text();
  if (text.length > MAX_BODY) {
    const err = new Error("请求体太大");
    err.status = 413;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    const err = new Error("请求格式不是 JSON");
    err.status = 400;
    throw err;
  }
}

function checkRate(ip) {
  const now = Date.now();
  const list = (loginTries.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
  loginTries.set(ip, list);
  return list.length < 20;
}

function recordFail(ip) {
  const list = loginTries.get(ip) || [];
  list.push(Date.now());
  loginTries.set(ip, list);
}

async function handleLogin(request, env) {
  const secret = env.ROOM_KEY || "";
  if (!secret) return json(request, { error: "服务端还没配置同步口令 ROOM_KEY" }, 503);

  const ip = request.headers.get("CF-Connecting-IP") || "local";
  if (!checkRate(ip)) return json(request, { error: "试太多次了，10 分钟后再试" }, 429);

  const body = await readJson(request);
  const pass = String((body && body.password) || "");
  const [a, b] = await Promise.all([sha256(pass), sha256(secret)]);
  if (!pass || !equalBytes(a, b)) {
    recordFail(ip);
    await new Promise(r => setTimeout(r, 300));
    return json(request, { error: "同步口令不对" }, 401);
  }

  const token = await issueToken(secret);
  return json(request, { ok: true, token: token, expiresIn: TOKEN_TTL });
}

async function requireAuth(request, env) {
  const secret = env.ROOM_KEY || "";
  if (!secret) return { error: "服务端还没配置同步口令 ROOM_KEY", status: 503 };
  const h = request.headers.get("Authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
  if (!(await verifyToken(token, secret))) return { error: "登录已失效，请重新输入同步口令", status: 401 };
  return { ok: true };
}

async function handleGetState(request, env) {
  const row = await env.DB.prepare(
    "SELECT version, data, updated_at FROM couple_state WHERE id = 'main'"
  ).first();

  if (!row) return json(request, { version: 0, updatedAt: 0, data: null });
  return json(request, {
    version: row.version,
    updatedAt: row.updated_at,
    data: JSON.parse(row.data)
  });
}

async function handlePutState(request, env) {
  const body = await readJson(request);
  if (!body || !body.data || typeof body.data !== "object") {
    return json(request, { error: "缺少 data 字段" }, 400);
  }

  const incoming = Merge.toShared(body.data);

  // CAS（比较版本再写入）+ 服务端合并：两台手机同时写也不会互相覆盖
  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await env.DB.prepare(
      "SELECT version, data, updated_at FROM couple_state WHERE id = 'main'"
    ).first();

    const merged = row && row.data
      ? Merge.mergeShared(JSON.parse(row.data), incoming)
      : incoming;

    const dataText = JSON.stringify(merged);
    if (dataText.length > MAX_STATE_CHARS) {
      return json(request, { error: "共享数据太大了，请精简后再试" }, 413);
    }
    const now = Date.now();

    if (!row) {
      const res = await env.DB.prepare(
        "INSERT INTO couple_state (id, version, data, updated_at) VALUES ('main', 1, ?, ?) ON CONFLICT(id) DO NOTHING"
      ).bind(dataText, now).run();
      if (res && res.meta && res.meta.changes === 1) {
        return json(request, { ok: true, version: 1, updatedAt: now, data: merged });
      }
    } else {
      const nextVersion = Number(row.version) + 1;
      const res = await env.DB.prepare(
        "UPDATE couple_state SET data = ?, version = ?, updated_at = ? WHERE id = 'main' AND version = ?"
      ).bind(dataText, nextVersion, now, row.version).run();
      if (res && res.meta && res.meta.changes === 1) {
        return json(request, { ok: true, version: nextVersion, updatedAt: now, data: merged });
      }
    }
  }

  return json(request, { error: "两边同时修改冲突，马上自动重试" }, 409);
}

async function handlePutPhoto(request, env) {
  const body = await readJson(request);
  const id = String((body && body.id) || "");
  const data = String((body && body.data) || "");

  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return json(request, { error: "照片 id 不合法" }, 400);
  const mediaRe = /^data:(?:image\/(?:jpeg|png|webp)|audio\/(?:webm|mp4|mpeg|ogg|wav|x-m4a))(?:;codecs=[A-Za-z0-9._-]+)?;base64,[A-Za-z0-9+/=]+$/;
  if (!data || data.length > MAX_PHOTO_CHARS || !mediaRe.test(data)) {
    return json(request, { error: "照片/语音格式或大小不符合要求" }, 400);
  }

  // 分块存 D1，绕开单条 SQL 100KB 上限，且放在同一 batch 事务里
  const stmts = [env.DB.prepare("DELETE FROM photo_chunks WHERE photo_id = ?").bind(id)];
  for (let i = 0; i < data.length; i += CHUNK_SIZE) {
    stmts.push(
      env.DB.prepare("INSERT INTO photo_chunks (photo_id, idx, data) VALUES (?, ?, ?)")
        .bind(id, i / CHUNK_SIZE, data.slice(i, i + CHUNK_SIZE))
    );
  }
  await env.DB.batch(stmts);
  return json(request, { ok: true, id: id });
}

async function handleGetPhoto(request, env, id) {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return json(request, { error: "照片 id 不合法" }, 400);
  const res = await env.DB.prepare(
    "SELECT data FROM photo_chunks WHERE photo_id = ? ORDER BY idx ASC"
  ).bind(id).all();
  const rows = (res && res.results) || [];
  if (!rows.length) return json(request, { error: "照片不存在或还没传上去" }, 404);
  return json(request, { data: rows.map(r => r.data).join("") });
}

async function handleApi(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && request.method !== "OPTIONS") {
    try {
      const o = new URL(origin);
      const cur = new URL(url);
      if (!isAllowedOrigin(o, cur.origin)) {
        return json(request, { error: "不允许的跨域来源" }, 403);
      }
    } catch (e) {}
  }

  if (request.method === "OPTIONS") {
    const h = corsHeaders(request);
    h["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    h["Access-Control-Max-Age"] = "86400";
    return new Response(null, { status: 204, headers: h });
  }

  const path = url.pathname;

  if (path === "/api/health" && request.method === "GET") {
    return json(request, { ok: true, syncConfigured: !!(env.ROOM_KEY || "") });
  }
  if (path === "/api/login" && request.method === "POST") {
    return handleLogin(request, env);
  }

  const auth = await requireAuth(request, env);
  if (!auth.ok) return json(request, { error: auth.error }, auth.status);

  if (path === "/api/state" && request.method === "GET") return handleGetState(request, env);
  if (path === "/api/state" && request.method === "PUT") return handlePutState(request, env);
  if (path === "/api/photo" && request.method === "POST") return handlePutPhoto(request, env);
  const m = path.match(/^\/api\/photo\/([A-Za-z0-9_-]+)$/);
  if (m && request.method === "GET") return handleGetPhoto(request, env, m[1]);

  return json(request, { error: "接口不存在" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (e) {
        const status = e && e.status ? e.status : 500;
        return json(request, { error: e && e.message ? e.message : "服务器内部错误" }, status);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not Found", { status: 404 });
  }
};
