$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root "pages-app"
$dist = Join-Path $app "dist"

# 国内网络 IPv6 到 Cloudflare 常超时，强制 Node 优先解析 IPv4
if ($env:NODE_OPTIONS -notmatch "ipv4first") {
  $env:NODE_OPTIONS = ("--dns-result-order=ipv4first " + $env:NODE_OPTIONS).Trim()
}
$env:WRANGLER_SEND_METRICS = "false"

Write-Host "正在同步最新前端文件到 pages-app/dist..." -ForegroundColor Cyan
if (-not (Test-Path -LiteralPath $dist)) { New-Item -ItemType Directory -Path $dist -Force | Out-Null }
Copy-Item -Path (Join-Path $root "public\*") -Destination $dist -Recurse -Force
Set-Content -LiteralPath (Join-Path $dist "_worker.js") -Value 'export { default } from "../../worker/index.js";' -Encoding UTF8

Push-Location $app
try {
  node (Join-Path $root "node_modules\wrangler\bin\wrangler.js") pages deploy dist --project-name yuanqian --branch main --commit-dirty=true
  if ($LASTEXITCODE -ne 0) { throw "Cloudflare Pages 部署失败（wrangler 退出码 $LASTEXITCODE），线上未更新" }
} finally {
  Pop-Location
}
Write-Host ""
Write-Host "部署完成！访问地址（国内可直接打开，带双人同步）：" -ForegroundColor Green
Write-Host "https://yuanqian.pages.dev" -ForegroundColor Yellow