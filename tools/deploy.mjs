/* ============================================================
   一键部署到 Cloudflare Workers + D1（Windows / macOS 通用）
   双击根目录 deploy.bat 或运行 node tools/deploy.mjs 即可
   ============================================================ */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WRANGLER = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const CONFIG_PATH = path.join(ROOT, "wrangler.json");
const DB_NAME = "weweb-db";

function log(msg) { console.log(msg); }

function runWrangler(args, opts = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    ...opts
  });
  return { code: r.status || 0, out: (r.stdout || "") + "\n" + (r.stderr || "") };
}

function runWranglerInherit(args) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd: ROOT,
    stdio: "inherit",
    shell: false
  });
  return r.status || 0;
}

function runWranglerPipedStdin(args, inputText) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WRANGLER, ...args], {
      cwd: ROOT,
      stdio: ["pipe", "inherit", "inherit"],
      shell: false
    });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error("命令执行失败，退出码 " + code)));
    child.stdin.write(inputText + "\n");
    child.stdin.end();
  });
}

async function askPassword(question) {
  // 密码不回显（非交互环境退化为普通 readline）
  return new Promise(resolve => {
    const stdin = process.stdin;
    if (!stdin.isTTY || !stdin.setRawMode) {
      const rl = readline.createInterface({ input: stdin, output: process.stdout });
      rl.question(question, ans => { rl.close(); resolve(ans.trim()); });
      return;
    }
    let buf = "";
    const onData = ch => {
      const s = ch.toString("utf8");
      if (s === "\u0003") { process.exit(1); }
      if (s.includes("\r") || s.includes("\n")) {
        stdin.removeListener("data", onData);
        stdin.setRawMode(false);
        stdin.pause();
        process.stdout.write("\n");
        resolve(buf.trim());
        return;
      }
      if (s === "\b" || s === "\x7f" || s.includes("\x08") || s.includes("\x7f")) {
        buf = buf.slice(0, -1);
        return;
      }
      const clean = s.replace(/[\u0000-\u001F\u007F]/g, "");
      if (clean) buf += clean;
    };
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

function genPassword(len = 14) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += chars[bytes[i] % chars.length];
  return s;
}

function extractUuid(text) {
  const m = String(text).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return m ? m[0] : "";
}

async function main() {
  log("\n====================================================");
  log("  我们的流水账 · Cloudflare 一键部署");
  log("  全程免费、不需要信用卡；中途只需要在浏览器登录一次 Cloudflare");
  log("====================================================\n");

  // 仅重置口令模式
  if (process.argv[2] === "secret") {
    log("正在重置 Cloudflare 同步口令 ROOM_KEY ...");
    if (!fs.existsSync(WRANGLER)) throw new Error("还没安装依赖，请先运行一次 deploy.bat");
    const who = runWrangler(["whoami"]);
    if (who.code !== 0 || /not logged in|not authenticated|unauthenticated/i.test(who.out)) runWranglerInherit(["login"]);
    let pass = await askPassword("请输入新的同步口令（输入时不显示，至少 6 位）：");
    while (pass.length < 6) pass = await askPassword("太短了，至少 6 位，重新输入：");
    await runWranglerPipedStdin(["secret", "put", "ROOM_KEY"], pass);
    log("\n✓ 新口令已生效！两台手机在「设置 → 双人同步」用新口令重新连接即可。");
    const infoPath = path.join(ROOT, "我的连接信息.txt");
    if (fs.existsSync(infoPath)) {
      const old = fs.readFileSync(infoPath, "utf8").split(/\r?\n/).map(line =>
        line.startsWith("同步口令：") ? ("同步口令：" + pass) : line
      ).join("\r\n");
      fs.writeFileSync(infoPath, old, "utf8");
    }
    return;
  }

  // 1. 安装依赖
  if (!fs.existsSync(WRANGLER)) {
    log("① 正在安装 Wrangler...");
    const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--no-audit", "--no-fund"], { cwd: ROOT, stdio: "inherit", shell: false });
    if (r.status !== 0) throw new Error("npm install 失败，请检查网络");
  } else {
    log("① Wrangler 已安装 ✓");
  }

  // 2. 登录 Cloudflare
  log("\n② 检查 Cloudflare 登录状态...");
  let who = runWrangler(["whoami"]);
  const loggedIn = who.code === 0 && !/not logged in|not authenticated|unauthenticated|Please run `wrangler login`/i.test(who.out) && (who.out.trim().length > 0);
  if (!loggedIn) {
    log("   需要在浏览器里登录你的 Cloudflare 账号（没账号可以免费注册）。");
    log("   接下来会自动打开浏览器，点页面上的 Allow / 允许 即可。");
    const code = runWranglerInherit(["login"]);
    if (code !== 0) {
      throw new Error("Wrangler 自动登录失败。你也可以在 Cloudflare 后台创建 API Token，设置环境变量 CLOUDFLARE_API_TOKEN 后重跑。");
    }
  } else {
    log("   已登录 Cloudflare ✓");
  }

  // 3. 查找或创建 D1 数据库
  log("\n③ 查找 / 创建 D1 数据库 " + DB_NAME + " ...");
  let listRes = runWrangler(["d1", "list", "--json"]);
  let databases = [];
  try {
    const raw = listRes.out;
    const s = raw.indexOf("[");
    const e = raw.lastIndexOf("]");
    if (s !== -1 && e > s) databases = JSON.parse(raw.slice(s, e + 1));
  } catch (e) {
    databases = [];
  }
  let dbObj = (databases || []).find(d => d.name === DB_NAME);
  let dbUuid = dbObj ? (dbObj.uuid || dbObj.database_id) : "";

  if (!dbUuid) {
    const created = runWrangler(["d1", "create", DB_NAME]);
    dbUuid = extractUuid(created.out);
    if (!dbUuid) {
      // 可能已存在或 JSON 解析没匹配上，再列一次
      listRes = runWrangler(["d1", "list", "--json"]);
      const raw = listRes.out;
      const s = raw.indexOf("[");
      const e = raw.lastIndexOf("]");
      if (s !== -1 && e > s) {
        try {
          const arr = JSON.parse(raw.slice(s, e + 1));
          const found = arr.find(d => d.name === DB_NAME);
          if (found) dbUuid = found.uuid || found.database_id;
        } catch (err) {}
      }
    }
  }

  if (!dbUuid || dbUuid === "00000000-0000-0000-0000-000000000000") {
    throw new Error("没能拿到 D1 数据库 UUID，请到 Cloudflare 控制台 Storage & Databases 手动创建一个名为 weweb-db 的库。");
  }
  log("   数据库就绪：" + dbUuid);

  // 把真实 UUID 写回 wrangler.json
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  cfg.d1_databases[0].database_id = dbUuid;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");

  // 4. 建表（幂等，重复跑不会清空数据）
  log("\n④ 初始化数据表（不会清空已有数据）...");
  if (runWranglerInherit(["d1", "execute", DB_NAME, "--remote", "--yes", "--file=schema.sql"]) !== 0) {
    throw new Error("D1 建表失败，请检查网络后重试");
  }

  // 5. 设置同步口令 ROOM_KEY
  log("\n⑤ 检查双人同步口令 ROOM_KEY ...");
  const secList = runWrangler(["secret", "list"]);
  const hasSecret = secList.code === 0 && /"name"\s*:\s*"ROOM_KEY"|ROOM_KEY/.test(secList.out);
  let secretPlaintext = "";

  if (hasSecret) {
    log("   云端已经配置过同步口令，保持原样不变。（忘记口令的话可在本目录终端运行 node tools/deploy.mjs secret 重置）");
  } else {
    log("   请设定你们俩共同的同步口令（以后对方手机连接时也要输这个，别用 QQ/微信密码）。");
    let pass = process.env.ROOM_KEY || await askPassword("   输入口令（直接回车自动生成一个随机口令）：");
    if (!pass) {
      pass = genPassword(14);
      log("   已为你生成口令：" + pass);
    } else {
      while (pass.length < 6) {
        pass = await askPassword("   太短啦，至少 6 位（建议英文+数字 8 位以上），重新输入：");
      }
    }
    log("   正在写入 Cloudflare 加密密钥...");
    await runWranglerPipedStdin(["secret", "put", "ROOM_KEY"], pass);
    secretPlaintext = pass;
  }

  // 6. 部署
  log("\n⑥ 正在部署网站和接口到 Cloudflare Workers ...");
  const dep = runWrangler(["deploy"]);
  process.stdout.write(dep.out);
  if (dep.code !== 0) throw new Error("部署失败，看上面的报错信息");

  const urlMatch = dep.out.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i);
  const siteUrl = urlMatch ? urlMatch[0] : "";

  log("\n====================================================");
  log("  🎉 部署成功！");
  if (siteUrl) log("  网站地址：" + siteUrl);
  if (secretPlaintext) log("  同步口令：" + secretPlaintext + "  （请马上记到备忘录里）");
  log("  使用方法：");
  log("  1. 先在你自己手机浏览器打开上面的网址");
  log("  2. 点「设置」→「双人同步」输入同步口令 → 连接");
  log("  3. 对方手机打开同一个网址，点首次弹窗的「这台是新手机，去连接同步」输入口令即可");
  log("  4. 可以在手机浏览器菜单里选「添加到主屏幕」，像 App 一样打开");
  log("====================================================\n");

  // 本地保存一份连接信息（.gitignore 已排除，不会传上 GitHub）
  const infoText = [
    "我们的流水账 - 部署信息（本机保存，请勿外发）",
    "网站地址：" + (siteUrl || "见上方 wrangler deploy 输出"),
    secretPlaintext ? ("同步口令：" + secretPlaintext) : "同步口令：沿用你之前在 Cloudflare 设置的口令（忘记可用 deploy.bat secret 重置）",
    "部署时间：" + new Date().toLocaleString("zh-CN"),
    ""
  ].join("\r\n");
  fs.writeFileSync(path.join(ROOT, "我的连接信息.txt"), infoText, "utf8");
}

main().catch(err => {
  console.error("\n出错了：" + (err && err.message ? err.message : err));
  process.exit(1);
});
