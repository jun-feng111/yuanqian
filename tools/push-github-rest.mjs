// 当本机 github.com:443 被 SNI 重置、git push 直连失败时，通过 api.github.com 原样同步本地 git 提交。
// 会逐个上传本地领先远端的 commit（blob -> tree -> commit 全部按原始 SHA 重建校验），
// 最后快进 refs/heads/source，保证远端与本地 commit 哈希、历史完全一致。
// 用法：node tools/push-github-rest.mjs
import { execFileSync } from "node:child_process";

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

function gitBuf(...args) {
  return execFileSync("git", args, { maxBuffer: 64 * 1024 * 1024 });
}
const git = (...args) => gitBuf(...args).toString("utf8").trim();

function parsePerson(line) {
  const m = line.match(/^(.*) <(.*)> (\d+) ([+-]\d{4})$/);
  if (!m) throw new Error("无法解析 author/committer: " + line);
  const [, name, email, ts, tz] = m;
  const offsetMin = (tz[0] === "-" ? -1 : 1) * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
  const d = new Date(Number(ts) * 1000 + offsetMin * 60000);
  const pad = n => String(n).padStart(2, "0");
  const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${tz.slice(0, 3)}:${tz.slice(3, 5)}`;
  return { name, email, date: iso };
}

async function uploadCommitChain(refName) {
  const remoteRef = await api(`/git/refs/heads/${refName}`);
  const remoteSha = remoteRef.object.sha;
  const localHead = git("rev-parse", "HEAD");

  if (remoteSha === localHead) {
    console.log(`${refName} 远端已与本地 HEAD 一致 (${localHead.slice(0, 7)})`);
    return;
  }

  // 确认本地包含远端提交，可快进
  try {
    git("merge-base", "--is-ancestor", remoteSha, localHead);
  } catch {
    throw new Error(`本地 ${refName} 未包含远端提交 ${remoteSha.slice(0, 7)}，不能安全快进`);
  }

  const remoteCommit = await api(`/git/commits/${remoteSha}`);
  const remoteTreeObj = await api(`/git/trees/${remoteCommit.tree.sha}?recursive=1`);
  const knownBlobs = new Set(remoteTreeObj.tree.filter(t => t.type === "blob").map(t => t.sha));

  const commits = git("rev-list", "--reverse", `${remoteSha}..${localHead}`).split("\n").filter(Boolean);
  console.log(`准备上传 ${commits.length} 个提交到 ${refName}...`);

  for (const cSha of commits) {
    const entries = [];
    const rawLs = gitBuf("ls-tree", "-z", "-r", "--full-tree", cSha).toString("utf8").split("\0").filter(Boolean);
    for (const line of rawLs) {
      const tab = line.indexOf("\t");
      const meta = line.slice(0, tab).split(" ");
      const mode = meta[0], sha = meta[2];
      const relPath = line.slice(tab + 1);
      if (!knownBlobs.has(sha)) {
        const content = gitBuf("cat-file", "blob", sha);
        const rb = await api("/git/blobs", "POST", { content: content.toString("base64"), encoding: "base64" });
        knownBlobs.add(rb.sha);
      }
      entries.push({ path: relPath, mode, type: "blob", sha });
    }

    const tree = await api("/git/trees", "POST", { tree: entries });
    const expectedTree = git("rev-parse", `${cSha}^{tree}`);
    if (tree.sha !== expectedTree) throw new Error(`tree SHA 不一致: ${tree.sha} vs ${expectedTree}`);

    const rawC = gitBuf("cat-file", "commit", cSha).toString("utf8");
    const sep = rawC.indexOf("\n\n");
    const header = rawC.slice(0, sep);
    let message = rawC.slice(sep + 2);
    // GitHub 会把 message 规范为以单个换行结尾
    const trimMsg = message.replace(/\n+$/, "");
    const parents = header.split("\n").filter(l => l.startsWith("parent ")).map(l => l.slice(7));
    const author = parsePerson(header.split("\n").find(l => l.startsWith("author ")).slice(7));
    const committer = parsePerson(header.split("\n").find(l => l.startsWith("committer ")).slice(7));

    let commit = await api("/git/commits", "POST", { message: trimMsg, tree: tree.sha, parents, author, committer });
    if (commit.sha !== cSha) {
      // 若尾换行差异导致不一致，尝试带尾换行的 message 重建并清理引用
      const commit2 = await api("/git/commits", "POST", { message: trimMsg + "\n", tree: tree.sha, parents, author, committer });
      if (commit2.sha !== cSha) {
        throw new Error(`commit SHA 不一致：期望 ${cSha}，实际 ${commit.sha} / ${commit2.sha}`);
      }
      commit = commit2;
    }
    console.log(`  已原样上传提交 ${commit.sha.slice(0, 7)}`);
  }

  await api(`/git/refs/heads/${refName}`, "PATCH", { sha: localHead, force: false });
  execFileSync("git", ["update-ref", `refs/remotes/origin/${refName}`, localHead]);
  console.log(`${refName} 分支已成功快进推送到 GitHub -> ${localHead.slice(0, 7)}`);
}

async function updatePagesMain() {
  const mainRef = await api("/git/refs/heads/main");
  const mainBaseCommit = await api(`/git/commits/${mainRef.object.sha}`);
  const pubDir = "public";
  const files = gitBuf("-c", "core.quotePath=false", "ls-files", "public").toString("utf8").split("\n").filter(Boolean);
  // git ls-files 只列被 git 跟踪的文件；public 下若有未跟踪文件则用文件系统遍历兜底
  const fs = await import("node:fs");
  const path = await import("node:path");
  const allRel = [];
  (function walk(d) {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      if (fs.statSync(p).isDirectory()) walk(p);
      else allRel.push(path.relative(".", p).replace(/\\/g, "/"));
    }
  })(pubDir);
  void files;

  const entries = [];
  for (const rel of allRel) {
    const buf = fs.readFileSync(rel);
    const b = await api("/git/blobs", "POST", { content: buf.toString("base64"), encoding: "base64" });
    entries.push({ path: rel.slice("public/".length), mode: "100644", type: "blob", sha: b.sha });
  }
  entries.push({ path: ".nojekyll", mode: "100644", type: "blob", content: "" });

  // main 分支只放前端文件：基于 main 的树，替换 public 对应文件（删除远端多出的非 public 文件）
  const curTree = await api(`/git/trees/${mainBaseCommit.tree.sha}?recursive=1`);
  for (const t of curTree.tree) {
    if (t.type === "blob" && !entries.some(e => e.path === t.path) && t.path !== ".nojekyll") {
      entries.push({ path: t.path, mode: "100644", type: "blob", sha: null });
    }
  }

  const mainTree = await api("/git/trees", "POST", { base_tree: mainBaseCommit.tree.sha, tree: entries });
  const mainCommit = await api("/git/commits", "POST", {
    message: `update: 双人联机飞行棋前端 ${new Date().toISOString()}`,
    tree: mainTree.sha,
    parents: [mainRef.object.sha]
  });
  await api("/git/refs/heads/main", "PATCH", { sha: mainCommit.sha, force: false });
  console.log(`main 分支（GitHub Pages 静态版）已更新 -> ${mainCommit.sha.slice(0, 7)}`);
}

await uploadCommitChain("source");
await updatePagesMain();
