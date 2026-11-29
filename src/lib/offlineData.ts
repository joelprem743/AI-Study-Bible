// src/lib/offlineData.ts
//
// Bundled Bible database for the Android app.
//
// In the app (Capacitor), the reference data — all Bible versions, search,
// interlinear words, Greek/Hebrew lexicons and daily verses — is read from
// JSON files packed inside the APK (assets/public/offline, built by
// scripts/export-offline-data.mjs). Only AI features and text-to-speech go
// online. The website keeps using Supabase.
//
// For testing in the browser: run `localStorage.force_offline = "1"` on the dev
// server (which serves ./offline-data at /offline) and reload.

import { isNativeApp } from "./platform";
import type { Verse, FullVerse } from "..";

export const OFFLINE_MODE: boolean =
  isNativeApp ||
  (import.meta.env.DEV &&
    typeof localStorage !== "undefined" &&
    localStorage.getItem("force_offline") === "1");

const BASE = "/offline";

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

export const bookNumber = (book: string) => BOOKS.indexOf(book) + 1; // 0 = unknown

/* ------------------------------------------------------------------ */
/* Loading (cached, de-duplicated)                                     */
/* ------------------------------------------------------------------ */

const cache = new Map<string, Promise<any>>();
const MAX_CACHED_FILES = 160; // ≈ 2 full versions; old entries are dropped

function loadJson<T>(rel: string, fallback: T): Promise<T> {
  const hit = cache.get(rel);
  if (hit) {
    cache.delete(rel); // refresh LRU position
    cache.set(rel, hit);
    return hit;
  }

  const p = fetch(`${BASE}/${rel}`)
    .then((r) => (r.ok ? r.json() : fallback))
    .catch(() => fallback);

  cache.set(rel, p);
  while (cache.size > MAX_CACHED_FILES) {
    cache.delete(cache.keys().next().value as string);
  }
  return p;
}

type Manifest = { versions: Record<string, number[]> };
const manifest = () => loadJson<Manifest>("manifest.json", { versions: {} });

/** [[verse, text], ...] per chapter */
type BookFile = Array<Array<[number, string]>>;

const loadBook = (version: string, book: string) => {
  const n = bookNumber(book);
  if (!n) return Promise.resolve([] as BookFile);
  return loadJson<BookFile>(`bible/${version}/${n}.json`, []);
};

/* ------------------------------------------------------------------ */
/* Bible text                                                          */
/* ------------------------------------------------------------------ */

export async function offlineChapter(
  book: string,
  chapter: number,
  version: string
): Promise<Verse[]> {
  const data = await loadBook(version, book);
  return (data[chapter - 1] || []).map(([verse, text]) => ({
    verse,
    text: { [version]: text },
  }));
}

export async function offlineVerse(
  book: string,
  chapter: number,
  verse: number,
  version: string
): Promise<string | null> {
  const data = await loadBook(version, book);
  return data[chapter - 1]?.find((v) => v[0] === verse)?.[1] ?? null;
}

/** Verses start..end of one chapter, in every available version. */
export async function offlineVerseRangeAllVersions(
  book: string,
  chapter: number,
  start: number,
  end: number
): Promise<Record<number, Record<string, string>>> {
  const { versions } = await manifest();
  const n = bookNumber(book);
  const out: Record<number, Record<string, string>> = {};

  await Promise.all(
    Object.entries(versions)
      .filter(([, books]) => books.includes(n))
      .map(async ([version]) => {
        const data = await loadBook(version, book);
        for (const [v, text] of data[chapter - 1] || []) {
          if (v >= start && v <= end) (out[v] ??= {})[version] = text;
        }
      })
  );
  return out;
}

/** Case-insensitive "contains" search, like the website's ilike %query%. */
export async function offlineSearch(query: string, version: string): Promise<FullVerse[]> {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];

  const { versions } = await manifest();
  const books = versions[version] ?? [];
  const results: FullVerse[] = [];

  const files = await Promise.all(
    books.map((n) => loadJson<BookFile>(`bible/${version}/${n}.json`, []))
  );

  files.forEach((chapters, i) => {
    const book = BOOKS[books[i] - 1];
    chapters.forEach((verses, c) => {
      for (const [verse, text] of verses) {
        if (text && text.toLocaleLowerCase().includes(q)) {
          results.push({ book, chapter: c + 1, verse, text: { [version]: text } });
        }
      }
    });
  });

  return results;
}

/* ------------------------------------------------------------------ */
/* Interlinear + lexicons                                              */
/* ------------------------------------------------------------------ */

type NTWord = [number, string, string, string]; // index, surface, lemma, strong
type OTWord = [number | null, string, string | null]; // index, surface, strong

export async function offlineNTInterlinear(book: string, chapter: number, verse: number) {
  const n = bookNumber(book);
  if (n < 40) return [];
  const [words, greek] = await Promise.all([
    loadJson<Record<string, NTWord[]>>(`interlinear/nt/${n}.json`, {}),
    loadJson<Record<string, string>>("lexicon/greek.json", {}),
  ]);
  return (words[`${chapter}:${verse}`] || []).map(([word_index, surface, lemma_norm, strong]) => ({
    word_index,
    surface,
    lemma_norm,
    strong,
    definition: greek[strong] ?? "",
  }));
}

export async function offlineOTInterlinear(book: string, chapter: number, verse: number) {
  const n = bookNumber(book);
  if (!n || n > 39) return [];
  const words = await loadJson<Record<string, OTWord[]>>(`interlinear/ot/${n}.json`, {});
  return (words[`${chapter}:${verse}`] || []).map(([word_index, surface, strong]) => ({
    testament: "OT",
    word_index,
    surface,
    strong,
  }));
}

export async function offlineHebrewLexicon(strong: string) {
  const lex = await loadJson<Record<string, [string, string, string, string]>>(
    "lexicon/hebrew.json",
    {}
  );
  const e = lex[strong];
  if (!e) return null;
  const [hebrew, transliteration, gloss, meaning] = e;
  return { strong, hebrew, transliteration, gloss, meaning };
}

/* ------------------------------------------------------------------ */
/* Daily verse                                                         */
/* ------------------------------------------------------------------ */

export type OfflineDailyRow = {
  day: string;
  book: string;
  chapter: number;
  verse: number;
  meaning_en: string | null;
  meaning_te: string | null;
  application_en: string | null;
  application_te: string | null;
  prayer_en: string | null;
  prayer_te: string | null;
};

const DAILY_PATCH_KEY = "offline_daily_verse_patch";

/**
 * Today's verse without a server: same row as the website when the bundled
 * data has today's date, otherwise a stable pick for the day from the bundled
 * list. Explanations generated later (AI) are kept on the device.
 */
export async function offlineDailyVerse(day: string): Promise<OfflineDailyRow> {
  const rows = await loadJson<OfflineDailyRow[]>("daily.json", []);
  let row = rows.find((r) => r.day === day);

  if (!row && rows.length) {
    const dayNumber = Math.floor(Date.parse(day) / 86_400_000);
    row = { ...rows[((dayNumber % rows.length) + rows.length) % rows.length], day };
  }
  if (!row) {
    row = {
      day, book: "John", chapter: 3, verse: 16,
      meaning_en: null, meaning_te: null, application_en: null,
      application_te: null, prayer_en: null, prayer_te: null,
    };
  }

  try {
    const saved = JSON.parse(localStorage.getItem(DAILY_PATCH_KEY) || "null");
    if (saved?.day === day) row = { ...row, ...saved.patch, day };
  } catch {
    /* ignore */
  }
  return row;
}

export function saveOfflineDailyPatch(day: string, patch: Partial<OfflineDailyRow>) {
  try {
    const saved = JSON.parse(localStorage.getItem(DAILY_PATCH_KEY) || "null");
    const prev = saved?.day === day ? saved.patch : {};
    localStorage.setItem(
      DAILY_PATCH_KEY,
      JSON.stringify({ day, patch: { ...prev, ...patch } })
    );
  } catch {
    /* storage full / unavailable — explanation just isn't cached */
  }
}
