/**
 * 例祭日のルールから、翌年の開催回を足す
 *
 *   node scripts/enrich/add-next-year.mjs [--year 2027] [--apply]
 *
 * **シーズンが終わるとサイトの中身が切れる。** 2026 年 12 月の時点で
 * 掲載 13,686 件に対し「これから開催」は 58 件しか残っていなかった。
 * 神社の例祭は「10月第1日曜日」のようなルールで決まっているので、
 * 同じルールを翌年に当てれば受け皿を作れる（対象 9,268 件）。
 *
 * **主催者が発表した日付（confirmed）からは翌年を作らない。**
 * 「2026 年は 8/2 だった」ことは「2027 年も 8/2」を意味しない。
 * ルールから導いた推定（estimated）だけを引き継ぐ。
 *
 * 足す開催回も `status: estimated` で、note に「ルールから導いたもので、
 * 主催者が発表した日程ではない」と明記する。出典はルールの出どころ
 * （神社庁のページなど）をそのまま引き継ぐ。
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { ROOT } from '../import/_lib.mjs';
import { resolveFestivalDate } from '../lib/jpdate.mjs';

const APPLY = process.argv.includes('--apply');
const yi = process.argv.indexOf('--year');
const YEAR = yi > 0 ? Number(process.argv[yi + 1]) : new Date().getFullYear() + 1;
const TODAY = new Date().toISOString().slice(0, 10);

let scanned = 0; let added = 0; let already = 0; let unresolved = 0; let noBase = 0;
const bySource = new Map();

(function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!e.endsWith('.yml')) continue;
    const f = parse(readFileSync(p, 'utf8'));
    if (!f.recurrence) continue;
    scanned += 1;

    if ((f.occurrences ?? []).some((o) => o.year === YEAR)) { already += 1; continue; }

    /**
     * ルールから導いた開催回のうち、いちばん新しいものを手本にする。
     * 出典（どの神社庁のどのページか）と註釈の書き方をそこから引き継ぐ。
     */
    const base = [...(f.occurrences ?? [])]
      .filter((o) => o.status === 'estimated' && o.source_url)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0))[0];
    if (!base) { noBase += 1; continue; }

    // 「4月第3日曜日／10月第3日曜日」のように複数のルールが／で並ぶ。
    // まとめて渡すと前半しか解決されない
    const dates = [...new Set(
      f.recurrence.split(/[／/]/)
        .flatMap((part) => resolveFestivalDate(part, YEAR)?.dates ?? []),
    )].sort();
    if (!dates.length) { unresolved += 1; continue; }

    /**
     * **去年より日数が減るなら足さない。** 「10月第2土曜日を中日とする
     * 金・土・日の3日間」のような言い回しは解けず土曜 1 日しか返らない。
     * 3 日間の祭りを 1 日として翌年に載せるくらいなら、載せないほうがよい。
     */
    if ((base.dates?.length ?? 0) > dates.length) { unresolved += 1; continue; }

    const occ = {
      year: YEAR,
      dates,
      start_time: base.start_time ?? null,
      end_time: base.end_time ?? null,
      status: 'estimated',
      source_url: base.source_url,
      source_name: base.source_name,
      source_type: base.source_type,
      checked_at: TODAY,
      note: `日付は${base.source_name ?? '出典'}が公開している例祭日「${f.recurrence}」から`
        + `導いたもので、${YEAR}年の日程として発表されたものではない`,
    };

    added += 1;
    bySource.set(base.source_name, (bySource.get(base.source_name) ?? 0) + 1);
    if (!APPLY) continue;
    f.occurrences = [...(f.occurrences ?? []), occ];
    writeFileSync(p, stringify(f, { lineWidth: 0 }), 'utf8');
  }
})(join(ROOT, 'data', 'festivals'));

console.log(`ルールを持つ祭り ${scanned} 件`);
console.log(`  ${YEAR}年を${APPLY ? '足した' : '足せる'}: ${added} 件`);
console.log(`  既に${YEAR}年がある: ${already} / ルールが解けない: ${unresolved} / 手本になる推定回がない: ${noBase}`);
if (bySource.size) {
  console.log('\n出典ごと:');
  [...bySource].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${k} ${v}`));
}
if (!APPLY) console.log('\n（--apply で実際に書き込む）');
