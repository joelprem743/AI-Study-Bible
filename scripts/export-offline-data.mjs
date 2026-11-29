// scripts/export-offline-data.mjs
//
// Downloads the app's reference data from Supabase once and writes compact
// per-book JSON files to ./offline-data. `npm run android:sync` copies them
// into the APK (android assets → https://localhost/offline/...), where the app
// reads them instead of calling Supabase (see src/lib/offlineData.ts).
//
// Only the public, read-only anon key from .env.local is used.
//
//   offline-data/
//     manifest.json                         versions, counts, export date
//     bible/<VERSION>/<bookNo>.json         [[ [verse, text], ... ] per chapter ]
//     interlinear/nt/<bookNo>.json          { "ch:v": [[wordIndex, surface, lemma, strong], ...] }
//     interlinear/ot/<bookNo>.json          { "ch:v": [[wordIndex, surface, strong], ...] }
//     lexicon/greek.json                    { strong: definitionHtml }
//     lexicon/hebrew.json                   { strong: [hebrew, transliteration, gloss, meaning] }
//     daily.json                            [{ book, chapter, verse, meaning_en, ... }]

import fs from "node:fs/promises";
import path from "node:path";

const FINAL = path.resolve("offline-data");
// Written to a temp folder and swapped in only when every step succeeded,
// so a failed run never leaves the app with partial data.
const OUT = path.resolve("offline-data.tmp");

/* ---------------- env ---------------- */

const envText = await fs.readFile(".env.local", "utf8").catch(() => "");
const env = Object.fromEntries(
  envText
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    })
);
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !ANON_KEY) {
  console.error("Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in .env.local");
  process.exit(1);
}

/* ---------------- book order ---------------- */

const BOOKS = [
  "Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges",
  "Ruth", "1 Samuel", "2 Samuel", "1 Kings", "2 Kings", "1 Chronicles",
  "2 Chronicles", "Ezra", "Nehemiah", "Esther", "Job", "Psalms", "Proverbs",
  "Ecclesiastes", "Song of Solomon", "Isaiah", "Jeremiah", "Lamentations",
  "Ezekiel", "Daniel", "Hosea", "Joel", "Amos", "Obadiah", "Jonah", "Micah",
  "Nahum", "Habakkuk", "Zephaniah", "Haggai", "Zechariah", "Malachi",
  "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians",
  "2 Corinthians", "Galatians", "Ephesians", "Philippians", "Colossians",
  "1 Thessalonians", "2 Thessalonians", "1 Timothy", "2 Timothy", "Titus",
  "Philemon", "Hebrews", "James", "1 Peter", "2 Peter", "1 John", "2 John",
  "3 John", "Jude", "Revelation",
];
const bookNo = (name) => BOOKS.indexOf(name) + 1; // 1..66

// interlinear_words uses OSIS-style codes for OT books
const OT_CODES = [
  "Gen", "Exod", "Lev", "Num", "Deut", "Josh", "Judg", "Ruth", "1Sam", "2Sam",
  "1Kgs", "2Kgs", "1Chr", "2Chr", "Ezra", "Neh", "Esth", "Job", "Ps", "Prov",
  "Eccl", "Song", "Isa", "Jer", "Lam", "Ezek", "Dan", "Hos", "Joel", "Amos",
  "Obad", "Jonah", "Mic", "Nah", "Hab", "Zeph", "Hag", "Zech", "Mal",
];
const otCodeToNo = Object.fromEntries(OT_CODES.map((c, i) => [c, i + 1]));

/* ---------------- paging ---------------- */

const PAGE = 1000;
const PARALLEL = 6;

async function getPage(table, select, order, from, extra = "") {
  const url =
    `${SUPABASE_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}` +
    `&order=${encodeURIComponent(order)}${extra}`;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${ANON_KEY}`,
        Range: `${from}-${from + PAGE - 1}`,
        "Range-Unit": "items",
      },
    });
    if (res.ok) return res.json();
    if (attempt >= 5) throw new Error(`${table} @${from}: HTTP ${res.status} ${await res.text()}`);
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

async function countRows(table, extra = "") {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*${extra}`, {
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${ANON_KEY}`,
      Prefer: "count=exact",
      Range: "0-0",
    },
  });
  const cr = res.headers.get("content-range") || "";
  return Number(cr.split("/")[1] || 0);
}

async function fetchAll(table, select, order, extra = "") {
  // Exact counts can time out on large views; then page until a short page.
  const total = await countRows(table, extra).catch(() => 0);
  const rows = [];

  for (let start = 0; ; start += PAGE * PARALLEL) {
    const offsets = Array.from({ length: PARALLEL }, (_, i) => start + i * PAGE).filter(
      (o) => !total || o < total
    );
    if (!offsets.length) break;

    const pages = await Promise.all(offsets.map((o) => getPage(table, select, order, o, extra)));
    for (const p of pages) rows.push(...p);
    process.stdout.write(`\r  ${table}: ${rows.length}${total ? "/" + total : ""}   `);

    // Unknown total: stop after the first page that isn't full
    if (!total && pages.some((p) => p.length < PAGE)) break;
  }
  process.stdout.write("\n");

  if (!rows.length) {
    throw new Error(`${table}: no rows returned — refusing to write an empty export`);
  }
  if (total && rows.length < total) {
    throw new Error(`${table}: got ${rows.length} of ${total} rows — export incomplete`);
  }
  return rows;
}

const writeJson = async (rel, data) => {
  const file = path.join(OUT, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data));
};

/* ---------------- export ---------------- */

await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });
const manifest = { exportedAt: new Date().toISOString(), versions: {}, counts: {} };

// 1) Bible text
console.log("Bible verses");
const verses = await fetchAll("bible_verses", "book,chapter,verse,text,version", "id");
const byVersion = {};
for (const r of verses) {
  const n = bookNo(r.book);
  if (!n) continue;
  const v = (byVersion[r.version] ??= {});
  const b = (v[n] ??= []);
  const ch = (b[r.chapter - 1] ??= []);
  ch.push([r.verse, r.text]);
}
for (const [version, books] of Object.entries(byVersion)) {
  const bookList = [];
  for (const [n, chapters] of Object.entries(books)) {
    const filled = Array.from({ length: chapters.length }, (_, i) =>
      (chapters[i] || []).sort((a, b) => a[0] - b[0])
    );
    await writeJson(`bible/${version}/${n}.json`, filled);
    bookList.push(Number(n));
  }
  manifest.versions[version] = bookList.sort((a, b) => a - b);
}
manifest.counts.verses = verses.length;

// 2) NT interlinear (+ Greek lexicon stored once per Strong's number)
console.log("NT interlinear");
const nt = await fetchAll(
  "nt_interlinear_with_strong",
  "book,chapter,verse,word_index,surface,lemma_norm,strong,definition",
  "book,chapter,verse,word_index"
);
const greek = {};
const ntBooks = {};
for (const r of nt) {
  const n = Number(r.book);
  const key = `${r.chapter}:${r.verse}`;
  ((ntBooks[n] ??= {})[key] ??= []).push([r.word_index, r.surface, r.lemma_norm, r.strong]);
  if (r.strong && r.definition && !greek[r.strong]) greek[r.strong] = r.definition;
}
for (const [n, data] of Object.entries(ntBooks)) await writeJson(`interlinear/nt/${n}.json`, data);
await writeJson("lexicon/greek.json", greek);
manifest.counts.ntWords = nt.length;

// 3) OT interlinear
console.log("OT interlinear");
const ot = await fetchAll(
  "interlinear_words",
  "book,chapter,verse,word_index,surface,strong",
  "id",
  "&testament=eq.OT"
);
const otBooks = {};
for (const r of ot) {
  const n = otCodeToNo[r.book];
  if (!n) continue;
  const key = `${r.chapter}:${r.verse}`;
  ((otBooks[n] ??= {})[key] ??= []).push([r.word_index, r.surface, r.strong]);
}
for (const [n, data] of Object.entries(otBooks)) {
  for (const words of Object.values(data)) words.sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0));
  await writeJson(`interlinear/ot/${n}.json`, data);
}
manifest.counts.otWords = ot.length;

// 4) Hebrew lexicon — like the app's query: lowest eStrong per Strong's number
console.log("Hebrew lexicon");
const heb = await fetchAll(
  "strong_lexicon_heb",
  "estrong,strong,hebrew,transliteration,gloss,meaning",
  "strong,estrong"
);
const hebrew = {};
for (const r of heb) {
  if (r.strong && !hebrew[r.strong]) {
    hebrew[r.strong] = [r.hebrew, r.transliteration, r.gloss, r.meaning];
  }
}
await writeJson("lexicon/hebrew.json", hebrew);
manifest.counts.hebrewLexicon = Object.keys(hebrew).length;

// 5) Daily verses (with any explanations already generated)
console.log("Daily verses");
const daily = await fetchAll(
  "daily_verse",
  "day,book,chapter,verse,meaning_en,meaning_te,application_en,application_te,prayer_en,prayer_te",
  "day"
);
await writeJson("daily.json", daily);
manifest.counts.daily = daily.length;

await writeJson("manifest.json", manifest);
await fs.rm(FINAL, { recursive: true, force: true });
await fs.rename(OUT, FINAL);
console.log("Done:", JSON.stringify(manifest.counts));
