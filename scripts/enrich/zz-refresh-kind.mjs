/**
 * 祭りの種別を、いまの規則で付け直す
 *
 *   node scripts/enrich/zz-refresh-kind.mjs [--apply]
 *
 * **当てはまらないものを全部「夏祭り」にしていた。**
 * `KIND()` の最後が無条件に `'夏祭り'` だったため、
 * 「けやき秋祭り」（10月）も「ハロウィンフェスタ」（10月）も
 * 「知立まつり」（5月）も夏祭りとして保存されていた。650 件が該当。
 *
 * 種別はページの説明文と構造化データに出るので、
 * **冬に「夏祭り」と書いてあると、事実としても検索としても誤り**になる。
 * 利用者から「冬でも夏祭りと言っているのが検索に影響していないか」と
 * 指摘されて見つかった。
 *
 * 取り込みは既存ファイルを上書きしないので、保存済みの種別は古いまま。
 * ここで付け直す。**名前で決まるものは触らない**（規則が同じ結果を出す）。
 * `enrich-all` はファイル名順なので `zz-` で最後に置いてある。
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { ROOT } from '../import/_lib.mjs';
import { KIND } from '../import/_article.mjs';

const APPLY = process.argv.includes('--apply');
let checked = 0; let changed = 0;
const moves = new Map();

(function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!e.endsWith('.yml')) continue;
    const f = parse(readFileSync(p, 'utf8'));
    if (!f.name) continue;
    checked += 1;

    /**
     * **直すのは「夏祭りなのに夏にやらないもの」だけ。**
     *
     * 全件を付け直すと 1,334 件が動き、専門の取り込みが意図的に付けた種別まで
     * 塗り替えてしまう（花火大会 61 件が「納涼祭」になり、神社庁の例大祭が
     * 「秋祭り」になった）。あれは誤りではなく、その出典の判断。
     * ここで直すべきは、当てはまらないものを機械的に夏祭りにしていた分だけ。
     */
    if (f.kind !== '夏祭り') continue;
    const dates = (f.occurrences ?? []).flatMap((o) => o.dates ?? []).map(String);
    const months = [...new Set(dates.map((d) => Number(d.slice(5, 7))).filter(Boolean))];
    // 開催月が分からないものは触らない（推測で季節を変えない）
    if (!months.length) continue;
    // 一度でも 6〜9 月に開かれるなら「夏祭り」で誤りではない
    if (months.some((m) => m >= 6 && m <= 9)) continue;
    // 名前に「夏」と入っているならその祭りの名前なので従う
    if (/夏/.test(f.name)) continue;

    const now = KIND(f.name, dates);
    if (now === f.kind) continue;

    const key = `${f.kind} → ${now}`;
    moves.set(key, (moves.get(key) ?? 0) + 1);
    changed += 1;
    if (!APPLY) continue;
    f.kind = now;
    writeFileSync(p, stringify(f, { lineWidth: 0 }), 'utf8');
  }
})(join(ROOT, 'data', 'festivals'));

console.log(`${checked} 件を確認、${APPLY ? '直した' : '直す候補'} ${changed} 件`);
[...moves].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${k}  ${v} 件`));
if (!APPLY) console.log('\n（--apply で実際に書き換える）');
