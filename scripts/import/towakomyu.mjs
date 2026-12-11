/**
 * 「とわこみゅ」のイベント記事 → 祭りデータ（青森県）
 *
 *   node scripts/import/towakomyu.mjs
 *
 * **出典の掲示が利用の条件**（2026-12-11、先方からの情報連携の申し出）。
 * 出典名「とわこみゅ」と、参照した個別イベント記事への直接リンクを必ず入れる。
 * `sourceName` と `links` の両方に入れているのはそのため。片方だけにしない。
 *
 * **日付は題名に入っている。** この媒体は題名を
 *   「櫛引八幡宮 秋季例大祭 | 9/24(木)〜9/26(土) | 伝統の神事… | 青森県八戸市」
 * の形で統一していて、本文より題名のほうが確実。既存の `pickDates` は
 * 「◯月◯日」や年つきの表記を想定していてこの形を読めないので、ここで解く。
 *
 * **年は題名に無い。** 投稿日から導く。11/13 に投稿された「2/17」は翌年の 2 月
 * （八戸えんぶり2027）であって、過ぎた 2 月ではない。投稿日より前の月なら翌年と見る。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { emit, ROOT } from './_lib.mjs';
import { loadAreaList } from '../lib/areas.mjs';
import { byName } from '../lib/prefs.mjs';
import { makeSlugPool } from './_slug.mjs';
import { writeNationwideAreas } from './_nationwide.mjs';
import { KIND, hasStalls, usableName, strip } from './_article.mjs';
import { PREFS } from '../lib/prefs.mjs';

/** 青森県以外の都道府県名。題名に出たら、青森県の祭りではない */
const OTHER_PREF = new RegExp(
  PREFS.map((p) => p.name).filter((n) => n !== '青森県')
    .map((n) => n.replace(/[都道府県]$/, ''))
    .join('|'),
);

const RAW = join(ROOT, 'data', 'raw', 'towakomyu', 'events.json');
const PREF = '青森県';
const SOURCE_NAME = 'とわこみゅ';
const CHECKED = new Date().toISOString().slice(0, 10);

if (!existsSync(RAW)) {
  console.log('とわこみゅ: 生データがない（先に scripts/crawl/towakomyu.mjs）');
  process.exit(0);
}
const raw = JSON.parse(readFileSync(RAW, 'utf8'));

// --- 市区町村の slug ------------------------------------------------------
const byCity = new Map();
for (const a of loadAreaList(ROOT)) byCity.set(`${a.pref}|${a.city}`, a.slug);
const generated = new Map();
const pool = makeSlugPool(ROOT);
const P = byName(PREF);
function slugOf(city) {
  const k = `${PREF}|${city}`;
  if (byCity.has(k)) return byCity.get(k);
  const slug = pool.assign(P.name, city, P.slug, 850);
  byCity.set(k, slug);
  if (!generated.has(P.slug)) generated.set(P.slug, { pref: PREF, cities: [] });
  generated.get(P.slug).cities.push({ name: city, slug });
  return slug;
}

/**
 * 題名の日付を解く。`2/17(水)〜20(土)` `9/24(木)〜9/26(土)` `12/19(土)・20(日)`
 *
 * **範囲は 7 日まで開く。** 記事取り込み（`_article.mjs`）は 4 日までだが、
 * あちらはまとめ記事から日付を拾うので長い範囲は店のキャンペーンのことが多い。
 * この媒体は 1 記事 1 行事で会期を明記しており、実データでもきれいに割れた:
 *   5〜7 日 … 八戸三社大祭・五所川原立佞武多・青森ねぶた祭・弘前ねぷた（毎日やる）
 *   18 日〜 … 春まつり（桜の期間）・浅虫ねぶた冬の陣（1 か月）
 * 8 日以上は初日と最終日だけにして、理由を note に書く。
 */
function datesFromTitle(title, posted) {
  const seg = title.split(/[｜|]/).find((s) => /\d{1,2}\/\d{1,2}/.test(s));
  if (!seg) return [];
  const base = posted ? new Date(`${posted}T00:00:00Z`) : new Date();
  /** 投稿日より前の月なら翌年。11/13 投稿の「2/17」は翌年の 2 月 */
  const resolve = (m, d) => {
    let y = base.getUTCFullYear();
    const cand = Date.UTC(y, m - 1, d);
    if (cand < base.getTime() - 45 * 864e5) y += 1;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return null; // 2/30 のような題名の誤り
    return dt.toISOString().slice(0, 10);
  };

  const out = [];
  // 範囲「a/b〜c/d」または「a/b〜d」
  const range = seg.match(/(\d{1,2})\/(\d{1,2})[^\d]{0,6}?[〜~～ー−-]\s*(?:(\d{1,2})\/)?(\d{1,2})/);
  if (range) {
    const [, m1, d1, m2, d2] = range;
    const from = resolve(Number(m1), Number(d1));
    const to = resolve(Number(m2 ?? m1), Number(d2));
    if (from && to && from <= to) {
      const span = (new Date(to) - new Date(from)) / 864e5 + 1;
      if (span >= 1 && span <= 7) {
        for (let i = 0; i < span; i += 1) {
          out.push(new Date(new Date(from).getTime() + i * 864e5).toISOString().slice(0, 10));
        }
        return out;
      }
      // 長すぎる期間は端の 2 日だけ残す（開催していない日を出さない）。
      // 呼び出し側が note を付けられるように印を返す
      out.long = true;
      out.push(from, to);
      return out;
    }
  }
  // 単日または「12/19(土)・20(日)」の並び
  let lastMonth = null;
  for (const m of seg.matchAll(/(?:(\d{1,2})\/)?(\d{1,2})(?=\s*[(（][日月火水木金土])/g)) {
    const mo = m[1] ? Number(m[1]) : lastMonth;
    if (!mo) continue;
    lastMonth = mo;
    const s = resolve(mo, Number(m[2]));
    if (s) out.push(s);
  }
  return [...new Set(out)].sort();
}

/**
 * 「青森県八戸市のイベント」「… | 青森県八戸市」どちらからでも市町村を取る。
 *
 * **題名全体に正規表現をかけてはいけない。** 「青森県内最大規模となる1万発の
 * 打ち上げ花火 | 青森県むつ市」のような題名で「青森県**内**…」に当たり、
 * そこから末尾の「むつ市」までを市町村名として丸ごと拾ってしまった
 * （`/a/aomori/…/` に「内最大規模となる1万発の打ち上げ花火 | 青森県むつ市」という
 * 市ができかけた）。区切りで割って、**県名だけの短い区画**から取る。
 */
/** 県名は付くときと付かないときがある（「青森県十和田市」「十和田市」どちらもある） */
const CITY = /^\s*(?:青森県\s*)?(.{1,7}?[市町村])\s*$/;
function cityOf(it, title) {
  for (const t of it.municipality ?? []) {
    const m = String(t).replace(/のイベント\s*$/, '').match(CITY);
    if (m) return m[1];
  }
  // 末尾の区画に入っていることが多いので後ろから見る
  const segs = title.split(/[｜|]/).map((s) => s.trim()).reverse();
  for (const s of segs) {
    const m = s.match(CITY);
    if (m) return m[1];
  }
  return null;
}

/**
 * **この出典では「祭りかどうか」を先方の分類に任せる。**
 *
 * 取ってきているのは先方が「お祭り・伝統芸能」「花火」「桜まつり」「雪まつり」
 * 「夏まつり」に分類した記事だけ。そこへ関東の町会向けに作った `IS_FESTIVAL` を
 * かけると、**八戸えんぶり・浅虫ねぶた・宵宮祭・鶴田八幡宮 龍神祭が落ちた**
 * （「えんぶり」「ねぶた」が語彙に無く、「龍神祭 2026」は末尾が年で `祭$` に当たらない）。
 * 青森の伝統芸能はこの語彙では拾えないので、**明らかに祭りでないものだけを外す**。
 */
const NOT_A_FESTIVAL = new RegExp(
  'ライヴ|ライブ|コンサート|上映|講演|セミナー|相談会|ワークショップ|教室|練習会|試写'
  + '|フェア$|マルシェ$|ディスコ|婚活|プロレス|ゲーム大会|スタンプラリー'
  // 灯りを点けるだけの催しは祭りではない（「一夜限りの桜ライトアップ」が入っていた）
  + '|ライトアップ|イルミネーション',
);

const rowsByCity = new Map();
let notAomori = 0; let notFestival = 0; let noDate = 0; let noCity = 0;

for (const it of raw.items ?? []) {
  const title = strip(it.title).replace(/\s+/g, ' ').trim();
  /**
   * **青森県の媒体だが、県外の祭りも載せている**（東京都品川区の「中延ねぶた祭り」、
   * 盛岡さんさ踊り、仙台七夕まつりなど 11 件）。他県の名前が題名に出たら入れない。
   */
  if (OTHER_PREF.test(title)) { notAomori += 1; continue; }

  const city = cityOf(it, title);
  if (!city) { noCity += 1; continue; }

  const name = title.split(/[｜|]/)[0].replace(/\s+/g, ' ').trim();
  // **題名全体で見る。** 名前だけだと「ナイトミュージック＆ミュージアム」
  // （説明に「ねぶたホールでディスコイベント」とある）を祭りとして入れてしまう
  if (!usableName(name) || NOT_A_FESTIVAL.test(title)) { notFestival += 1; continue; }

  const dates = datesFromTitle(title, it.posted);
  if (!dates.length) { noDate += 1; continue; }
  const year = Number(dates[0].slice(0, 4));
  if (dates.some((d) => Number(d.slice(0, 4)) !== year)) { noDate += 1; continue; }

  const slug = slugOf(city);
  if (!slug) { noCity += 1; continue; }

  if (!rowsByCity.has(city)) rowsByCity.set(city, []);
  rowsByCity.get(city).push({
    city,
    citySlug: slug,
    slug: `towakomyu-${it.id}`,
    name,
    kind: KIND(name),
    venue: `${city}内`,
    scale: '地区',
    // 本文に屋台の記載があるときだけ。無いものは推測しない
    stalls: it.body && hasStalls(it.body) ? 'yes' : 'unknown',
    dates,
    year,
    /**
     * 期間ものは初日と最終日だけ出す。日ごとに開くと、何もしていない日まで
     * 「開催日」として出してしまう。次に洗う人が同じ確認を繰り返さないよう理由を残す
     */
    note: dates.long
      ? `出典には ${dates[0].slice(5).replace('-', '/')}〜${dates[1].slice(5).replace('-', '/')} の期間で告知されている。`
        + '期間中ずっと催しがあるとは限らないため、初日と最終日だけを開催日として掲載している'
      : null,
    source: it.url,
    sourceName: SOURCE_NAME,
    sourceType: 'media',
    // **出典の掲示が利用の条件**。出典欄とは別に、本文からも記事へ辿れるようにする
    links: [{ title: `${SOURCE_NAME}（${name}）`, url: it.url }],
  });
}

writeNationwideAreas(generated);

let total = 0;
for (const [city, rows] of [...rowsByCity].sort((a, b) => b[1].length - a[1].length)) {
  emit(rows, {
    pref: PREF,
    prefSlug: P.slug,
    label: `とわこみゅ（${city}）`,
    checkedAt: CHECKED,
    year: 2026,
  });
  total += rows.length;
}
console.log(
  `  とわこみゅ ${raw.items?.length ?? 0} 件 → 採用 ${total} 件 / ${rowsByCity.size} 市町村`
  + `（県外 ${notAomori} / 祭りでない ${notFestival} / 日付なし ${noDate} / 市町村不明 ${noCity}）`,
);
