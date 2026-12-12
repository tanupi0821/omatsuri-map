/**
 * 定期更新をひと続きで流す
 *
 *   node scripts/update.mjs [--commit] [--deep] [--skip-crawl]
 *
 * `docs/maintenance.md` の手順をそのまま自動で回す。タスクスケジューラから
 * 週に 1 度呼ぶことを想定している。
 *
 * **このPCで動かす。** クラウド（GitHub Actions など）に置かない理由は、
 * 巡回の控え `data/raw`（22,193 ファイル・408MB）がリポジトリに入っていないため。
 * 毎回まっさらな環境で動かすと全記事を取り直すことになり、各媒体に
 * 大きな負荷をかける。控えがあるこの端末で回すのが、相手にとっても速い。
 *
 * **やらないこと**:
 *  - `dedupe.mjs --apply`。**統合は人が見てから**という約束
 *    （松戸市の「納涼盆踊り」8 件を 1 件に潰しかけた前例がある）。
 *    候補の数だけ報告して、統合はしない
 *  - 検証が通らないときのコミット。壊れた状態を公開しない
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './import/_lib.mjs';
import { runsToday, paceOf } from './lib/update-schedule.mjs';

/**
 * **二重に走らせない。**
 *
 * 取り込みと統合は `data/festivals` のファイルを消したり作ったりするので、
 * 同時に 2 つ流すと、片方が消したファイルをもう片方が読みに行って落ちる
 * （実際、動作確認中の update とビルドがぶつかって
 * 「ENOENT: atsugi-rarea-309483.yml」でビルドが止まった）。
 * 週次の自動実行の最中に手で回したときにも効く。
 */
const LOCK = join(ROOT, 'data', '.update.lock');
/** そのプロセスがまだ生きているか。シグナル 0 は送らずに存在だけ見る */
const alive = (pid) => {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
if (existsSync(LOCK)) {
  const [since, pid] = readFileSync(LOCK, 'utf8').trim().split(/\s+/);
  const age = (Date.now() - Number(since || 0)) / 60000;
  /**
   * **書いた主が死んでいたら、鍵は捨てる。**
   * 時間だけで見ていると、強制終了された実行の鍵で次の回まで止まる
   * （実際に、切り離して起動した確認用の実行が親シェルごと消えて鍵が残った）。
   * 念のため時間でも見切る（PID は使い回されるため）。
   */
  if (alive(Number(pid)) && age < 180) {
    console.error(`別の更新が走っている（PID ${pid} / ${Math.round(age)} 分前に開始）。やめる`);
    console.error(`間違いなら ${LOCK} を消す`);
    process.exit(2);
  }
  console.warn(`残っていた鍵を捨てて続ける（PID ${pid ?? '不明'} / ${Math.round(age)} 分前）`);
}
mkdirSync(join(ROOT, 'data'), { recursive: true });
writeFileSync(LOCK, `${Date.now()} ${process.pid}`, 'utf8');
const unlock = () => { try { unlinkSync(LOCK); } catch { /* 既に無い */ } };
process.on('exit', unlock);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { unlock(); process.exit(130); });

const COMMIT = process.argv.includes('--commit');
const SKIP_CRAWL = process.argv.includes('--skip-crawl');
const SCHEDULED = process.argv.includes('--scheduled');

/**
 * 月ごとの頻度は `lib/update-schedule.mjs` に置いてある。
 * `--scheduled` のときだけ従う。手で回すときは常に実行する。
 * タスクスケジューラは毎日叩くだけで、やるかどうかはこちらで決めるので、
 * 頻度を変えるのにタスクを作り直さなくて済む。
 */
const now = new Date();
if (SCHEDULED && !runsToday(now)) {
  console.log(`${now.toISOString().slice(0, 10)} は更新日ではない（${now.getMonth() + 1}月は ${paceOf(now.getMonth() + 1)}）`);
  process.exit(0);
}

/**
 * 花火と夏祭りの全国 DB は 47 都道府県を取り直すので重い。月の 1 回目だけ。
 * ウォーカープラスが翌年の花火大会を載せはじめるのが春なので、
 * 月 1 回は見に行かないと取りこぼす。
 */
const DEEP = process.argv.includes('--deep') || (SCHEDULED && now.getDate() <= 7);

const LOG_DIR = join(ROOT, 'data', 'update-log');
mkdirSync(LOG_DIR, { recursive: true });
const LOG = join(LOG_DIR, `${new Date().toISOString().slice(0, 10)}.log`);
const started = Date.now();

function say(line) {
  const stamp = new Date().toISOString().slice(11, 19);
  console.log(`${stamp} ${line}`);
  try { appendFileSync(LOG, `${stamp} ${line}\n`, 'utf8'); } catch { /* ログは落ちても続ける */ }
}

/** 失敗しても続ける（1 つの媒体が落ちても他は進める）。出力は戻り値で返す */
function run(label, args, { fatal = false } = {}) {
  say(`▶ ${label}`);
  try {
    const out = execFileSync(process.execPath, args, {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 90 * 60 * 1000,
    });
    const tail = out.trim().split('\n').slice(-3).join(' / ');
    say(`  ${tail || '（出力なし）'}`);
    return out;
  } catch (e) {
    const msg = (e.stdout ?? '').trim().split('\n').slice(-2).join(' / ') || e.message;
    say(`  ! 失敗: ${msg}`);
    if (fatal) throw e;
    return '';
  }
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });

// --- 1. 巡回 -------------------------------------------------------------
if (!SKIP_CRAWL) {
  // **--refresh が要る。** 付けないと「一度取った地域は二度と見ない」ので 1 件も増えない
  run('号外NET（284 地域）', ['scripts/crawl/goguynet.mjs', '--refresh']);
  run('つーしん系', ['scripts/crawl/tsushin.mjs', '--refresh']);
  run('レアリア', ['scripts/crawl/rarea.mjs', '--refresh']);
  run('地域メディアの RSS', ['scripts/crawl/gotouti-rss.mjs', '--refresh']);
  if (DEEP) {
    // 全 47 都道府県を取り直すので重い。月 1 回くらいでよい
    run('花火DB（47 都道府県）', ['scripts/crawl/hanabi-nationwide.mjs', '--refresh']);
    run('夏祭りDB（47 都道府県）', ['scripts/crawl/summer-nationwide.mjs', '--refresh']);
  }
}

// --- 2. 取り込み ---------------------------------------------------------
run('エリア定義', ['scripts/gen-areas.mjs', 'saitama']);
run('エリア定義', ['scripts/gen-areas.mjs', 'tokyo']);
run('取り込み', ['scripts/import-all.mjs']);
run('補完', ['scripts/enrich-all.mjs']);

// --- 3. 記事本文からの補完 ----------------------------------------------
if (!SKIP_CRAWL) run('記事本文の取得', ['scripts/crawl/article-html.mjs']);
run('記事からの補完', ['scripts/enrich/article-refill.mjs', '--apply']);
run('住所の正規化', ['scripts/enrich/zz-normalize-address.mjs', '--apply']);

// --- 4. 翌年の受け皿 -----------------------------------------------------
// 例祭日ルールから翌年を足す。既にある年は飛ばすので何度流してもよい
run('翌年の開催回', ['scripts/enrich/add-next-year.mjs']);

// --- 5. 点検（書き換えない） ---------------------------------------------
const dedupe = run('重複の確認（統合はしない）', ['scripts/dedupe.mjs']);
const collide = run('URL の衝突', ['scripts/audit-slug-collisions.mjs']);
const cancel = run('中止・延期の突き合わせ', ['scripts/audit-cancellations.mjs']);
const validate = run('検証', ['scripts/validate.mjs']);

// --- 6. 出してよいか判断 -------------------------------------------------
const errors = Number((validate.match(/エラー\s*(\d+)/) ?? [])[1] ?? -1);
const collisions = Number((collide.match(/別の市が同じ URL:\s*(\d+)/) ?? [])[1] ?? -1);
const dupes = Number((dedupe.match(/まとめる候補:\s*(\d+)\s*組/) ?? [])[1] ?? 0);
const changed = git('status', '--porcelain', '--', 'data', 'public').split('\n').filter(Boolean).length;

say('');
say(`検証エラー ${errors} / URL 衝突 ${collisions} / 統合候補 ${dupes} 組 / 変更 ${changed} ファイル`);
if (dupes) say(`  ※ 統合は人が見てから。確認は node scripts/dedupe.mjs、適用は --apply`);

const ok = errors === 0 && collisions === 0;
if (!ok) {
  say('！ 検証か URL 衝突が残っているので、コミットしない');
  process.exitCode = 1;
} else if (!changed) {
  say('変更なし。コミットしない');
} else if (!COMMIT) {
  say('（--commit を付けると、ここでコミットして push する）');
} else {
  const today = new Date().toISOString().slice(0, 10);
  git('add', '-A', 'data', 'public');
  git('commit', '-q', '-m',
    `定期更新 ${today}（自動）\n\n`
    + `検証エラー 0 / URL 衝突 0 / 変更 ${changed} ファイル。\n`
    + `統合候補 ${dupes} 組は人が見るまで適用しない。\n\n`
    + 'Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>');
  git('push', '-q');
  say(`コミットして push した（Cloudflare が自動で出す）`);
}

say(`完了（${Math.round((Date.now() - started) / 60000)} 分）／ログ: ${LOG}`);
