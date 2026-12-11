/**
 * 「とわこみゅ」（青森県の地域情報メディア）からイベント記事を集める
 *
 *   node scripts/crawl/towakomyu.mjs [--refresh] [--limit N]
 *
 * **先方からの申し出で使わせてもらっている出典**（2026-12-11、代表の米内山和正様より
 * 情報連携の提案メール）。スクレイピングではなく、公開されている WordPress REST API
 * （robots.txt で `Allow: /wp-json/`）を使う。
 *
 * 条件として「出典名『とわこみゅ』の明記」と「参照した個別記事への直接リンク」を
 * 求められている。どちらも取り込み側（import/towakomyu.mjs）で必ず入れること。
 *
 * **なぜこの出典が要るか**: 青森県の掲載は 36 件・13 市町村しかなく、しかも 7〜8 月に
 * 偏っていて 11〜3 月が 0 件だった。先方は 30 市町村・通年で、八戸えんぶりのような
 * 冬の行事や各地の秋の例大祭を持っている。
 *
 * 出力: data/raw/towakomyu/events.json（生データ。選別と日付解釈は import 側）
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'data', 'raw', 'towakomyu');
const API = 'https://towakomyu.com/wp-json/wp/v2';
const DELAY_MS = 1500;
const UA = 'matsuri-map/0.1 (local festival directory; data shared by towakomyu; polite crawler)';

/**
 * 祭りに当たるイベント種別だけを引く。先方は 38 種類に分類していて、
 * 音楽・ステージ（670）やグルメ（343）まで全部取ると祭りでないものが大量に混ざる。
 */
const TYPES = [
  { id: 26070, name: 'お祭り・伝統芸能' },
  { id: 26071, name: '花火' },
  { id: 27211, name: '桜まつり' },
  { id: 26597, name: '雪まつり' },
  { id: 27408, name: '夏まつり' },
];

const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const LIMIT = Number(arg('--limit', Infinity));
const REFRESH = process.argv.includes('--refresh');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, attempt = 0) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (r.ok) return r.json();
  // 範囲外のページは 400 を返すので、呼び出し側で終わりと判断する
  if (r.status === 400) return [];
  if (attempt === 0 && [429, 503].includes(r.status)) {
    await sleep(30000);
    return get(url, 1);
  }
  throw new Error(`${r.status} ${url}`);
}

/** 分類（市町村・イベント種別）の id → 名前。記事側は id しか持っていない */
async function terms(tax) {
  const out = new Map();
  for (let page = 1; page <= 3; page += 1) {
    const rows = await get(`${API}/${tax}?per_page=100&page=${page}&_fields=id,name,count`);
    if (!rows.length) break;
    for (const t of rows) out.set(t.id, t.name);
    await sleep(DELAY_MS);
    if (rows.length < 100) break;
  }
  return out;
}

mkdirSync(OUT, { recursive: true });
const path = join(OUT, 'events.json');
const prev = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
const items = new Map((prev?.items ?? []).map((x) => [x.id, x]));

if (prev && !REFRESH) {
  console.log(`取得済み ${items.size} 件。新しい記事を取るには --refresh`);
} else {
  const muni = await terms('municipality');
  const type = await terms('event-type');
  console.log(`分類: 市町村 ${muni.size} / イベント種別 ${type.size}`);

  let fetched = 0;
  for (const t of TYPES) {
    for (let page = 1; page <= 5; page += 1) {
      const rows = await get(
        `${API}/events?event-type=${t.id}&per_page=100&page=${page}`
        + '&_fields=id,date,modified,link,title,content,municipality,event-type,location',
      );
      if (!rows.length) break;
      for (const p of rows) {
        items.set(p.id, {
          id: p.id,
          posted: p.date?.slice(0, 10) ?? null,
          modified: p.modified?.slice(0, 10) ?? null,
          url: p.link,
          title: p.title?.rendered ?? '',
          body: String(p.content?.rendered ?? '').slice(0, 4000),
          // 名前に直しておく。import 側で id を引き直さなくて済む
          municipality: (p.municipality ?? []).map((id) => muni.get(id)).filter(Boolean),
          types: (p['event-type'] ?? []).map((id) => type.get(id)).filter(Boolean),
        });
        fetched += 1;
        if (fetched >= LIMIT) break;
      }
      console.log(`  ${t.name} p${page}: ${rows.length} 件（累計 ${items.size}）`);
      await sleep(DELAY_MS);
      if (rows.length < 100 || fetched >= LIMIT) break;
    }
    if (fetched >= LIMIT) break;
  }
  writeFileSync(path, JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), items: [...items.values()] }, null, 1), 'utf8');
}

console.log(`完了: ${items.size} 件 → ${path}`);
