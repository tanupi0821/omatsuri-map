# お祭りマップ 定期更新（タスクスケジューラから呼ばれる）
#
#   powershell -ExecutionPolicy Bypass -File scripts\update.ps1
#
# node scripts/update.mjs --commit --scheduled を回すだけのラッパー。
# タスクスケジューラは作業フォルダを当てにできないので、ここで固定する。
# --deep（花火・夏祭りの全国 DB の取り直し）は update.mjs が月初に自動で付ける。
#
# **このファイルは BOM 付き UTF-8 で保存する。**
# Windows PowerShell 5.1 は BOM の無いファイルを Shift-JIS として読む。
# 日本語のコメントが改行を飲み込んで次の行までコメントになり、
# 古いログ削除の Get-ChildItem が消えて Remove-Item だけが残った。
# そのせいで Path の入力待ちで止まり、タスクが終わらなくなっていた（2026-12-15）。

$ErrorActionPreference = 'Continue'

# node の出力（UTF-8）をそのまま表示・記録する。既定の Shift-JIS だと文字化けする
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$log = Join-Path $repo 'data\update-log'
New-Item -ItemType Directory -Force -Path $log | Out-Null
$out = Join-Path $log ("run-" + (Get-Date -Format 'yyyy-MM-dd-HHmm') + '.txt')

"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 開始 ===" | Out-File -FilePath $out -Encoding utf8

# $args は PowerShell の自動変数なので別名にする
$nodeArgs = @('scripts/update.mjs', '--commit', '--scheduled')
& node @nodeArgs 2>&1 | ForEach-Object { "$_" } | Tee-Object -Variable lines
$code = $LASTEXITCODE
$lines | Out-File -FilePath $out -Encoding utf8 -Append

"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 終了 (exit $code) ===" |
  Out-File -FilePath $out -Encoding utf8 -Append

# 古いログは 60 日で片付ける。
# 1 件ずつ明示して消す（パイプで渡すと、対象が無いときや行が崩れたときに Path を聞いてくる）
$limit = (Get-Date).AddDays(-60)
foreach ($f in @(Get-ChildItem -LiteralPath $log -File)) {
  if ($f.LastWriteTime -lt $limit) {
    Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue
  }
}

exit $code
