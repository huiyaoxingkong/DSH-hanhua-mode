# 「汉化模式」交付前终检（桌面版 0.2.x 适配版）
#
#   powershell -File tests\final-check.ps1
#   powershell -File tests\final-check.ps1 -Quick      # 跳过最慢的端到端
#
# 覆盖：
#   1. 模板漂移    仓库 tools/standard.patch.yml 是否等于当前桌面版随包 standard
#   2. 生成物一致  engine/host.js、preset/plugins/hanhua/index.js 与 engine/src/ 一致
#   3. 声明可挂载  已安装 profile 组合里的 preset-hanhua 逐行解析 + 每行 Config 校验
#   4. 全量自检    tests/run-all.mjs（单测 + mediakit/winocr/imglib + harness + v2-e2e）
#   5. 安装一致性  仓库插件 ↔ 已安装插件逐文件哈希
#
# 退出码：0 = 全绿；1 = 有阶段失败。

param(
  [string]$Node = 'C:\Users\lihao\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe',
  [string]$DshHome = 'C:\Users\lihao\.dsh',
  [string]$Profile = 'desktop',
  [string]$Kernel = 'D:\Users\lihao\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\node_modules',
  [switch]$Quick
)

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$script:failed = @()

if (-not (Test-Path $Node)) {
  # 退回 PATH 上的 node
  $Node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $Node) { Write-Host "找不到 node（-Node 指定）" -ForegroundColor Red; exit 1 }
}

function Stage([string]$name, [scriptblock]$body) {
  Write-Host "`n=== $name ===" -ForegroundColor Cyan
  & $body
  if ($LASTEXITCODE -ne 0) { $script:failed += $name; Write-Host "  -> FAIL ($name)" -ForegroundColor Red }
  else { Write-Host "  -> OK" -ForegroundColor Green }
  $global:LASTEXITCODE = 0
}

$profilePatch = Join-Path $DshHome "profiles\$Profile\cordis.patch.yml"
$env:HANHUA_MODULES = $Kernel
$env:DSH_HOME = $DshHome
$env:DSH_PROFILE = $Profile

Stage '1 随包 standard 模板漂移' { & $Node 'tools\sync-standard-template.mjs' --check 2>&1 | Select-Object -Last 6 }
Stage '2 生成物与 engine/src 一致' { & $Node 'tests\build-check.mjs' 2>&1 | Select-Object -Last 6 }
Stage '3 已安装预设声明可挂载' {
  if (-not (Test-Path $profilePatch)) { Write-Host "  profile patch 不存在：$profilePatch"; $global:LASTEXITCODE = 1; return }
  & $Node 'tools\validate-declaration.mjs' $profilePatch --kernel $Kernel 2>&1 | Select-Object -Last 8
}
Stage '4 全量自检（run-all）' {
  $args = @('tests\run-all.mjs')
  if ($Quick) { $args += '--quick' }
  & $Node @args 2>&1 | Select-Object -Last 22
}
Stage '5 仓库 ↔ 已安装插件一致' {
  $installed = Join-Path $DshHome "hanhua\plugins\hanhua"
  $pairs = @(
    @{ a = 'preset\plugins\hanhua\index.js'; b = Join-Path $installed 'index.js' },
    @{ a = 'engine\host.js'; b = Join-Path $installed 'engine\host.js' },
    @{ a = 'engine\client.js'; b = Join-Path $installed 'engine\client.js' },
    @{ a = 'preset\plugins\hanhua\node_modules\iconv-lite\package.json'; b = Join-Path $installed 'node_modules\iconv-lite\package.json' }
  )
  $bad = 0
  foreach ($p in $pairs) {
    if (-not (Test-Path $p.b)) { "  MISSING  $($p.b)"; $bad++; continue }
    $ha = (Get-FileHash $p.a -Algorithm SHA256).Hash
    $hb = (Get-FileHash $p.b -Algorithm SHA256).Hash
    $ok = $ha -eq $hb
    if (-not $ok) { $bad++ }
    "{0,-26} {1}" -f (Split-Path -Leaf $p.a), $(if ($ok) { 'SAME' } else { 'DIFF' })
  }
  if ($bad -gt 0) { $global:LASTEXITCODE = 1 }
}

Write-Host "`n================ 终检汇总 ================" -ForegroundColor Cyan
if ($script:failed.Count -eq 0) {
  Write-Host '全部阶段通过 ✅' -ForegroundColor Green
  exit 0
}
Write-Host "失败阶段：`n - $($script:failed -join "`n - ")" -ForegroundColor Red
exit 1
