// src/lib/noteVerseFormat.ts
// Shared helpers for "Add to Notes": normalising the incoming verse payload
// and formatting numbered verse entries inside a topical note body.

export interface NoteVerseEntry {
  book: string;
  displayBook?: string;
  chapter: number;
  verse: number;
  text: string;
}

/** Payload sent with the `open-profile-notes` window event. */
export interface IncomingVersePayload {
  ref: {
    book: string;
    displayBook?: string;
    chapter: number;
    verseStart?: number;
    verseEnd?: number;
    verse?: number; // legacy shape (VerseReference)
  };
  /** Combined text (legacy). Used only when `verses` is missing. */
  text?: string;
  /** One item per verse — preferred. */
  verses?: { verse: number; text: string }[];
}

/** Collapse whitespace so a verse is stored as a single clean line. */
function cleanText(text: string | undefined | null): string {
  return (text ?? "").replace(/\s*\n+\s*/g, " ").trim();
}

/** Turn whatever was dispatched into one entry per verse. */
export function toVerseEntries(payload: IncomingVersePayload): NoteVerseEntry[] {
  const { ref } = payload;
  const base = {
    book: ref.book,
    displayBook: ref.displayBook,
    chapter: Number(ref.chapter),
  };

  if (payload.verses && payload.verses.length > 0) {
    return [...payload.verses]
      .sort((a, b) => a.verse - b.verse)
      .map((v) => ({ ...base, verse: Number(v.verse), text: cleanText(v.text) }));
  }

  const start = Number(ref.verseStart ?? ref.verse);
  return [{ ...base, verse: start, text: cleanText(payload.text) }];
}

export function formatVerseRef(e: Pick<NoteVerseEntry, "book" | "displayBook" | "chapter" | "verse">) {
  return `${e.displayBook || e.book} ${e.chapter}:${e.verse}`;
}

/** Human label for a whole selection, e.g. "John 3:16-18" or "John 3:16, 18". */
export function formatSelectionLabel(entries: NoteVerseEntry[]): string {
  if (entries.length === 0) return "";
  const first = entries[0];
  const nums = entries.map((e) => e.verse);
  const contiguous = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
  const verses =
    nums.length === 1
      ? `${nums[0]}`
      : contiguous
      ? `${nums[0]}-${nums[nums.length - 1]}`
      : nums.join(", ");
  return `${first.displayBook || first.book} ${first.chapter}:${verses}`;
}

// A numbered entry header looks like "3. John 3:16" (any language for the
// book name). Only these lines count toward the running number.
const ENTRY_HEADER_RE = /^(\d+)\.\s+.+\s\d+:\d+(?:-\d+)?\s*$/gm;

/** Next running number for a note body (1 when the note has no entries). */
export function getNextEntryNumber(body: string | null | undefined): number {
  let max = 0;
  for (const m of (body ?? "").matchAll(ENTRY_HEADER_RE)) {
    const n = Number(m[1]);
    if (n > max) max = n;
  }
  return max + 1;
}

/** Build numbered blocks: "1. John 3:16\n<text>" separated by blank lines. */
export function buildEntriesBlock(entries: NoteVerseEntry[], startNumber: number): string {
  return entries
    .map((e, i) => {
      const header = `${startNumber + i}. ${formatVerseRef(e)}`;
      return e.text ? `${header}\n${e.text}` : header;
    })
    .join("\n\n");
}

/** Append numbered entries to an existing body. */
export function appendEntriesToBody(body: string | null | undefined, entries: NoteVerseEntry[]): string {
  const block = buildEntriesBlock(entries, getNextEntryNumber(body));
  const trimmed = (body ?? "").replace(/\s+$/, "");
  return trimmed ? `${trimmed}\n\n${block}` : block;
}
