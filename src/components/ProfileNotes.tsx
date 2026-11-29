// src/components/ProfileNotes.tsx
import { useState, useMemo,useEffect, useRef } from "react";
import { useNotes } from "../context/NotesContext";
import { useAuth } from "../context/AuthContext";
import type { Note } from "../lib/noteService";
import { TELUGU_BOOK_NAMES } from "../data/teluguBookNames";
import { BIBLE_META_WITH_VERSE_COUNTS } from "../data/bibleMetaWithVerseCounts";
import { saveAs } from "file-saver";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
} from "docx";
import toast from "react-hot-toast";
import {
  type IncomingVersePayload,
  type NoteVerseEntry,
  toVerseEntries,
  formatSelectionLabel,
  buildEntriesBlock,
} from "../lib/noteVerseFormat";


/* ---------------- Bible helpers ---------------- */

const BOOK_INDEX = new Map<string, number>();
BIBLE_META_WITH_VERSE_COUNTS.forEach((b, i) =>
  BOOK_INDEX.set(b.name, i)
);

function getTestament(book: string): "OLD" | "NEW" {
  const idx = BOOK_INDEX.get(book);
  return idx !== undefined && idx < 39 ? "OLD" : "NEW";
}
function sortBooksByBibleOrder(books: Record<string, any>) {
  return Object.keys(books).sort((a, b) => {
    const ia = BOOK_INDEX.get(a) ?? 999;
    const ib = BOOK_INDEX.get(b) ?? 999;
    return ia - ib;
  });
}

async function downloadTopicalNoteDocx(note: any) {
  const title = note.title || "Untitled Note";
  const body = note.body || "";
  const updated = note.updatedAt
    ? new Date(note.updatedAt).toLocaleString()
    : "";

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 720,     // 0.5 inch
              bottom: 720,
              left: 720,
              right: 720,
            },
          },
        },
        children: [
          /* ---------- TITLE ---------- */
          new Paragraph({
            spacing: { after: 300 },
            children: [
              new TextRun({
                text: title,
                bold: true,
                size: 32, // 16pt
              }),
            ],
          }),

          /* ---------- UPDATED TIME ---------- */
          ...(updated
            ? [
                new Paragraph({
                  spacing: { after: 300 },
                  children: [
                    new TextRun({
                      text: `Last Updated: ${updated}`,
                      italics: true,
                      size: 20, // 10pt
                    }),
                  ],
                }),
              ]
            : []),

          /* ---------- BODY ---------- */
          ...body.split("\n").map(
            (line) =>
              new Paragraph({
                spacing: {
                  after: 200,
                  line: 360, // 1.5 line spacing
                },
                children: [
                  new TextRun({
                    text: line || " ", // preserve blank lines
                    size: 24, // 12pt — ideal for mobile
                  }),
                ],
              })
          ),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, `${title.replace(/[^\w\d]+/g, "_")}.docx`);
}



function buildTopicalNoteText(note: any) {
  const title = note.title || "Untitled Note";
  const body = note.body || "";

  const updated =
    note.updatedAt
      ? new Date(note.updatedAt).toLocaleString()
      : "";

  return [
    `Title: ${title}`,
    updated ? `Last Updated: ${updated}` : "",
    "",
    "--------------------",
    "",
    body.trim(),
    "",
  ].join("\n");
}



function getDisplayBookName(book: string, language: "EN" | "TE") {
  return language === "TE"
    ? TELUGU_BOOK_NAMES[book] || book
    : book;
}

/* ------------------------------------------------ */

interface Props {
  userId: string;
  onClose: () => void;
  incomingVerse?: IncomingVersePayload;
}

export default function ProfileNotes({ userId, onClose ,incomingVerse}: Props) {
  const { language } = useAuth();

  const {
    notesByKey,
    topicalNotes,
    loading,
    deleteNote,
    createTopicalNote,
    updateTopicalNote,
    deleteTopicalNote,
    appendVersesToTopicalNote,
  } = useNotes();

  const [activeTab, setActiveTab] = useState<"verse" | "topical">("verse");

  /* -------- Filters (same as highlights) -------- */
  
  const [filterOpen, setFilterOpen] = useState(false);
  const [bookFilter, setBookFilter] = useState<string | null>(null);
  
  const filterRef = useRef<HTMLDivElement | null>(null);
  
  /* close filter on outside click */
  
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    }
  
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  /* ---------------- Verse notes ---------------- */

  const verseNotes = useMemo(() => Object.values(notesByKey), [notesByKey]);

  const groupedVerseNotes = useMemo(() => {
    const obj: {
      OLD: Record<string, Record<number, Note[]>>;
      NEW: Record<string, Record<number, Note[]>>;
    } = { OLD: {}, NEW: {} };

    for (const n of verseNotes) {

      if (bookFilter && n.book !== bookFilter) continue;
      const testament = getTestament(n.book);
      if (!obj[testament][n.book]) obj[testament][n.book] = {};
      if (!obj[testament][n.book][n.chapter])
        obj[testament][n.book][n.chapter] = [];
      obj[testament][n.book][n.chapter].push(n);
    }

    return obj;
  }, [verseNotes, bookFilter]);

  const goToVerseNote = (note: Note) => {
    window.location.hash = `#/${encodeURIComponent(
      note.book
    )}/${note.chapter}/${note.verse}`;
    onClose();
  };

  /* ---------------- Topical notes ---------------- */

  const [expandedTopicalId, setExpandedTopicalId] = useState<string | null>(null);

  // Verses waiting to be added to a note (set when "Add to Notes" is used).
  const [pendingEntries, setPendingEntries] = useState<NoteVerseEntry[] | null>(null);
  const [addingToId, setAddingToId] = useState<string | null>(null);
  const isAddingVerse = !!pendingEntries && pendingEntries.length > 0;
  const pendingLabel = useMemo(
    () => (pendingEntries ? formatSelectionLabel(pendingEntries) : ""),
    [pendingEntries]
  );

  const [editorMode, setEditorMode] =
    useState<"view" | "edit" | "create">("view");
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");

  const topicalArray = useMemo(
    () =>
      Object.values(topicalNotes || {}).sort(
        (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
      ),
    [topicalNotes]
  );
  const [expandedVerseKey, setExpandedVerseKey] = useState<string | null>(null);
  useEffect(() => {
    setExpandedVerseKey(null);
  }, [activeTab]);
  
  useEffect(() => {
    if (!incomingVerse) return;

    const entries = toVerseEntries(incomingVerse).filter(
      (e) => Number.isFinite(e.verse) && e.verse > 0
    );
    setActiveTab("topical");
    setEditorMode("view");
    setActiveNoteId(null);
    setPendingEntries(entries.length > 0 ? entries : null);
  }, [incomingVerse]);

  const addPendingToNote = async (noteId: string, noteTitle: string) => {
    if (!pendingEntries || addingToId) return;
    setAddingToId(noteId);
    try {
      await appendVersesToTopicalNote(noteId, pendingEntries);
      const count = pendingEntries.length;
      toast.success(
        `Added ${count > 1 ? `${count} verses` : pendingLabel} to "${noteTitle}"`
      );
      setPendingEntries(null);
      setExpandedTopicalId(noteId);
    } catch (err) {
      console.error("Add to note failed", err);
      toast.error("Couldn't add the verse. Please try again.");
    } finally {
      setAddingToId(null);
    }
  };
  
  const hasVerseResults =
  Object.keys(groupedVerseNotes.OLD).length > 0 ||
  Object.keys(groupedVerseNotes.NEW).length > 0;
  /* ---------------- UI ---------------- */

  return (
    <div
      className="fixed inset-0 bg-black/30 dark:bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center"
      onClick={() => {
        if (editorMode === "view") onClose();
      }}
    >
      <div
  className="
bg-white dark:bg-slate-900
text-slate-900 dark:text-slate-100
    border border-gray-200 dark:border-slate-700
    w-[92vw] sm:w-[90vw] md:w-full
    max-w-md md:max-w-2xl
    max-h-[85vh]
    rounded-xl
    shadow-2xl
    overflow-hidden
    flex flex-col
    relative
  "
  onClick={(e) => e.stopPropagation()}
>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900">

<h2 className="text-lg font-semibold">My Notes</h2>

<div className="flex items-center gap-3">

{/* FILTER BUTTON (same UI as highlights) */}

<div ref={filterRef} className="relative">

<button
onClick={() => setFilterOpen(v => !v)}
className={`
flex items-center gap-2
px-3 py-1.5 text-sm font-medium
rounded-lg border transition
${
filterOpen
? "bg-blue-600 text-white border-blue-600"
: "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700"
}
`}
>
⚙ Filters
</button>

{filterOpen && (
<div
className="
absolute right-0 mt-3
w-72
p-5
rounded-2xl
border border-slate-200 dark:border-slate-700
bg-white dark:bg-slate-900
shadow-xl
space-y-5
z-50
"
>

{/* BOOK FILTER */}

<div>

<label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
Book
</label>

<div className="relative mt-1">

<select
value={bookFilter ?? ""}
onChange={(e) => setBookFilter(e.target.value || null)}
className="
appearance-none
w-full
px-3 py-2.5
pr-9
text-sm
rounded-xl
border border-slate-300 dark:border-slate-600
bg-white dark:bg-slate-900
focus:ring-2 focus:ring-blue-500
"
>

<option value="">All Books</option>

{BIBLE_META_WITH_VERSE_COUNTS.map((b) => (
<option key={b.name} value={b.name}>
{language === "TE"
? TELUGU_BOOK_NAMES[b.name] || b.name
: b.name}
</option>
))}

</select>

<div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
<svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
<path d="M5 7l5 6 5-6H5z" />
</svg>
</div>

</div>

</div>

{/* CLEAR FILTER */}

<button
onClick={() => setBookFilter(null)}
className="
text-xs font-semibold
px-3 py-1.5
rounded-lg
border border-slate-300 dark:border-slate-600
"
>
Clear Filters
</button>

</div>
)}

</div>

<button
  onClick={() => {
    if (editorMode !== "view") {
      setEditorMode("view");
      setActiveNoteId(null);
      return;
    }

    onClose();
  }}
>
  Close
</button>

</div>

</div>

        {/* Tabs */}
        <div className="flex border-b">
          <button
            className={`flex-1 py-2 ${
              activeTab === "verse" ? "bg-gray-200 dark:bg-slate-800" : ""
            }`}
            onClick={() => {
              if (editorMode === "view") setActiveTab("verse");
            }}
          >
            Verse Notes
          </button>
          <button
            className={`flex-1 py-2 ${
              activeTab === "topical" ? "bg-gray-200 dark:bg-slate-800" : ""
            }`}
            onClick={() => {
              if (editorMode === "view") setActiveTab("topical");
            }}
          >
            My Notes
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden">
          {/* ================= VERSE NOTES ================= */}
          {activeTab === "verse" && !loading && (
  <>
    {(["OLD", "NEW"] as const).map((testament) => {
      const books = groupedVerseNotes[testament];

      if (!books || Object.keys(books).length === 0) return null;

      return (
        <div key={testament} className="px-4 py-6">
          <div className="mb-4 px-3 py-2 bg-gray-100 dark:bg-slate-800/60 border-l-4 border-indigo-500 text-xs font-bold uppercase">
            {language === "TE"
              ? testament === "OLD"
                ? "పాత నిబంధన"
                : "క్రొత్త నిబంధన"
              : testament === "OLD"
              ? "Old Testament"
              : "New Testament"}
          </div>

          {sortBooksByBibleOrder(books).map((book) => (
            <div key={book} className="mb-5">
              <h3 className="text-lg font-semibold">
                {getDisplayBookName(book, language)}
              </h3>

              {Object.keys(books[book])
                .sort((a, b) => Number(a) - Number(b))
                .map((chapter) => (
                  <div key={chapter} className="ml-4 mt-2">
                    <div className="text-sm opacity-70">
                      {language === "TE" ? "అధ్యాయం" : "Chapter"} {chapter}
                    </div>

                    {books[book][Number(chapter)].map((note) => {
                      const key = `${note.book}-${note.chapter}-${note.verse}-${note.id}`;
                      const isOpen = expandedVerseKey === key;

                      return (
                        <div
                          key={note.id}
                          className="rounded-xl p-3 mt-2 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 shadow-sm hover:shadow-md transition"
                        >
                          <div
                            className="flex items-center justify-between cursor-pointer"
                            onClick={() =>
                              setExpandedVerseKey(isOpen ? null : key)
                            }
                          >
                            <div className="text-sm font-medium">
                              {chapter}:{note.verse}
                              <span className="ml-2 text-xs text-gray-400">
                                {note.content?.slice(0, 40)}
                                {note.content && note.content.length > 40
                                  ? "…"
                                  : ""}
                              </span>
                            </div>

                            <div className="text-xs text-gray-400">
                              {isOpen ? "Hide" : "View"}
                            </div>
                          </div>

                          {isOpen && (
                            <div className="mt-2 space-y-3">
                              <p className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                                {note.content || "(empty)"}
                              </p>

                              <div className="flex items-center gap-3 text-sm">
                                <button
                                  className="text-blue-600 hover:underline"
                                  onClick={() => goToVerseNote(note)}
                                >
                                  Go to verse
                                </button>

                                <button
                                  className="text-red-600 hover:underline ml-auto"
                                  onClick={() => {
                                    if (window.confirm("Delete this note?")) {
                                      deleteNote(note.id);
                                      setExpandedVerseKey(null);
                                    }
                                  }}
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
            </div>
          ))}
        </div>
      );
    })}

    {!hasVerseResults && (
      <div className="flex items-center justify-center py-24 text-gray-400 text-sm">
        {bookFilter
          ? `No notes found in ${getDisplayBookName(bookFilter, language)}`
          : "No verse notes yet"}
      </div>
    )}
  </>
)}

{activeTab === "topical" && editorMode === "view" && (
  <>
    {isAddingVerse && (
      <div
        className="
          mx-4 mt-4 mb-2 px-3 py-2
          rounded-md
          bg-blue-50 dark:bg-slate-800
          text-xs
          text-blue-700 dark:text-blue-300
          flex items-start gap-2
        "
      >
        <div className="flex-1 min-w-0">
          Tap a note to add
          <strong className="ml-1">{pendingLabel}</strong>
          {pendingEntries!.length > 1 && (
            <span className="ml-1">({pendingEntries!.length} verses)</span>
          )}
          <span className="block mt-0.5 opacity-80">
            or tap + New Note to start a new one.
          </span>
        </div>
        <button
          className="shrink-0 font-semibold hover:underline"
          onClick={() => setPendingEntries(null)}
        >
          Cancel
        </button>
      </div>
    )}

<div className="p-3 sm:p-4 grid gap-3 sm:gap-4">

      {topicalArray.length === 0 && (
        <div className="text-center text-gray-400 py-12">
          No notes yet. Tap + to create one.
        </div>
      )}

{topicalArray.map((note) => (
  <div
    key={note.id}
    className={`
      w-full p-3 rounded-lg border
      hover:bg-gray-100 dark:hover:bg-slate-800
      text-slate-900 dark:text-slate-100
      ${isAddingVerse ? "border-blue-300 dark:border-blue-700 cursor-pointer" : ""}
      ${addingToId === note.id ? "opacity-60 pointer-events-none" : ""}
    `}
  >
<div className="flex items-start gap-3 w-full">

<div
  className="flex-1 min-w-0 cursor-pointer"
  onClick={async () => {
    // MODE 1: Adding verses to an existing note
    if (isAddingVerse) {
      await addPendingToNote(note.id, note.title);
      return;
    }

    // MODE 2: Normal note open/edit
    setExpandedTopicalId(
      expandedTopicalId === note.id ? null : note.id
    );
    
  }}
>

        <div className="font-semibold flex items-center gap-2">
          <span className="truncate">{note.title}</span>
          {addingToId === note.id && (
            <span className="text-xs font-normal text-blue-600">Adding…</span>
          )}
        </div>
        <div className="text-sm text-gray-600 dark:text-gray-300 mt-1 whitespace-pre-wrap">
  {expandedTopicalId === note.id
    ? note.body || "(empty)"
    : note.body?.slice(0, 80)}
</div>
{expandedTopicalId === note.id && (
  <div className="mt-3 flex items-center gap-4 text-sm">
    <button
      className="text-blue-600 hover:underline"
      onClick={() => {
        setActiveNoteId(note.id);
        setDraftTitle(note.title || "");
        setDraftBody(note.body || "");
        setEditorMode("edit");
      }}
    >
      Edit
    </button>
  </div>
)}


      </div>

      {/* Download button */}
      <button
        className="
          text-gray-500 hover:text-blue-600
          text-sm px-2
        "
        title="Download note"
        onClick={() => {
          downloadTopicalNoteDocx(note);
        }}        
      >
        <i className="fas fa-download" />
      </button>
    </div>
  </div>
))}


    </div>
  </>
)}



          {/* ================= TOPICAL NOTES (EDITOR) ================= */}
          {activeTab === "topical" && editorMode !== "view" && (
              <div className="p-4 flex flex-col h-[70vh]">
              <div className="text-xs text-gray-400 uppercase tracking-wide mb-2">
  {editorMode === "create" ? "New Note" : "Edit Note"}
</div>

              <input
                className="text-xl font-bold mb-3 bg-transparent border-b outline-none"
                placeholder="Title"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
              />

              <textarea
  className="
    flex-1
    min-h-[200px]
    resize-none
    bg-transparent
    outline-none
    text-base
    leading-relaxed
  "

                placeholder="Write your note..."
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
              />

<div className="mt-4 flex items-center gap-2">
  <button
    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-2 rounded transition"
    onClick={async () => {
      if (!draftTitle.trim()) return;

      if (editorMode === "create") {
        await createTopicalNote(draftTitle.trim(), draftBody);
        setPendingEntries(null); // verses were included in the new note
      } else if (activeNoteId) {
        await updateTopicalNote(activeNoteId, draftTitle.trim(), draftBody);
      }

      setEditorMode("view");
      setActiveNoteId(null);
    }}
  >
    Save
  </button>

  <button
    className="px-4 py-2 border rounded text-gray-600 hover:text-gray-900 transition"
    onClick={() => {
      setEditorMode("view");
      setActiveNoteId(null);
    }}
  >
    Cancel
  </button>

  {editorMode === "edit" && activeNoteId && (
    <button
      className="px-4 py-2 text-red-600 hover:bg-red-50 rounded transition ml-auto"
      onClick={async () => {
        if (window.confirm("Delete this note?")) {
          await deleteTopicalNote(activeNoteId);
          setEditorMode("view");
          setActiveNoteId(null);
        }
      }}
    >
      Delete
    </button>
  )}
</div>

            </div>
          )}
        </div>

        {/* Floating Add Button */}
        {/* Floating Add Button */}
{activeTab === "topical" && editorMode === "view" && (
  <button
  onClick={() => {
    if (isAddingVerse) {
      setDraftTitle(pendingLabel);
      setDraftBody(buildEntriesBlock(pendingEntries!, 1));
    } else {
      setDraftTitle("");
      setDraftBody("");
    }

    setEditorMode("create");
  }}
  
    className="
      absolute bottom-6 right-6
      flex items-center gap-2
      px-5 py-3
      rounded-full
      bg-gradient-to-r from-blue-600 to-indigo-600
      text-white text-sm font-semibold
      shadow-lg
      hover:shadow-xl
      hover:scale-[1.03]
      active:scale-95
      transition-all
      z-50
    "
    aria-label="Create note"
  >
    <span className="text-xl leading-none">＋</span>
    <span className="hidden sm:inline">New Note</span>
  </button>
)}

      </div>
    </div>
  );
}
