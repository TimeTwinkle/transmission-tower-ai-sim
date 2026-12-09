# inventory-windows.ps1 — Windows/PowerShell 兼容的前端功能差盘点
# 用法：pwsh -File tools/inventory-windows.ps1
# 输出：控制台摘要 + .trae/documents/inventory-windows-20261206.md / .json
param(
  [string]$Root = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference = 'Stop'

function Get-Lines([string]$Path) {
  try { return (Get-Content -LiteralPath $Path -ErrorAction Stop | Measure-Object -Line).Lines } catch { return 0 }
}
function Get-KB([string]$Path) {
  try { return [math]::Round((Get-Item -LiteralPath $Path).Length / 1KB, 1) } catch { return 0 }
}
function Get-InlineScriptCount([string]$Path) {
  try {
    $html = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop
    $m = [regex]::Matches($html, '<script(?![^>]*\bsrc\s*=)[^>]*>')
    return $m.Count
  } catch { return 0 }
}

$webSrcDir = Join-Path $Root 'web-v05/src'
$ssDir = Join-Path $Root 'single-source'
$serverIndex = Join-Path $Root 'server/index.js'

$webFiles = @(Get-ChildItem -LiteralPath $webSrcDir -Recurse -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Extension -in '.ts', '.tsx' } |
  Sort-Object FullName)
$ssFiles = @(Get-ChildItem -LiteralPath $ssDir -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Extension -in '.html', '.js', '.css' -and $_.Name -notlike '*.min.js' } |
  Sort-Object Name)

$web = foreach ($f in $webFiles) {
  $text = Get-Content -LiteralPath $f.FullName -Raw -ErrorAction SilentlyContinue
  [pscustomobject]@{
    File = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
    Lines = Get-Lines $f.FullName
    Exports = ([regex]::Matches($text, 'export\s+(default\s+)?(function|const|type|class|interface)')).Count
    FetchApi = (([regex]::Matches($text, "['\"](\/api\/[^'\"]+)")).Groups | Where-Object { $_.Name -eq '1' } | ForEach-Object { $_.Value } | Sort-Object -Unique) -join ', '
  }
}

$ss = foreach ($f in $ssFiles) {
  $inline = if ($f.Extension -eq '.html') { Get-InlineScriptCount $f.FullName } else { $null }
  [pscustomobject]@{
    File = $f.FullName.Substring($Root.Length + 1).Replace('\', '/')
    KB = Get-KB $f.FullName
    Lines = Get-Lines $f.FullName
    InlineScripts = $inline
  }
}

$routes = @()
if (Test-Path -LiteralPath $serverIndex) {
  $txt = Get-Content -LiteralPath $serverIndex -Raw
  $routes = [regex]::Matches($txt, "p\s*===\s*'(/api/[^']+)'") |
    ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
}

$ssApi = @()
Get-ChildItem -LiteralPath $ssDir -File -Include *.js, *.html -ErrorAction SilentlyContinue | ForEach-Object {
  $txt = Get-Content -LiteralPath $_.FullName -Raw -ErrorAction SilentlyContinue
  foreach ($m in [regex]::Matches($txt, "['\"](\/api\/[^'\"?]+)")) {
    $ssApi += $m.Groups[1].Value
  }
}
$ssApi = $ssApi | Sort-Object -Unique

$stamp = Get-Date -Format 'yyyyMMdd'
$outDir = Join-Path $Root '.trae/documents'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$jsonPath = Join-Path $outDir "inventory-windows-$stamp.json"
$mdPath = Join-Path $outDir "inventory-windows-$stamp.md"

[pscustomobject]@{
  generated_at = (Get-Date).ToString('s')
  web_v05_files = $webFiles.Count
  web_v05_lines = ($web | Measure-Object Lines -Sum).Sum
  single_source_files = $ssFiles.Count
  single_source_lines = ($ss | Measure-Object Lines -Sum).Sum
  server_api_routes = $routes.Count
  single_source_api_calls = $ssApi.Count
  web = $web
  single_source = $ss
  api_routes = $routes
  api_calls = $ssApi
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $jsonPath -Encoding UTF8

$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine("# Windows 兼容盘点（$stamp）")
[void]$sb.AppendLine('')
[void]$sb.AppendLine('> 由 `tools/inventory-windows.ps1` 生成；只用 PowerShell 7 的 Get-ChildItem / Get-Content / Select-String / Measure-Object，不使用 grep/find/wc/sed。')
[void]$sb.AppendLine('')
[void]$sb.AppendLine('## 摘要')
[void]$sb.AppendLine('')
[void]$sb.AppendLine('| 项 | 值 |')
[void]$sb.AppendLine('|---|---|')
[void]$sb.AppendLine("| web-v05/src ts/tsx | $($webFiles.Count) 文件 / $((($web | Measure-Object Lines -Sum).Sum)) 行 |")
[void]$sb.AppendLine("| single-source html/js/css | $($ssFiles.Count) 文件 / $((($ss | Measure-Object Lines -Sum).Sum)) 行 |")
[void]$sb.AppendLine("| server /api 路由 | $($routes.Count) 个 |")
[void]$sb.AppendLine("| single-source 调用 /api | $($ssApi.Count) 个去重端点 |")
[void]$sb.AppendLine('')
[void]$sb.AppendLine('## web-v05/src 文件')
[void]$sb.AppendLine('')
[void]$sb.AppendLine('| 文件 | 行数 | export 数 | 调用 /api |')
[void]$sb.AppendLine('|---|---:|---:|---|')
foreach ($x in $web) { [void]$sb.AppendLine("| $($x.File) | $($x.Lines) | $($x.Exports) | $($x.FetchApi) |") }
[void]$sb.AppendLine('')
[void]$sb.AppendLine('## single-source 文件')
[void]$sb.AppendLine('')
[void]$sb.AppendLine('| 文件 | KB | 行数 | 内联 script 块 |')
[void]$sb.AppendLine('|---|---:|---:|---:|')
foreach ($x in $ss) { [void]$sb.AppendLine("| $($x.File) | $($x.KB) | $($x.Lines) | $($x.InlineScripts) |") }
[void]$sb.AppendLine('')
[void]$sb.AppendLine('## server /api 路由')
[void]$sb.AppendLine('')
foreach ($r in $routes) { [void]$sb.AppendLine("- ``$r``") }
[void]$sb.AppendLine('')
[void]$sb.AppendLine('## single-source 调用的 /api 端点')
[void]$sb.AppendLine('')
foreach ($r in $ssApi) { [void]$sb.AppendLine("- ``$r``") }
Set-Content -LiteralPath $mdPath -Value $sb.ToString() -Encoding UTF8

Write-Output "OK: $mdPath"
Write-Output "OK: $jsonPath"
Write-Output "web-v05: $($webFiles.Count) files, $((($web | Measure-Object Lines -Sum).Sum)) lines"
Write-Output "single-source: $($ssFiles.Count) files, $((($ss | Measure-Object Lines -Sum).Sum)) lines"
Write-Output "server routes: $($routes.Count), ss api calls: $($ssApi.Count)"
