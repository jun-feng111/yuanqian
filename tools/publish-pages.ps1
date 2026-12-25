$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $env:TEMP "yuanqian-pages-publish"
$repoUrl = "https://github.com/jun-feng111/yuanqian.git"
$siteUrl = "https://jun-feng111.github.io/yuanqian/"

Write-Host "正在打包 public 目录..." -ForegroundColor Cyan
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item -Path (Join-Path $root "public\*") -Destination $stage -Recurse -Force
New-Item -ItemType File -Path (Join-Path $stage ".nojekyll") -Force | Out-Null

$env:GIT_TERMINAL_PROMPT = "0"
Push-Location $stage
try {
  git init -b main | Out-Null
  git config user.name "jun-feng111"
  git config user.email "2553321142@qq.com"
  git add -A
  git commit -m "update: 更新前端页面 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-Null
  git remote add origin $repoUrl
  git push -u origin main --force
  if ($LASTEXITCODE -ne 0) {
    throw "git push 失败（exit code $LASTEXITCODE）。如果是 github.com 连接超时/被重置，可改用：node tools\push-github-rest.mjs"
  }
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "发布成功！GitHub Pages 通常 30~60 秒后完成更新：" -ForegroundColor Green
Write-Host $siteUrl -ForegroundColor Yellow
Write-Host "提示：若部署在 GitHub Pages 上要开启双人同步，需在「设置 → 双人同步」里填同步服务器地址，或先在 config.js 里统一配好。" -ForegroundColor Gray
