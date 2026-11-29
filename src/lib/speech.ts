// Shared text-to-speech and speech-recognition helpers.
//
// Primary voice: the /api/tts server function (Sarvam).
// Fallback, used automatically when the server call fails (no internet,
// bad/expired key, quota):
//   - website: the browser's built-in speechSynthesis
//   - Android app: the phone's own text-to-speech engine (works offline),
//     because Android's WebView has no speechSynthesis.
// Voice input: the browser's SpeechRecognition on the web, the phone's
// speech recognizer in the Android app (same interface, see below).

import { apiUrl, isNativeApp } from "./platform";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import { SpeechRecognition as NativeSpeech } from "@capacitor-community/speech-recognition";

export type SpeechLang = "EN" | "TE";

export const isTeluguText = (text: string) => /[ఀ-౿]/.test(text);

/** Pick the language from the text itself when it is clearly Telugu. */
export const langForText = (text: string, preferred: SpeechLang): SpeechLang =>
  isTeluguText(text) ? "TE" : preferred;

/* ------------------------------------------------------------------ */
/* Server TTS                                                          */
/* ------------------------------------------------------------------ */

// After a server failure, skip it for a while so each verse doesn't wait
// for a request that is going to fail anyway.
const SERVER_RETRY_AFTER_MS = isNativeApp ? 5 * 60_000 : 60_000;
let serverDownUntil = 0;

export const isServerTtsDown = () => Date.now() < serverDownUntil;

export async function fetchServerTts(
  text: string,
  lang: SpeechLang,
  signal?: AbortSignal
): Promise<Blob> {
  if (isServerTtsDown()) throw new Error("TTS server unavailable");

  try {
    const res = await fetch(apiUrl("/api/tts"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, lang }),
      signal,
    });
    if (!res.ok) throw new Error(`TTS failed: ${res.status}`);

    const blob = await res.blob();
    if (blob.size < 100) throw new Error("Empty audio");
    return blob;
  } catch (err) {
    if ((err as Error)?.name !== "AbortError") {
      serverDownUntil = Date.now() + SERVER_RETRY_AFTER_MS;
      console.warn("[tts] server voice unavailable, using browser voice", err);
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Browser speechSynthesis fallback                                    */
/* ------------------------------------------------------------------ */

export const NO_TELUGU_VOICE = "NO_TELUGU_VOICE";

/** User-facing message for a failed read-aloud. */
export function describeTtsError(err: unknown, uiLang: SpeechLang): string {
  const te = uiLang === "TE";
  if (String((err as Error)?.message) === NO_TELUGU_VOICE) {
    return te
      ? "తెలుగు వాయిస్ ప్రస్తుతం అందుబాటులో లేదు. మీ పరికరంలో తెలుగు వాయిస్ ఇన్‌స్టాల్ చేయండి లేదా కొంతసేపటి తర్వాత ప్రయత్నించండి."
      : "Telugu voice isn't available right now. Install a Telugu voice in your device's speech settings, or try again later.";
  }
  return te ? "చదవడం సాధ్యం కాలేదు. మళ్ళీ ప్రయత్నించండి." : "Couldn't read aloud. Please try again.";
}

export const hasBrowserTts = () =>
  isNativeApp || (typeof window !== "undefined" && "speechSynthesis" in window);

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!hasBrowserTts()) return Promise.resolve([]);
  if (voicesReady) return voicesReady;

  voicesReady = new Promise((resolve) => {
    const now = speechSynthesis.getVoices();
    if (now.length) return resolve(now);

    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500); // some browsers never fire voiceschanged
  });
  return voicesReady;
}

async function pickVoice(lang: SpeechLang) {
  const voices = await loadVoices();
  const prefs = lang === "TE" ? ["te-IN", "te"] : ["en-IN", "en-GB", "en-US", "en"];
  for (const p of prefs) {
    const v = voices.find((x) => x.lang?.toLowerCase().startsWith(p.toLowerCase()));
    if (v) return v;
  }
  return null;
}

/** Chrome cuts off long utterances, so speak in sentence-sized pieces. */
function splitForSpeech(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?।]+[.!?।]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      out.push(cur.trim());
      cur = "";
    }
    if (s.length > max) {
      // very long sentence: split on commas / spaces
      for (const w of s.split(/(?<=,)\s+|\s+/)) {
        if ((cur + " " + w).length > max && cur) {
          out.push(cur.trim());
          cur = "";
        }
        cur += (cur ? " " : "") + w;
      }
    } else {
      cur += s;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export interface BrowserSpeechHandle {
  done: Promise<void>;
  cancel: () => void;
  pause: () => void;
  resume: () => void;
}

/**
 * Speak with the browser voice. `onProgress(charsSpoken, totalChars)` lets the
 * caller drive a progress bar.
 */
export function speakWithBrowser(
  text: string,
  lang: SpeechLang,
  opts: { rate?: number; onProgress?: (p: number, total: number) => void } = {}
): BrowserSpeechHandle {
  if (isNativeApp) return speakWithDevice(text, lang, opts);

  let cancelled = false;
  let settle: (() => void) | null = null;

  const done = new Promise<void>(async (resolve, reject) => {
    settle = resolve;
    if (!hasBrowserTts()) return reject(new Error("No speech synthesis"));

    speechSynthesis.cancel();
    const voices = await loadVoices();
    if (!voices.length) {
      // e.g. Android WebView / some embedded browsers: API exists, no voices
      return reject(new Error("No speech voices installed"));
    }
    const voice = await pickVoice(lang);
    if (!voice && lang === "TE") {
      // An English voice can't read Telugu script (silent / garbled)
      return reject(new Error(NO_TELUGU_VOICE));
    }
    const pieces = splitForSpeech(text);
    let offset = 0;

    for (const piece of pieces) {
      if (cancelled) return resolve();

      await new Promise<void>((res, rej) => {
        const u = new SpeechSynthesisUtterance(piece);
        u.lang = voice?.lang || (lang === "TE" ? "te-IN" : "en-IN");
        if (voice) u.voice = voice;
        u.rate = opts.rate ?? 0.95;
        // If speech never starts (broken engine), fail instead of hanging
        const startTimer = setTimeout(() => {
          speechSynthesis.cancel();
          rej("speech did not start");
        }, 5000);
        u.onstart = () => clearTimeout(startTimer);
        u.onboundary = (e) => opts.onProgress?.(offset + e.charIndex, text.length);
        u.onend = () => {
          clearTimeout(startTimer);
          res();
        };
        u.onerror = (e) => {
          clearTimeout(startTimer);
          if (e.error === "interrupted" || e.error === "canceled") res();
          else rej(e.error);
        };
        speechSynthesis.speak(u);
      }).catch((e) => {
        cancelled = true;
        reject(new Error(String(e)));
      });

      offset += piece.length + 1;
      opts.onProgress?.(Math.min(offset, text.length), text.length);
    }
    resolve();
  });

  return {
    done,
    cancel: () => {
      cancelled = true;
      if (hasBrowserTts()) speechSynthesis.cancel();
      settle?.();
    },
    pause: () => hasBrowserTts() && speechSynthesis.pause(),
    resume: () => hasBrowserTts() && speechSynthesis.resume(),
  };
}

/* ------------------------------------------------------------------ */
/* Android: the phone's own text-to-speech engine                      */
/* ------------------------------------------------------------------ */

const nativeLang = (lang: SpeechLang) => (lang === "TE" ? "te-IN" : "en-IN");
const nativeLangSupport = new Map<SpeechLang, Promise<boolean>>();

function deviceSupports(lang: SpeechLang): Promise<boolean> {
  let p = nativeLangSupport.get(lang);
  if (!p) {
    p = TextToSpeech.isLanguageSupported({ lang: nativeLang(lang) })
      .then((r) => r.supported)
      .catch(() => lang === "EN");
    nativeLangSupport.set(lang, p);
  }
  return p;
}

function speakWithDevice(
  text: string,
  lang: SpeechLang,
  opts: { rate?: number; onProgress?: (p: number, total: number) => void } = {}
): BrowserSpeechHandle {
  let cancelled = false;
  let paused = false;
  let settle: (() => void) | null = null;
  let current = 0; // piece being spoken (resume restarts it)
  let wake: (() => void) | null = null;
  // The plugin never settles speak() when speech is stopped part-way, so
  // pause/cancel release the wait through this instead.
  let interrupt: (() => void) | null = null;

  const pieces = splitForSpeech(text, 1000);

  const done = new Promise<void>(async (resolve, reject) => {
    settle = resolve;

    if (!(await deviceSupports(lang))) {
      return reject(new Error(lang === "TE" ? NO_TELUGU_VOICE : "No speech voice on this device"));
    }

    let offset = 0;
    while (current < pieces.length) {
      if (cancelled) return resolve();
      if (paused) {
        await new Promise<void>((r) => (wake = r));
        continue;
      }
      const piece = pieces[current];
      try {
        const stopped = new Promise<void>((r) => (interrupt = r));
        await Promise.race([
          TextToSpeech.speak({
            text: piece,
            lang: nativeLang(lang),
            rate: opts.rate ?? 0.95,
            pitch: 1,
            volume: 1,
            category: "playback",
          }),
          stopped,
        ]);
        interrupt = null;
      } catch (err) {
        if (cancelled || paused) continue; // stopped on purpose
        return reject(err instanceof Error ? err : new Error(String(err)));
      }
      if (cancelled) return resolve();
      if (paused) continue; // stopped by pause: replay this piece on resume
      offset += piece.length + 1;
      opts.onProgress?.(Math.min(offset, text.length), text.length);
      current++;
    }
    resolve();
  });

  return {
    done,
    cancel: () => {
      cancelled = true;
      wake?.();
      interrupt?.();
      TextToSpeech.stop().catch(() => {});
      settle?.();
    },
    // Android TTS can't pause mid-sentence: stop now, replay this piece on resume
    pause: () => {
      paused = true;
      interrupt?.();
      TextToSpeech.stop().catch(() => {});
    },
    resume: () => {
      paused = false;
      wake?.();
      wake = null;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Speech recognition (STT)                                            */
/* ------------------------------------------------------------------ */

export const getSpeechRecognition = (): any => {
  if (typeof window === "undefined") return null;
  if (isNativeApp) return NativeRecognition;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
};

/**
 * The phone's speech recognizer behind the browser SpeechRecognition
 * interface (start/stop/abort + onstart/onresult/onerror/onend), so the
 * chatbot code is the same on web and Android.
 */
class NativeRecognition {
  lang = "en-IN";
  continuous = false;
  interimResults = true;
  maxAlternatives = 1;

  onstart: (() => void) | null = null;
  onresult: ((e: any) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;

  private aborted = false;
  private active = false;
  private lastText = "";
  private handles: Array<{ remove: () => Promise<void> }> = [];
  private timers: ReturnType<typeof setTimeout>[] = [];

  private emit(text: string, isFinal: boolean) {
    const alt = Object.assign([{ transcript: text, confidence: 1 }], { isFinal });
    this.onresult?.({ resultIndex: 0, results: [alt] });
  }

  private finish() {
    if (!this.active) return;
    this.active = false;
    this.timers.splice(0).forEach(clearTimeout);
    for (const h of this.handles.splice(0)) h.remove().catch(() => {});
    if (!this.aborted && this.lastText) this.emit(this.lastText, true);
    this.onend?.();
  }

  async start() {
    if (this.active) throw new Error("already started");
    this.active = true;
    this.aborted = false;
    this.lastText = "";

    try {
      const { available } = await NativeSpeech.available();
      if (!available) {
        this.onerror?.({ error: "unsupported" });
        return this.finish();
      }

      let perm = await NativeSpeech.checkPermissions();
      if (perm.speechRecognition !== "granted") {
        perm = await NativeSpeech.requestPermissions();
      }
      if (perm.speechRecognition !== "granted") {
        this.onerror?.({ error: "not-allowed" });
        return this.finish();
      }

      this.handles.push(
        await NativeSpeech.addListener("partialResults", (d) => {
          const text = d.matches?.[0] ?? "";
          if (!text || !this.active) return;
          this.lastText = text;
          this.emit(text, false);
        })
      );
      this.handles.push(
        await NativeSpeech.addListener("listeningState", (d) => {
          // Android sends the final (corrected) text just after "stopped"
          if (d.status === "stopped") this.timers.push(setTimeout(() => this.finish(), 900));
        })
      );

      // With live results the plugin can't report later errors (e.g. silence),
      // so don't wait forever: no words in 8 s → "didn't hear", 30 s max overall.
      this.timers.push(
        setTimeout(() => {
          if (this.active && !this.lastText) {
            this.onerror?.({ error: "no-speech" });
            NativeSpeech.stop().catch(() => {});
            this.finish();
          }
        }, 8000),
        setTimeout(() => {
          if (this.active) {
            NativeSpeech.stop().catch(() => {});
            this.timers.push(setTimeout(() => this.finish(), 900));
          }
        }, 30000)
      );

      this.onstart?.();
      const res = await NativeSpeech.start({
        language: this.lang,
        maxResults: 1,
        partialResults: true,
        popup: false,
      });
      if (res?.matches?.[0]) this.lastText = res.matches[0];
    } catch (err) {
      const msg = String((err as Error)?.message || err).toLowerCase();
      if (this.active && !this.aborted) {
        this.onerror?.({
          error: /no match|no speech|timeout/.test(msg)
            ? "no-speech"
            : /permission|denied/.test(msg)
            ? "not-allowed"
            : /network/.test(msg)
            ? "network"
            : /language/.test(msg)
            ? "language-not-supported"
            : "unknown",
        });
      }
      this.finish();
    }
  }

  stop() {
    NativeSpeech.stop().catch(() => {});
    // listeningState "stopped" normally follows; make sure we end either way
    setTimeout(() => this.finish(), 1200);
  }

  abort() {
    this.aborted = true;
    this.stop();
  }
}

export function describeSttError(code: string, lang: SpeechLang): string {
  const te = lang === "TE";
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return te
        ? "మైక్రోఫోన్ అనుమతి లేదు. బ్రౌజర్ సెట్టింగ్స్‌లో అనుమతించండి."
        : "Microphone access is blocked. Allow it in your browser settings.";
    case "no-speech":
      return te ? "ఏమీ వినిపించలేదు. మళ్ళీ ప్రయత్నించండి." : "Didn't hear anything. Try again.";
    case "audio-capture":
      return te ? "మైక్రోఫోన్ కనబడలేదు." : "No microphone found.";
    case "network":
      return te ? "నెట్‌వర్క్ లోపం. మళ్ళీ ప్రయత్నించండి." : "Network error during voice input. Try again.";
    case "language-not-supported":
      return te
        ? "ఈ బ్రౌజర్ తెలుగు వాయిస్ ఇన్‌పుట్‌కు మద్దతు ఇవ్వదు."
        : "Voice input isn't available for this language in this browser.";
    case "unsupported":
      return te
        ? "ఈ బ్రౌజర్‌లో వాయిస్ ఇన్‌పుట్ అందుబాటులో లేదు. Chrome లేదా Edge ఉపయోగించండి."
        : "Voice input isn't supported in this browser. Try Chrome or Edge.";
    default:
      return te ? "వాయిస్ ఇన్‌పుట్ విఫలమైంది." : "Voice input failed. Try again.";
  }
}
