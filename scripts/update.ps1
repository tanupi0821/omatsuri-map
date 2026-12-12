# お祭りマップ 定期更新（タスクスケジューラから呼ばれる）
#
#   powershell -ExecutionPolicy Bypass -File scripts\update.ps1
#
# node scripts/update.mjs --commit を回すだけのラッパー。
# タスクスケジューラは作業フォルダを当てにできないので、ここで固定する。
#
# 月に 1 度は --deep を付けて花火・夏祭りの全国 DB も取り直すとよい
# （毎回やると 47 都道府県 × 2 サイトを取り直すことになり重い）。

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$log = Join-Path $repo 'data\update-log'
New-Item -ItemType Directory -Force -Path $log | Out-Null
$out = Join-Path $log ("run-" + (Get-Date -Format 'yyyy-MM-dd-HHmm') + '.txt')

# 月初の実行だけ全国 DB も取り直す
$deep = ''  # --deep は update.mjs が月初に自動で付ける

"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 開始 $deep ===" | Out-File -FilePath $out -Encoding utf8

$args = @('scripts/update.mjs', '--commit', '--scheduled')
if ($deep) { $args += $deep }

& node $args *>&1 | Tee-Object -FilePath $out -Append

"=== $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 終了 (exit $LASTEXITCODE) ===" |
  Out-File -FilePath $out -Encoding utf8 -Append

# 古いログは 60 日で片付ける
Get-ChildItem $log -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-60) } |
  Remove-Item -Force -ErrorAction SilentlyContinue
