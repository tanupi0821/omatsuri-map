# 情報を更新する手順

毎週〜隔週。**順番が大事**で、巡回を飛ばすと何も増えない。

## 1. 巡回（`--refresh` を必ず付ける）

```bash
node scripts/crawl/goguynet.mjs --refresh        # 号外NET 284 地域（約 15 分）
node scripts/crawl/tsushin.mjs --refresh         # つーしん系 12 媒体
node scripts/crawl/rarea.mjs --refresh           # レアリア
node scripts/crawl/gotouti-rss.mjs --refresh     # RSS だけの地域媒体 108 件
node scripts/crawl/hanabi-nationwide.mjs --refresh   # 花火 47 都道府県
node scripts/crawl/summer-nationwide.mjs --refresh   # 夏祭り 47 都道府県
```

**`--refresh` を付けないと 1 件も増えない。** どのクローラも既定は
「まだ取っていない地域・検索語・県だけを引く」作りで、一度ひととおり
取ったあとは二度と見に行かない。検索語を足したときには正しいが、
**新しく出た記事を拾う用途ではこれが致命的**で、2026 年 9 月以降の記事が
1 本も入っていない状態になっていた（2026-10-12 に気づいて `--refresh` を足した）。

`--refresh` は検索語ごとに 20 回叩く代わりに、**前回取れた記事の最終日以降**を
引く。goguynet は 1 地域 1〜2 回で済む（5,680 回 → 約 300 回）。

閉鎖した媒体があっても止まらない（`higashinada-journal.com` の名前解決に
失敗して 12 媒体の巡回がまるごと落ちていた。例外を握って飛ばすようにした）。

## 2. 取り込み

```bash
npm run collect     # areas → import-all → enrich-all → dedupe（確認のみ）→ validate
```

## 3. 目で見る

```bash
node scripts/dedupe.mjs              # 統合候補。中身を見てから --apply
node scripts/audit-cancellations.mjs # 中止・延期の記事と、これから開催の祭りの突き合わせ
node scripts/audit-thin.mjs          # 中身が空のページ
node scripts/audit-slug-collisions.mjs
node scripts/audit-dates.mjs
```

**中止の記事は取り込みに乗らない。** 取り込みは開催告知として読むか日付が
取れずに捨てるかのどちらかで、既にあるレコードを中止にする経路が無い。
`audit-cancellations.mjs` が候補を出すので、記事を開いて会場と主催の一致を
確かめてから、その開催回の `status` を `cancelled` / `postponed` にする。
**自動では直さない**（別の町会の同名の祭りを中止にする事故のほうが怖い）。

## 4. 写真

```bash
node scripts/crawl/commons-photos.mjs --min-scale 市   # 候補を集める（2 秒間隔）
node scripts/enrich/photos.mjs                         # ライセンスが揃ったものだけ反映
```

## 5. 出して確かめる

```bash
npm run build
node scripts/fix-redirects.mjs            # 生きているページへの転送が無いか
node scripts/gen-redirects-from-history.mjs --apply   # 消えた URL の転送を作り直す
```

ビルドが通ったらコミットして push（Cloudflare が自動で出す）。
**ビルドは 20 分で打ち切られる**ので、所要時間が伸びていないか毎回見ること。

## 検索に出すために

インデックス登録が止まっているときは、待つより手で申請するほうが速い。

```bash
node scripts/gen-index-requests.mjs <出力先.md>
```

価値の高い順に URL を並べたものが出る。Search Console の URL 検査に
1 日 10 件ずつ貼る。**被リンクがゼロだとクロール枠が増えない**ので、
外部からのリンクを作るほうが本質的な対策になる。

---

# 自動更新

上の 1〜3 を 1 本にまとめたのが `scripts/update.mjs`。

```bash
node scripts/update.mjs              # 流すだけ（コミットしない）
node scripts/update.mjs --commit     # 検証が通ったらコミットして push
node scripts/update.mjs --deep       # 花火・夏祭りの全国 DB も取り直す（重い。月1で十分）
node scripts/update.mjs --skip-crawl # 巡回を飛ばして取り込みだけ
```

タスクスケジューラからは `scripts\update.ps1` を呼ぶ（作業フォルダを固定し、
月初だけ `--deep` を付け、ログを `data/update-log/` に残す）。

## なぜこの PC で動かすのか

**クラウド（GitHub Actions など）には置かない。**
巡回の控え `data/raw` は 22,193 ファイル・408MB あり、リポジトリに入れていない
（`.gitignore`）。まっさらな環境で動かすと毎回全記事を取り直すことになり、
小さな個人メディアに大きな負荷をかける。実際、調査のために短時間に
リクエストを出しすぎて 403 で弾かれたことがある（とわこみゅ、2026-12-11）。
控えのあるこの端末から、間隔を空けて差分だけ取るのが相手にとっても速い。

PC が落ちていて実行できなかった回は、タスクスケジューラの
「スケジュールされた時刻にタスクを開始できなかった場合、すぐにタスクを開始する」
で次に起動したときに回収する。

## 自動ではやらないこと

- **`dedupe.mjs --apply`。** 統合は人が見てから、という約束
  （松戸市の「納涼盆踊り」8 件を 1 件に潰しかけた前例がある）。
  `update.mjs` は候補の数を報告するだけで、統合はしない
- **検証が通らないときのコミット。** エラーか URL 衝突が残っていたら、
  コミットせず終了コード 1 で終わる。壊れた状態を公開しない
- **中止・延期の反映。** `audit-cancellations.mjs` が候補を出すだけ。
  別の町会の同名の祭りを中止にする事故のほうが怖い

## 人がやること

週に一度、ログ（`data/update-log/`）を見て、

1. 「統合候補 ◯ 組」が出ていたら `node scripts/dedupe.mjs` で中身を見て、
   問題なければ `--apply`
2. 「中止・延期の突き合わせ」に候補が出ていたら、記事を開いて確認してから
   その開催回の `status` を直す
3. 検証エラーで止まっていたら、原因を直す
