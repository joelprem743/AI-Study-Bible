// src/lib/localUserStore.ts
//
// On-device storage for the Android app's personal data: verse notes,
// topical notes and highlights. Saved in the app's own storage (WebView
// localStorage), which lives until the app is uninstalled or its data is
// cleared. No account or network needed.
//
// Shapes match the Supabase rows the rest of the app already uses, so the
// services can swap storage without the UI noticing.

export const LOCAL_USER_ID = "local-device";

const KEYS = {
  notes: "bc_local_notes_v1",
  topical: "bc_local_topical_notes_v1",
  highlights: "bc_local_highlights_v1",
};

function read<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function write<T>(key: string, rows: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(rows));
  } catch (err) {
    console.error("Local storage write failed", err);
    throw new Error("Couldn't save on this device (storage full?)");
  }
}

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const sameVerse = (
  a: { book: string; chapter: number; verse: number },
  b: { book: string; chapter: number; verse: number }
) => a.book === b.book && a.chapter === b.chapter && a.verse === b.verse;

/* ---------------- verse notes ---------------- */

export interface LocalNote {
  id: string;
  user_id: string;
  book: string;
  chapter: number;
  verse: number;
  content: string;
  created_at: string;
  updated_at: string;
}

export const localNotes = {
  get(v: { book: string; chapter: number; verse: number }): LocalNote | null {
    return read<LocalNote>(KEYS.notes).find((n) => sameVerse(n, v)) ?? null;
  },

  upsert(v: { book: string; chapter: number; verse: number }, content: string): LocalNote {
    const rows = read<LocalNote>(KEYS.notes);
    const now = new Date().toISOString();
    const existing = rows.find((n) => sameVerse(n, v));
    let note: LocalNote;
    if (existing) {
      existing.content = content;
      existing.updated_at = now;
      note = existing;
    } else {
      note = {
        id: newId(),
        user_id: LOCAL_USER_ID,
        book: v.book,
        chapter: v.chapter,
        verse: v.verse,
        content,
        created_at: now,
        updated_at: now,
      };
      rows.push(note);
    }
    write(KEYS.notes, rows);
    return { ...note };
  },

  all(): LocalNote[] {
    return read<LocalNote>(KEYS.notes).sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
  },

  remove(id: string) {
    write(KEYS.notes, read<LocalNote>(KEYS.notes).filter((n) => n.id !== id));
  },
};

/* ---------------- topical notes ---------------- */

export interface LocalTopicalRow {
  id: string;
  user_id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export const localTopical = {
  all(): LocalTopicalRow[] {
    return read<LocalTopicalRow>(KEYS.topical).sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
  },

  create(title: string, body: string): LocalTopicalRow {
    const now = new Date().toISOString();
    const row = { id: newId(), user_id: LOCAL_USER_ID, title, body, created_at: now, updated_at: now };
    write(KEYS.topical, [...read<LocalTopicalRow>(KEYS.topical), row]);
    return row;
  },

  update(id: string, title: string, body: string): LocalTopicalRow {
    const rows = read<LocalTopicalRow>(KEYS.topical);
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error("Note not found");
    row.title = title;
    row.body = body;
    row.updated_at = new Date().toISOString();
    write(KEYS.topical, rows);
    return { ...row };
  },

  remove(id: string) {
    write(KEYS.topical, read<LocalTopicalRow>(KEYS.topical).filter((r) => r.id !== id));
  },
};

/* ---------------- highlights ---------------- */

export interface LocalHighlight {
  user_id: string;
  book: string;
  chapter: number;
  verse: number;
  color: string | null;
  created_at?: string;
}

export const localHighlights = {
  forChapter(book: string, chapter: number): LocalHighlight[] {
    return read<LocalHighlight>(KEYS.highlights)
      .filter((h) => h.book === book && h.chapter === chapter)
      .sort((a, b) => a.verse - b.verse);
  },

  upsert(book: string, chapter: number, verse: number, color: string | null): LocalHighlight[] {
    const rows = read<LocalHighlight>(KEYS.highlights);
    const v = { book, chapter, verse };
    const existing = rows.find((h) => sameVerse(h, v));
    if (existing) existing.color = color;
    else
      rows.push({
        user_id: LOCAL_USER_ID,
        book,
        chapter,
        verse,
        color,
        created_at: new Date().toISOString(),
      });
    write(KEYS.highlights, rows);
    return [existing ?? rows[rows.length - 1]];
  },

  remove(book: string, chapter: number, verse: number) {
    const v = { book, chapter, verse };
    write(KEYS.highlights, read<LocalHighlight>(KEYS.highlights).filter((h) => !sameVerse(h, v)));
  },

  all(): LocalHighlight[] {
    return read<LocalHighlight>(KEYS.highlights);
  },
};
