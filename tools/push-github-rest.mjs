// 通过 api.github.com 的 Git Data API 推送代码（用于本机 github.com:443 被重置时兜底）
// 用法：node tools/push-github-rest.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ownerRepo = "jun-feng111/yuanqian";
const API = `https://api.github.com/repos/${ownerRepo}`;

const token = execFileSync("git", ["credential", "fill"], {
  input: "protocol=https\nhost=github.com\n\n",
  encoding: "utf8",
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
}).split(/\r?\n/).find(l => l.startsWith("password="))?.slice("password=".length);

if (!token) throw new Error("未从 git 凭据管理器取到 GitHub token");

async function api(p, method = "GET", body) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "yuanqian-rest-push"
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const txt = await res.text();
  let j = null;
  try { j = JSON.parse(txt); } catch {}
  if (!res.ok) throw new Error(`GitHub API ${method} ${p} -> ${res.status}: ${txt.slice(0, 300)}`);
  return j;
}

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

async function blobB64(buf) {
  return (await api("/git/blobs", "POST", { content: buf.toString("base64"), encoding: "base64" })).sha;
}

function fmtPerson(p) {
  const iso = p.date;
  const m = iso.match(/([+-]\d{2}):(\d{2})$/);
  const tz = m ? `${m[1]}${m[2]}` : "+0000";
  return `${p.name} <${p.email}> ${Math.floor(new Date(iso).getTime() / 1000)} ${tz}`;
}

// ---------- 1. 推送 source 分支（对齐本地 HEAD 的 tree，不产生分叉） ----------
const remoteRef = await api("/git/refs/heads/source");
const remoteSha = remoteRef.object.sha;
const localHead = git("rev-parse", "HEAD");

if (remoteSha === localHead) {
  console.log("source 远端已与本地 HEAD 一致");
} else {
  const remoteCommit = await api(`/git/commits/${remoteSha}`);
  const remoteTree = await api(`/git/trees/${remoteCommit.tree.sha}?recursive=1`);
  const remoteMap = new Map(remoteTree.tree.filter(t => t.type === "blob").map(t => [t.path, t.sha]));

  const rawLs = execFileSync("git", ["ls-tree", "-z", "-r", "--full-tree", "HEAD"], { cwd: root });
  const localTreeLines = rawLs.toString("utf8").split("\0").filter(Boolean);
  const localPaths = new Set();
  const entries = [];
  for (const line of localTreeLines) {
    const tab = line.indexOf("\t");
    const meta = line.slice(0, tab).split(" ");
    const mode = meta[0];
    const sha = meta[2];
    const relPath = line.slice(tab + 1);
    localPaths.add(relPath);
    if (remoteMap.get(relPath) !== sha) {
      const contentBuf = execFileSync("git", ["cat-file", "blob", sha], { cwd: root });
      const remoteBlobSha = await blobB64(contentBuf);
      entries.push({ path: relPath, mode, type: "blob", sha: remoteBlobSha });
    }
  }
  // 远端有、本地没有的文件标记删除
  for (const p of remoteMap.keys()) {
    if (!localPaths.has(p)) entries.push({ path: p, mode: "100644", type: "blob", sha: null });
  }

  const tree = await api("/git/trees", "POST", { base_tree: remoteCommit.tree.sha, tree: entries });
  const expectedTree = git("rev-parse", "HEAD^{tree}");
  if (tree.sha !== expectedTree) throw new Error(`tree 不一致：远端 ${tree.sha} vs 本地 ${expectedTree}`);

  const localRaw = execFileSync("git", ["cat-file", "commit", "HEAD"], { cwd: root, encoding: "utf8" });
  const message = localRaw.slice(localRaw.indexOf("\n\n") + 2).replace(/\n$/, "");
  const commit = await api("/git/commits", "POST", {
    message,
    tree: tree.sha,
    parents: [remoteSha],
    author: (() => { const l = localRaw.split("\n").find(x => x.startsWith("author ")).slice(7).match(/^(.*) <(.*)> (\d+) ([+-]\d{4})$/); const d = new Date(Number(l[3]) * 1000 - (l[4][0] === "-" ? -1 : 1) * (Number(l[4].slice(1, 3)) * 60 + Number(l[4].slice(3, 5))) * 60000); return { name: l[1], email: l[2], date: d.toISOString().replace("Z", l[4].slice(0, 3) + ":" + l[4].slice(3, 5)) }; })()
  });

  // 本地按 GitHub 返回的精确元数据重建同一 commit 对象
  const cm = commit.committer;
  const rebuilt = `tree ${commit.tree.sha}\nparent ${commit.parents[0].sha}\nauthor ${fmtPerson(commit.author)}\ncommitter ${fmtPerson(cm)}\n\n${message}\n`;
  const localSha = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
    cwd: root, input: Buffer.from(rebuilt, "utf8"), encoding: "utf8"
  }).trim();
  if (localSha !== commit.sha) throw new Error(`本地重建 commit SHA 不一致: ${localSha} vs ${commit.sha}`);

  await api("/git/refs/heads/source", "PATCH", { sha: commit.sha, force: false });
  execFileSync("git", ["update-ref", "refs/heads/source", commit.sha], { cwd: root });
  execFileSync("git", ["update-ref", "refs/remotes/origin/source", commit.sha], { cwd: root });
  execFileSync("git", ["reset", "--mixed"], { cwd: root, stdio: "pipe" });
  console.log(`source 分支已通过 REST API 推送成功 -> ${commit.sha.slice(0, 7)}`);
}

// ---------- 2. 更新 main 分支（GitHub Pages 静态站：public/* + .nojekyll） ----------
const mainRef = await api("/git/refs/heads/main");
const mainBaseCommit = await api(`/git/commits/${mainRef.object.sha}`);
const pubDir = path.join(root, "public");
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
})(pubDir);

const entries = [];
for (const f of files) {
  entries.push({
    path: path.relative(pubDir, f).replace(/\\/g, "/"),
    mode: "100644",
    type: "blob",
    sha: await blobB64(fs.readFileSync(f))
  });
}
entries.push({ path: ".nojekyll", mode: "100644", type: "blob", content: "" });

const mainTree = await api("/git/trees", "POST", { base_tree: mainBaseCommit.tree.sha, tree: entries });
const mainCommit = await api("/git/commits", "POST", {
  message: `update: 双人联机飞行棋前端 ${new Date().toISOString()}`,
  tree: mainTree.sha,
  parents: [mainRef.object.sha]
});
await api("/git/refs/heads/main", "PATCH", { sha: mainCommit.sha, force: false });
console.log(`main 分支（GitHub Pages 静态版）已通过 REST API 更新 -> ${mainCommit.sha.slice(0, 7)}`);
