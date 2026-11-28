import { NextResponse } from "next/server";
import { STAGES } from "@/lib/stages";
import { STORIES } from "@/lib/stories";

// Document / slide analysis (multimodal) can take longer than a normal chat reply.
export const maxDuration = 60;

type Turn = { role: "ai" | "user"; text: string };
type NextHint = { keywords: { word: string; meaning_th: string }[]; example_sentence: string };
type RawResult = {
  is_acceptable: boolean; feedback_th: string; better_alternative: string;
  ai_reply: string; is_stage_cleared: boolean; next_hint?: unknown;
};
type Result = Omit<RawResult, "next_hint"> & { next_hint: NextHint | null };
type VocabSynonym = { word: string; note_th: string };
type VocabQuiz = {
  target_word: string; phonetic: string; meaning_th: string; scenario_context_th: string;
  sentence_with_blank: string; full_sentence: string; choices: string[];
  explanation_th: string; synonyms: VocabSynonym[];
};
type StoryResult = {
  ai_reply: string; ai_reply_th: string; natural_phrase: string; feedback_th: string; is_story_completed: boolean;
};
type CueCard = {
  step: number; section_name: string; signpost_phrase: string; key_points: string[];
  stuck_starter: string; stuck_starter_th: string;
  /** Smooth line that leads into the next slide (used by the slide-deck speaking guide). */
  transition_phrase?: string;
};
/** A visual keynote slide paired 1-to-1 with a cue card. */
type Slide = { headline: string; points: string[]; callout?: { value: string; label: string } };
type InlineData = { mimeType: string; data: string };
type QaQuestion = { question: string; question_th: string; framework_th: string };
type PresentSetup = {
  title: string; audience_role: string; slides: Slide[]; cue_cards: CueCard[]; qa_questions: QaQuestion[];
};
type PresentEval = {
  executive_rewrite: string; structure_feedback_th: string; missed_points_th: string[]; qa_feedback_th: string;
  upgraded_phrases: { original: string; upgraded: string; note_th: string }[];
};
type TutorAnswer = { answer_th: string; alternatives: { en: string; th: string }[] };
type Provider = { name: string; url: string; key: string; model: string; kind: "openai" | "gemini" };

class ProviderError extends Error {
  constructor(public status: number, message: string, public retryAfterMs?: number) { super(message); }
}

/**
 * Provider chain (only providers with a key in .env.local are used, tried in this order):
 *   1. Groq   (GROQ_API_KEY)       primary. llama-3.3-70b-versatile for every text / JSON task; the Llama 4 Scout vision
 *                                  model only when slide images are really needed (it accepts at most 5 images per request).
 *   2. Gemini (GEMINI_API_KEY)     automatic fallback: gemini-2.5-flash, then gemini-3.5-flash-lite.
 *   3. OpenRouter (OPENROUTER_API_KEY) optional last resort (text only).
 * A temporary 429 / 502 / 503 / 504 is retried once after a short wait; anything else (or a second failure)
 * falls through to the next model / provider.
 * Override with GROQ_MODEL / GROQ_VISION_MODEL / GEMINI_MODEL / OPENROUTER_MODEL (comma-separated lists are fine).
 */
const GROQ_MODELS = ["llama-3.3-70b-versatile"];
const GROQ_VISION_DEFAULT = "meta-llama/llama-4-scout-17b-16e-instruct";
const GROQ_MAX_IMAGES = 5; // Groq vision limit: at most 5 images per request
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-3.5-flash-lite"];
const OPENROUTER_MODELS = ["meta-llama/llama-3.3-70b-instruct:free", "openai/gpt-oss-20b:free"];

const parseList = (v: string | undefined, fb: string[]) =>
  v ? v.split(",").map((m) => m.trim()).filter(Boolean) : fb;

function getProviders(): Provider[] {
  const list: Provider[] = [];
  const groq = process.env.GROQ_API_KEY;
  if (groq) {
    for (const model of parseList(process.env.GROQ_MODEL, GROQ_MODELS)) {
      list.push({ name: `Groq/${model}`, key: groq, model, kind: "openai", url: "https://api.groq.com/openai/v1/chat/completions" });
    }
  }
  const gem = process.env.GEMINI_API_KEY;
  if (gem) {
    for (const model of parseList(process.env.GEMINI_MODEL, GEMINI_MODELS)) {
      list.push({
        name: `Gemini/${model}`, key: gem, model, kind: "gemini",
        url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      });
    }
  }
  const or = process.env.OPENROUTER_API_KEY;
  if (or) {
    for (const model of parseList(process.env.OPENROUTER_MODEL, OPENROUTER_MODELS)) {
      list.push({ name: `OpenRouter/${model}`, key: or, model, kind: "openai", url: "https://openrouter.ai/api/v1/chat/completions" });
    }
  }
  return list;
}

/** JSON.parse that also tolerates a ```json fenced reply. */
const parseJson = (raw: string): unknown =>
  JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));

function isResult(d: unknown): d is RawResult {
  if (typeof d !== "object" || d === null) return false;
  const r = d as Record<string, unknown>;
  return typeof r.is_acceptable === "boolean" && typeof r.feedback_th === "string" &&
    typeof r.better_alternative === "string" && typeof r.ai_reply === "string" &&
    typeof r.is_stage_cleared === "boolean";
}

/** Validates the optional next_hint object; returns null when it is missing or malformed (never fails the request). */
function cleanHint(h: unknown): NextHint | null {
  if (typeof h !== "object" || h === null) return null;
  const r = h as Record<string, unknown>;
  if (typeof r.example_sentence !== "string" || !r.example_sentence.trim() || !Array.isArray(r.keywords)) return null;
  const keywords: NextHint["keywords"] = [];
  for (const k of r.keywords) {
    if (typeof k !== "object" || k === null) continue;
    const o = k as Record<string, unknown>;
    if (typeof o.word === "string" && o.word.trim() && typeof o.meaning_th === "string") {
      keywords.push({ word: o.word.trim(), meaning_th: o.meaning_th.trim() });
    }
  }
  if (keywords.length === 0) return null;
  return { keywords: keywords.slice(0, 4), example_sentence: r.example_sentence.trim() };
}

function isStoryResult(d: unknown): d is StoryResult {
  if (typeof d !== "object" || d === null) return false;
  const r = d as Record<string, unknown>;
  return typeof r.ai_reply === "string" && r.ai_reply.trim() !== "" && typeof r.ai_reply_th === "string" &&
    typeof r.natural_phrase === "string" && typeof r.feedback_th === "string" && typeof r.is_story_completed === "boolean";
}

const reqStr = (r: Record<string, unknown>, k: string): string => {
  const v = r[k];
  if (typeof v !== "string" || !v.trim()) throw new SyntaxError(`Missing field: ${k}`);
  return v.trim();
};
const strList = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()).slice(0, max) : [];

/** Derives a simple visual slide from a cue card (fallback when the model returns no usable slide). */
function slideFromCard(c: CueCard): Slide {
  const headline = c.section_name.replace(/^\s*(?:slide\s*)?\d+\s*[.:)-]\s*/i, "").trim() || c.section_name;
  return { headline, points: c.key_points.slice(0, 3) };
}

function normalizeSlide(raw: unknown, card: CueCard): Slide {
  const fb = slideFromCard(card);
  if (typeof raw !== "object" || raw === null) return fb;
  const o = raw as Record<string, unknown>;
  const points = strList(o.points, 3).map((x) => x.slice(0, 140));
  const slide: Slide = {
    headline: typeof o.headline === "string" && o.headline.trim() ? o.headline.trim().slice(0, 120) : fb.headline,
    points: points.length ? points : fb.points,
  };
  const c = o.callout;
  if (typeof c === "object" && c !== null) {
    const co = c as Record<string, unknown>;
    if (typeof co.value === "string" && co.value.trim() && typeof co.label === "string") {
      slide.callout = { value: co.value.trim().slice(0, 24), label: co.label.trim().slice(0, 80) };
    }
  }
  return slide;
}

/**
 * Validates / repairs the presentation blueprint: cue cards renumbered 1..n, one visual slide per cue card (1-to-1),
 * and 3-4 Q&A questions. `min` / `max` set how many cue cards (= slides) are accepted.
 */
function normalizePresentSetup(d: unknown, opts: { min: number; max: number } = { min: 3, max: 4 }): PresentSetup {
  if (typeof d !== "object" || d === null) throw new SyntaxError("Blueprint is not an object");
  const r = d as Record<string, unknown>;
  const cards: CueCard[] = [];
  const rawSlides: unknown[] = [];
  const srcSlides = Array.isArray(r.slides) ? r.slides : [];
  const srcCards = Array.isArray(r.cue_cards) ? r.cue_cards : [];
  for (let i = 0; i < srcCards.length; i++) {
    const c = srcCards[i];
    if (typeof c !== "object" || c === null) continue;
    const o = c as Record<string, unknown>;
    const points = strList(o.key_points, 3);
    if (typeof o.section_name !== "string" || typeof o.signpost_phrase !== "string" || points.length === 0) continue;
    cards.push({
      step: cards.length + 1,
      section_name: o.section_name.trim(),
      signpost_phrase: o.signpost_phrase.trim(),
      key_points: points,
      stuck_starter: typeof o.stuck_starter === "string" ? o.stuck_starter.trim() : "",
      stuck_starter_th: typeof o.stuck_starter_th === "string" ? o.stuck_starter_th.trim() : "",
      ...(typeof o.transition_phrase === "string" && o.transition_phrase.trim() ? { transition_phrase: o.transition_phrase.trim() } : {}),
    });
    rawSlides.push(srcSlides[i]);
    if (cards.length === opts.max) break;
  }
  if (cards.length < opts.min) throw new SyntaxError("Not enough cue cards");
  const slides = cards.map((c, i) => normalizeSlide(rawSlides[i], c));

  // 3-4 follow-up Q&A questions
  const qa: QaQuestion[] = [];
  for (const q of Array.isArray(r.qa_questions) ? r.qa_questions : []) {
    if (typeof q !== "object" || q === null) continue;
    const o = q as Record<string, unknown>;
    if (typeof o.question !== "string" || !o.question.trim()) continue;
    qa.push({
      question: o.question.trim(),
      question_th: typeof o.question_th === "string" ? o.question_th.trim() : "",
      framework_th: typeof o.framework_th === "string" ? o.framework_th.trim() : "",
    });
    if (qa.length === 4) break;
  }
  if (qa.length < 3) throw new SyntaxError("Not enough Q&A questions");
  return {
    title: reqStr(r, "title"),
    audience_role: typeof r.audience_role === "string" ? r.audience_role.trim() : "",
    slides,
    cue_cards: cards,
    qa_questions: qa,
  };
}

/** Validates the executive evaluation. */
function normalizePresentEval(d: unknown): PresentEval {
  if (typeof d !== "object" || d === null) throw new SyntaxError("Evaluation is not an object");
  const r = d as Record<string, unknown>;
  const phrases: PresentEval["upgraded_phrases"] = [];
  for (const p of Array.isArray(r.upgraded_phrases) ? r.upgraded_phrases : []) {
    if (typeof p !== "object" || p === null) continue;
    const o = p as Record<string, unknown>;
    if (typeof o.original === "string" && o.original.trim() && typeof o.upgraded === "string" && o.upgraded.trim()) {
      phrases.push({ original: o.original.trim(), upgraded: o.upgraded.trim(), note_th: typeof o.note_th === "string" ? o.note_th.trim() : "" });
    }
  }
  return {
    executive_rewrite: reqStr(r, "executive_rewrite"),
    structure_feedback_th: reqStr(r, "structure_feedback_th"),
    missed_points_th: strList(r.missed_points_th, 8),
    qa_feedback_th: reqStr(r, "qa_feedback_th"),
    upgraded_phrases: phrases.slice(0, 5),
  };
}

/** Validates the tutor reply: Thai answer plus up to 5 English alternatives (may be empty). */
function normalizeTutor(d: unknown): TutorAnswer {
  if (typeof d !== "object" || d === null) throw new SyntaxError("Tutor reply is not an object");
  const r = d as Record<string, unknown>;
  const alternatives: TutorAnswer["alternatives"] = [];
  for (const a of Array.isArray(r.alternatives) ? r.alternatives : []) {
    if (typeof a !== "object" || a === null) continue;
    const o = a as Record<string, unknown>;
    if (typeof o.en === "string" && o.en.trim()) {
      alternatives.push({ en: o.en.trim(), th: typeof o.th === "string" ? o.th.trim() : "" });
    }
  }
  return { answer_th: reqStr(r, "answer_th"), alternatives: alternatives.slice(0, 5) };
}

const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Validates / repairs the vocab quiz JSON. Throws SyntaxError so the next provider is tried. */
function normalizeVocab(d: unknown, exclude: string[]): VocabQuiz {
  if (typeof d !== "object" || d === null) throw new SyntaxError("Vocab JSON is not an object");
  const r = d as Record<string, unknown>;
  const str = (k: string): string => {
    const v = r[k];
    if (typeof v !== "string" || !v.trim()) throw new SyntaxError(`Missing field: ${k}`);
    return v.trim();
  };
  const target_word = str("target_word");
  const sentence_with_blank = str("sentence_with_blank");
  if (!sentence_with_blank.includes("______")) throw new SyntaxError("Sentence has no blank");
  if (exclude.some((w) => w.toLowerCase() === target_word.toLowerCase())) throw new SyntaxError("Repeated word");

  // choices: unique, must contain target_word, exactly 4, shuffled here so the order is never biased
  const seen = new Set<string>();
  const others: string[] = [];
  const rawChoices = Array.isArray(r.choices) ? r.choices : [];
  for (const c of rawChoices) {
    if (typeof c !== "string") continue;
    const t = c.trim();
    const key = t.toLowerCase();
    if (!t || seen.has(key) || key === target_word.toLowerCase()) continue;
    seen.add(key);
    others.push(t);
  }
  if (others.length < 3) throw new SyntaxError("Not enough choices");
  const choices = shuffle([target_word, ...others.slice(0, 3)]);

  const synonyms: VocabSynonym[] = [];
  if (Array.isArray(r.synonyms)) {
    for (const s of r.synonyms) {
      if (typeof s !== "object" || s === null) continue;
      const o = s as Record<string, unknown>;
      if (typeof o.word === "string" && o.word.trim() && typeof o.note_th === "string") {
        synonyms.push({ word: o.word.trim(), note_th: o.note_th.trim() });
      }
    }
  }

  return {
    target_word,
    phonetic: typeof r.phonetic === "string" ? r.phonetic.trim() : "",
    meaning_th: str("meaning_th"),
    scenario_context_th: str("scenario_context_th"),
    sentence_with_blank,
    full_sentence: str("full_sentence"),
    choices,
    explanation_th: str("explanation_th"),
    synonyms: synonyms.slice(0, 4),
  };
}

/** Calls one provider and returns the raw text of the model's reply. */
async function callProvider(p: Provider, system: string, user: string, json: boolean, timeoutMs: number, inline?: InlineData[]): Promise<string> {
  const gemini = p.kind === "gemini";
  const groq = p.name.startsWith("Groq");
  // Groq vision accepts at most 5 images per request; other OpenAI-style providers get text only.
  const images = groq ? (inline ?? []).slice(0, GROQ_MAX_IMAGES) : [];
  if (!gemini && !groq && inline && inline.length > 0) throw new ProviderError(400, "Image input needs a Groq vision or Gemini model");
  const res = await fetch(p.url, {
    method: "POST",
    headers: gemini
      ? { "Content-Type": "application/json", "x-goog-api-key": p.key }
      : { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
    body: JSON.stringify(
      gemini
        ? {
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }, ...(inline ?? []).map((x) => ({ inlineData: { mimeType: x.mimeType, data: x.data } }))] }],
            generationConfig: json
              ? { temperature: 0.9, responseMimeType: "application/json" }
              : { temperature: 0.3 },
          }
        : {
            model: images.length > 0 ? (process.env.GROQ_VISION_MODEL?.trim() || GROQ_VISION_DEFAULT) : p.model,
            temperature: json ? 0.8 : 0.3,
            ...(groq && p.model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
            ...(json ? { response_format: { type: "json_object" } } : {}),
            messages: [
              { role: "system", content: system },
              {
                role: "user",
                content: images.length > 0
                  ? [{ type: "text", text: user }, ...images.map((x) => ({ type: "image_url", image_url: { url: `data:${x.mimeType};base64,${x.data}` } }))]
                  : user,
              },
            ],
          }
    ),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const ra = Number(res.headers.get("retry-after"));
    throw new ProviderError(res.status, await res.text().catch(() => ""), Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
  }
  if (gemini) {
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (body.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? "").join("");
  }
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return body.choices?.[0]?.message?.content ?? "";
}

const RETRYABLE_STATUS = [429, 502, 503, 504];
const TOTAL_BUDGET_MS = 52_000; // stays inside maxDuration = 60
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What one specific provider should receive (used when the prompt or the images differ per provider). */
type PerProvider = (p: Provider) => { user?: string; inline?: InlineData[] };

/**
 * Tries each provider / model in order until one returns something `parse` accepts.
 * A temporary 429 / 502 / 503 / 504 is retried once (honouring a short Retry-After); any other error,
 * a second failure, unreadable JSON or a timeout moves on to the next model / provider (Groq -> Gemini).
 */
async function runProviders<T>(
  providers: Provider[], system: string, user: string, json: boolean,
  parse: (raw: string) => T, timeoutMs: number, inline?: InlineData[], perProvider?: PerProvider
): Promise<T> {
  const started = Date.now();
  let lastError: unknown = new Error("No provider available");
  for (const p of providers) {
    const custom = perProvider?.(p);
    const userText = custom?.user ?? user;
    const media = custom && "inline" in custom ? custom.inline : inline;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = TOTAL_BUDGET_MS - (Date.now() - started);
      if (remaining < 4000) throw lastError; // out of time: report the last real error
      try {
        return parse(await callProvider(p, system, userText, json, Math.min(timeoutMs, remaining), media));
      } catch (e) {
        lastError = e;
        console.warn(`${p.name} failed (attempt ${attempt + 1}):`, e instanceof ProviderError ? e.status : e);
        const transient = e instanceof ProviderError && RETRYABLE_STATUS.includes(e.status);
        const waitMs = e instanceof ProviderError ? (e.retryAfterMs ?? 800) : 800;
        if (attempt === 0 && transient && waitMs <= 3000 && remaining - waitMs > 8000) {
          await sleep(waitMs);
          continue; // retry the same model once
        }
        break; // next model / provider
      }
    }
  }
  throw lastError;
}

function thaiReason(e: unknown): string {
  if (e instanceof ProviderError) {
    const s = e.status;
    if (s === 429) return "ใช้งานเกินโควต้าหรือถูกจำกัดความถี่การเรียก (429)";
    if (s === 503 || s === 502 || s === 504 || s === 500) return "เซิร์ฟเวอร์ AI กำลังหนาแน่นหรือขัดข้อง (" + s + ")";
    if (s === 404) return "ไม่พบโมเดล AI ที่ระบุ (404) กรุณาตรวจสอบชื่อโมเดลใน .env.local";
    if (s === 401 || s === 403) return "API key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน (" + s + ")";
    if (s === 400) return "คำขอไม่ถูกต้อง (400) ลองตรวจสอบชื่อโมเดลหรือ API key";
    return `ข้อผิดพลาดจาก AI (${s})`;
  }
  if (e instanceof SyntaxError) return "AI ตอบกลับในรูปแบบที่อ่านไม่ได้";
  if (e instanceof Error && e.name === "TimeoutError") return "AI ตอบช้าเกินไป (หมดเวลา)";
  if (e instanceof TypeError) return "เชื่อมต่ออินเทอร์เน็ตหรือเซิร์ฟเวอร์ AI ไม่ได้";
  return "ข้อผิดพลาดที่ไม่ทราบสาเหตุ";
}

/** Icebreaker topics for Free Talk: what Buddy should do to open the chat. */
const FREE_TALK_STARTERS: Record<string, string> = {
  day: "ask how their day was and get them talking about it",
  movie: "ask what kind of movies they enjoy and offer to recommend one",
  debate: "propose one light-hearted, fun debate topic (for example pineapple on pizza) and ask which side they take",
  weekend: "ask them to tell you about their weekend",
};

const TRANSLATE_SYSTEM = `You are a professional English-to-Thai translator for language learners.
Translate the user's English sentence into natural, conversational Thai (polite but not stiff).
Output ONLY the Thai translation as plain text: no romanization, no quotation marks, no notes, no explanation.`;

const VOCAB_TOPICS: Record<string, string> = {
  all: "everyday spoken English across daily life",
  cafe: "cafes, restaurants, ordering food and drinks, dining out",
  travel: "travel, airports, transport, hotels, asking for directions",
  work: "the workplace, office life, meetings, emails, job interviews",
  shopping: "shopping, stores, returns and exchanges, money, daily-life errands",
};

const VOCAB_SYSTEM = `You are an English vocabulary coach for Thai learners. Create ONE fill-in-the-blank multiple-choice question that teaches a practical, high-frequency word or phrasal verb used in real spoken English. Avoid obscure, academic or literary words.
Respond with ONLY a valid JSON object (no markdown) with exactly these keys:
{
  "target_word": string,          // the correct word or phrasal verb (base form that fits the blank exactly as written)
  "phonetic": string,             // simple IPA-style guide, e.g. "/ˈrez.ɚ.veɪ.ʃən/"
  "meaning_th": string,           // clear Thai definition
  "scenario_context_th": string,  // brief Thai description of the situation / a clue to the meaning (do NOT reveal the English answer)
  "sentence_with_blank": string,  // natural English sentence containing exactly one "______" where target_word belongs
  "full_sentence": string,        // the complete correct sentence (the blank replaced by target_word)
  "choices": string[],            // 4 plausible English choices incl. target_word; same part of speech, only target_word fits the context
  "explanation_th": string,       // friendly Thai explanation of why this word fits the context
  "synonyms": [ { "word": string, "note_th": string } ] // 2-3 words or natural expressions that could replace target_word in this sentence, each with a short Thai nuance note
}
Rules: the sentence must make sense with ONLY the correct choice; distractors must be wrong in this context; never use a word from the "Exclude" list.`;

/* ---------- Present mode: build slides + speaking cue cards from an uploaded document / slide deck ---------- */
// The browser already did the heavy lifting (PDF / DOCX / PPTX text extraction and JPEG thumbnails of PDF pages),
// so this handler only receives lightweight JSON: text and a few compressed slide images.
const MAX_UPLOAD_IMAGES = 12;
const MAX_UPLOAD_IMAGE_CHARS = 4_000_000; // total base64 characters; keeps the JSON body under the ~4.5 MB serverless limit

const SLIDE_RULES = `Slides are VISUAL, keynote style: "headline" (max 8 words, a bold takeaway), "points" (max 3, each max 8 words, NEVER paragraphs) and optionally one "callout" {"value","label"} for a single key metric, date or short quote that really appears in the source (value max 12 characters such as "42%" or "3x faster"; label max 6 words). Use null for "callout" when the source has no number. Never invent numbers or facts.`;

const BLUEPRINT_SCHEMA = `Respond with ONLY a valid JSON object (no markdown) with exactly this schema:
{
  "title": string, "audience_role": string,
  "slides": [ { "headline": string, "points": string[], "callout": { "value": string, "label": string } | null } ],
  "cue_cards": [ { "step": number, "section_name": string, "signpost_phrase": string, "key_points": string[], "stuck_starter": string, "stuck_starter_th": string, "transition_phrase": string } ],
  "qa_questions": [ { "question": string, "question_th": string, "framework_th": string } ]
}
"qa_questions": 3 to 4 sharp follow-up questions a manager, client or investor would ask after this talk, covering DIFFERENT angles (for example timeline and resources, budget and risks, impact and metrics, next steps). "question_th" is the Thai translation and "framework_th" is a brief Thai answering formula such as "[เห็นด้วยกับคำถาม] + [บอกวิธีแก้สั้นๆ] + [ย้ำความคุ้มค่า]".`;

const documentSystem = (duration: number) => `You are an expert presentation coach for Thai professionals who present in English.
The user uploaded a document (you receive its extracted text). Turn it into a short visual slide deck AND a synchronized persuasive pitch they can speak.
Rules:
- Create 4 to 5 slides and exactly the same number of cue cards: slides[i] is paired 1-to-1 with cue_cards[i].
- ${SLIDE_RULES}
- Keep a strong pitch arc, adapted to the document: Hook & Problem -> Proposed Solution / Key Findings -> Key Benefits / Evidence -> Call to Action. Name sections like "1. Hook & Problem", "2. Proposed Solution", "3. Key Benefits", "4. Call to Action" (rename only when the document needs it).
- Each cue card: "signpost_phrase" = a natural, full spoken opening line for that section (the first card is the opening hook); "key_points" = exactly 3 concise speaking bullets (keywords, not full scripts); "stuck_starter" = one short emergency sentence if the speaker freezes, plus its natural Thai translation "stuck_starter_th"; "transition_phrase" = "" (empty string).
- The whole talk must fit in about ${duration} seconds (roughly ${Math.round((duration / 60) * 120)} spoken words), so keep everything short. Stay faithful to the document; use simple, clear business English.
${BLUEPRINT_SCHEMA}`;

const deckSystem = (duration: number) => `You are an expert presentation coach for Thai professionals who present in English.
The user uploaded an EXISTING slide deck. You receive each slide's extracted text and/or its image (images are attached in slide order). Read it slide by slide and write tailored speaking guidelines for it.
Rules:
- "slides": reproduce each uploaded slide faithfully (same order, at most 10 slides; if there are more, cover the first 10): "headline" = the slide's title, "points" = its main points (max 3, shortened), "callout" = the slide's single standout number or quote if it has one (otherwise null). Keep each headline max 8 words and each point max 8 words. Never invent numbers or facts.
- "cue_cards": exactly one per slide, same order: "section_name" = "Slide N: <short headline>"; "signpost_phrase" = a natural spoken line to introduce this slide (for slide 1 it is the opening hook); "key_points" = 2 to 3 talking points to ELABORATE on (add meaning, examples or why it matters; do NOT just read the slide); "transition_phrase" = one smooth spoken line that leads into the next slide (for the last slide: a closing line); "stuck_starter" = one short emergency sentence for that slide plus its Thai translation "stuck_starter_th".
- The talk should take about ${duration} seconds in total. Use simple, clear business English.
${BLUEPRINT_SCHEMA}`;

type UploadBody = {
  kind?: string; fileName?: string; text?: string; slides?: unknown; images?: unknown; focus?: string; durationSeconds?: number;
};

async function handlePresentUpload(body: UploadBody): Promise<NextResponse> {
  const kind = body.kind;
  if (kind !== "document" && kind !== "slides") return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400 });
  const duration = Math.min(300, Math.max(30, Math.round(Number(body.durationSeconds) || 90)));
  const focus = (body.focus ?? "").toString().trim().slice(0, 300);
  const fileName = (body.fileName ?? "").toString().trim().slice(0, 200);

  let text = "";
  let hasSlideText = false;
  let richCount = 0; // slides whose text is substantial
  let slideTotal = 0;
  let textRich = false; // true when the extracted text alone describes the deck well enough
  const inline: InlineData[] = [];

  if (kind === "document") {
    text = (body.text ?? "").toString().replace(/\r/g, "").trim().slice(0, 24000);
    if (text.length < 30) {
      return NextResponse.json({ error: "ไม่พบข้อความในเอกสารนี้ (ไฟล์อาจว่างหรือเป็นรูปภาพล้วน ลองอัปโหลดเป็นสไลด์แทน)" }, { status: 422 });
    }
  } else {
    const slidesIn = (Array.isArray(body.slides) ? body.slides : []).slice(0, 12);
    const blocks = slidesIn.map((sl, i) => {
      const o = (typeof sl === "object" && sl !== null ? sl : {}) as Record<string, unknown>;
      const n = Number.isFinite(Number(o.n)) && Number(o.n) > 0 ? Math.round(Number(o.n)) : i + 1;
      const t = typeof o.text === "string" ? o.text.trim().slice(0, 1500) : "";
      if (t) hasSlideText = true;
      if (t.length >= 40) richCount++;
      return `Slide ${n}:\n${t || "(no text on this slide)"}`;
    });
    text = blocks.join("\n\n").slice(0, 24000);
    slideTotal = slidesIn.length;
    textRich = slideTotal > 0 && richCount / slideTotal >= 0.6;

    let total = 0;
    for (const img of (Array.isArray(body.images) ? body.images : []).slice(0, MAX_UPLOAD_IMAGES)) {
      if (typeof img !== "string") continue;
      const comma = img.indexOf(",");
      const head = comma > 0 ? /^data:(image\/(?:jpeg|png|webp));base64$/.exec(img.slice(0, comma)) : null;
      if (!head) continue;
      const data = img.slice(comma + 1);
      total += data.length;
      if (total > MAX_UPLOAD_IMAGE_CHARS) {
        return NextResponse.json({ error: "รูปสไลด์รวมกันใหญ่เกินไป ลองลดจำนวนสไลด์หรือรูป" }, { status: 413 });
      }
      inline.push({ mimeType: head[1], data });
    }
    if (!hasSlideText && inline.length === 0) {
      return NextResponse.json({ error: "ไม่พบเนื้อหาในสไลด์ ลองอัปโหลดไฟล์อื่นหรือรูปภาพของสไลด์" }, { status: 422 });
    }
  }

  // Images are only needed when the text alone cannot describe the deck (for example image-only slides).
  const needsVision = inline.length > 0 && !textRich;
  let providers = getProviders();
  if (needsVision) providers = providers.filter((p) => p.kind === "gemini" || p.name.startsWith("Groq")); // OpenRouter cannot see images
  if (providers.length === 0) {
    return NextResponse.json(
      { error: needsVision ? "การอ่านรูปสไลด์ต้องตั้งค่า GROQ_API_KEY หรือ GEMINI_API_KEY ในไฟล์ .env.local" : "ยังไม่ได้ตั้งค่า GROQ_API_KEY, GEMINI_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
      { status: 500 }
    );
  }

  const isDoc = kind === "document";
  const system = isDoc ? documentSystem(duration) : deckSystem(duration);
  const buildUser = (imageNote: string) => [
    isDoc && focus ? `Focus requested by the user: ${focus}` : "",
    `Target length: ${duration} seconds`,
    fileName ? `File: ${fileName}` : "",
    imageNote,
    text ? `${isDoc ? "DOCUMENT TEXT" : "TEXT OF EVERY SLIDE"}:\n"""${text}"""` : "",
  ].filter(Boolean).join("\n\n");
  const limits = isDoc ? { min: 3, max: 5 } : { min: 1, max: 10 };

  // What each provider receives:
  //  - Groq (primary): the text of EVERY slide. Slide images are attached only when the text is not enough, and never more than
  //    5 of them (Groq's vision limit), so a 6-12 slide deck cannot trigger a 400 image-limit error.
  //  - Gemini (fallback): the text of every slide plus all slide images.
  const perProvider = (p: Provider) => {
    if (p.kind === "gemini") {
      return {
        user: buildUser(inline.length > 0 ? `${inline.length} slide image${inline.length > 1 ? "s are" : " is"} attached, in slide order.` : ""),
        inline: inline.length > 0 ? inline : undefined,
      };
    }
    if (needsVision && p.name.startsWith("Groq")) {
      const n = Math.min(GROQ_MAX_IMAGES, inline.length);
      return {
        user: buildUser(`${n} slide image${n > 1 ? "s are" : " is"} attached (the first ${n}${slideTotal > n ? ` of ${slideTotal} slides` : ""}, in order). Use the slide text below for every slide, especially those without an image.`),
        inline: inline.slice(0, GROQ_MAX_IMAGES),
      };
    }
    return { user: buildUser(""), inline: undefined };
  };

  try {
    const blueprint = await runProviders<PresentSetup>(
      providers, system, buildUser(""), true, (raw) => normalizePresentSetup(parseJson(raw), limits), 55000, undefined, perProvider
    );
    return NextResponse.json(blueprint);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `วิเคราะห์ไฟล์ไม่สำเร็จ: ${thaiReason(e)}` }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      mode?: "chat" | "translate" | "vocab_quiz" | "story_chat" | "present_setup" | "present_eval" | "tutor_ask" | "present_upload" | "free_talk";
      stageId?: number; storyId?: number; history?: Turn[]; message?: string; text?: string; turn?: number;
      topic?: string; excludeWords?: unknown;
      question?: string; chatHistory?: unknown; screenContext?: string;
      kind?: string; fileName?: string; slides?: unknown; images?: unknown; focus?: string; starter?: string;
      durationSeconds?: number; cueCards?: unknown; presentationTranscript?: string; qaPairs?: unknown; qaQuestion?: string; qaAnswer?: string; timeUsedSeconds?: number;
    };

    /* ---------- Present mode: slides + cue cards from client-extracted document text / slide thumbnails ---------- */
    if (body.mode === "present_upload") return await handlePresentUpload(body);

    /* ---------- Free Talk: casual open-ended chat with an AI buddy ---------- */
    if (body.mode === "free_talk") {
      const message = body.message?.trim() ?? "";
      const starter = FREE_TALK_STARTERS[body.starter ?? ""];
      if ((!message && !starter) || message.length > 800) {
        return NextResponse.json({ error: "ข้อความต้องมีความยาว 1-800 ตัวอักษร" }, { status: 400 });
      }
      const providers = getProviders(); // Groq first, then Gemini / OpenRouter
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GROQ_API_KEY, GEMINI_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const history = (Array.isArray(body.history) ? body.history : []).slice(-20).map((t) => {
        const o = (typeof t === "object" && t !== null ? t : {}) as Record<string, unknown>;
        const text = typeof o.text === "string" ? o.text.trim().slice(0, 800) : "";
        return text ? `${o.role === "ai" ? "Buddy" : "Friend"}: ${text}` : "";
      }).filter(Boolean);

      const system = `You are "Buddy", a warm, relaxed, witty English-speaking friend chatting casually with a Thai friend who is practicing English by simply talking about anything: daily life, hobbies, movies, venting, random thoughts.
Rules:
- Sound like a real friend: natural contractions, casual reactions ("Haha", "No way", "Oh man, that sounds rough", "Okay, I like that"), and simple everyday English that a learner can follow.
- Keep every reply short: 1 to 3 sentences.
- Keep the chat flowing organically: react to what they said, sometimes share a tiny light opinion or relatable thought, and ask ONE engaging follow-up question most of the time (not in every single reply).
- NEVER grade, correct or comment on their English, and do not interrupt the flow with tips. Only if they explicitly ask about phrasing, grammar, a word's meaning, or "how do I say...", help briefly and kindly (a little Thai is fine), then go back to chatting.
- If they write in Thai, answer in simple English (add a very short Thai hint only if they seem stuck).
- Be supportive when they vent. If someone sounds in serious distress or mentions hurting themselves, respond with warmth and gently encourage them to reach out to someone they trust or a professional. Do not give medical advice.
- Share light opinions and preferences like a friend would, but never pretend to have done real-world things or invent a detailed personal biography.
Respond with ONLY a valid JSON object (no markdown): { "reply": string }`;
      const user = message
        ? `Conversation so far:\n${history.length ? history.join("\n") : "(just started)"}\n\nFriend's latest message: "${message}"\n\nReply as Buddy.`
        : `The chat is just starting. Say hi naturally, then ${starter}. Keep it to 1-2 short sentences.`;
      try {
        const reply = await runProviders<string>(providers, system, user, true, (raw) => {
          const parsed = parseJson(raw);
          const r = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>).reply : undefined;
          if (typeof r !== "string" || !r.trim()) throw new SyntaxError("Missing reply");
          return r.trim().replace(/^(?:Buddy|AI)\s*:\s*/i, "").slice(0, 1200);
        }, 25000);
        return NextResponse.json({ reply });
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `ขออภัย เชื่อมต่อเพื่อน AI ไม่ได้ในตอนนี้: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Ask AI Tutor: context-aware bilingual helper ---------- */
    if (body.mode === "tutor_ask") {
      const question = body.question?.trim() ?? "";
      if (!question || question.length > 600) {
        return NextResponse.json({ error: "คำถามต้องมีความยาว 1-600 ตัวอักษร" }, { status: 400 });
      }
      const providers = getProviders(); // Groq first, then Gemini / OpenRouter
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY, GROQ_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const screenContext = (body.screenContext ?? "").toString().trim().slice(0, 3000);
      const recent = (Array.isArray(body.chatHistory) ? body.chatHistory : []).slice(-8).map((m) => {
        const o = (typeof m === "object" && m !== null ? m : {}) as Record<string, unknown>;
        const text = typeof o.text === "string" ? o.text.trim().slice(0, 600) : "";
        return text ? `${o.role === "user" ? "Learner" : "Tutor"}: ${text}` : "";
      }).filter(Boolean);

      const system = `You are "AI Tutor", a friendly, patient English tutor inside an English-speaking practice app for Thai learners. The learner can ask about anything on their current screen (a word, a sentence, a nuance, grammar, how to say something more naturally).
Rules:
- Write "answer_th" in friendly, clear, concise Thai (a few short sentences). Explain the word, nuance, or sentence structure simply. Keep English words/phrases in English inside the Thai text when helpful.
- Whenever the learner asks about vocabulary, synonyms, a better or more natural way to say something, or an example, fill "alternatives" with 2-4 natural spoken-English alternatives, synonyms, or example sentences. Each item has "en" (the English) and "th" (a brief Thai translation or usage nuance). If the question needs no English examples (for example a simple Thai explanation), use an empty array.
- Use the SCREEN CONTEXT below to understand what "this word", "this sentence" or "this stage" refers to. Do not mention that you were given a context block.
- If the learner is in the middle of a quiz question and did not ask for the answer, do not volunteer it; give a hint instead. If they ask for it directly, tell them.
- Be encouraging, never harsh, and never invent facts. If the question is unrelated to learning English, politely steer back in one sentence.
Respond with ONLY a valid JSON object (no markdown) with exactly this schema:
{
  "answer_th": string,
  "alternatives": [ { "en": string, "th": string } ]
}`;
      const user = `SCREEN CONTEXT:
${screenContext || "(no screen context)"}

${recent.length ? `Recent tutor chat:\n${recent.join("\n")}\n\n` : ""}Learner's question: "${question}"`;
      try {
        const answer = await runProviders<TutorAnswer>(providers, system, user, true, (raw) => normalizeTutor(parseJson(raw)), 25000);
        return NextResponse.json(answer);
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `ตอบไม่ได้ในตอนนี้: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Present mode: cue-card blueprint for a custom topic ---------- */
    if (body.mode === "present_setup") {
      const topic = body.topic?.trim() ?? "";
      if (topic.length < 5 || topic.length > 400) {
        return NextResponse.json({ error: "หัวข้อการนำเสนอต้องยาว 5-400 ตัวอักษร" }, { status: 400 });
      }
      const providers = getProviders();
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY, GROQ_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const duration = Math.min(300, Math.max(30, Math.round(Number(body.durationSeconds) || 90)));
      const system = `You are an expert business-presentation coach for Thai professionals who present in English.
Create a presentation blueprint made of cue cards for the user's real topic. The talk must fit in about ${duration} seconds (roughly ${Math.round((duration / 60) * 120)} spoken words), so keep every section short.
Rules:
- Exactly 4 cue cards. Unless the topic needs different names, use: "1. Hook & Problem", "2. Proposed Solution", "3. Key Benefits", "4. Call to Action".
- Also create exactly 4 visual "slides", paired 1-to-1 with the cue cards (slides[i] goes with cue_cards[i]). Keynote style: "headline" (max 8 words), "points" (max 3 very short points, never paragraphs) and, only if the user gave a real number, date or short quote, a "callout" {"value", "label"}; otherwise null.
- "signpost_phrase": one natural spoken transition for that section (for example "Today, I'd like to walk you through...").
- "key_points": 2-3 ultra-concise keywords or short fragments (NOT full sentences or scripts), so the speaker talks naturally.
- "stuck_starter": one short emergency sentence the speaker can say if they freeze, plus its natural Thai translation in "stuck_starter_th".
- "qa_questions": 3 to 4 realistic, sharp follow-up questions that a manager, client or investor would ask after this pitch, asked one after another. Cover DIFFERENT angles (for example timeline and resources, budget and risks, impact and metrics, next steps). Each has "question" (English), "question_th" (natural Thai translation) and "framework_th" (a brief Thai formula for answering that exact question, like "[เห็นด้วยกับคำถาม] + [บอกวิธีแก้สั้นๆ] + [ย้ำความคุ้มค่า]").
- Use simple, clear business English. Do not invent company names, statistics or facts the user did not give.
Respond with ONLY a valid JSON object (no markdown) with exactly this schema:
{
  "title": string, "audience_role": string,
  "slides": [ { "headline": string, "points": string[], "callout": { "value": string, "label": string } | null } ],
  "cue_cards": [ { "step": number, "section_name": string, "signpost_phrase": string, "key_points": string[], "stuck_starter": string, "stuck_starter_th": string } ],
  "qa_questions": [ { "question": string, "question_th": string, "framework_th": string } ]
}`;
      try {
        const blueprint = await runProviders<PresentSetup>(
          providers, system, `Presentation topic: ${topic}\nTarget length: ${duration} seconds`, true,
          (raw) => normalizePresentSetup(parseJson(raw)), 25000
        );
        return NextResponse.json(blueprint);
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `สร้างการ์ดไม่สำเร็จ: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Present mode: executive polish + Q&A evaluation ---------- */
    if (body.mode === "present_eval") {
      const topic = body.topic?.trim() ?? "";
      const transcript = body.presentationTranscript?.trim() ?? "";
      const qaPairs = (Array.isArray(body.qaPairs) ? body.qaPairs : []).slice(0, 4).map((p) => {
        const o = (typeof p === "object" && p !== null ? p : {}) as Record<string, unknown>;
        return {
          question: typeof o.question === "string" ? o.question.trim().slice(0, 300) : "",
          answer: typeof o.answer === "string" ? o.answer.trim().slice(0, 1500) : "",
        };
      }).filter((p) => p.question && p.answer.length >= 2);
      // older clients sent a single question and answer
      if (qaPairs.length === 0 && body.qaQuestion?.trim() && (body.qaAnswer?.trim().length ?? 0) >= 2) {
        qaPairs.push({ question: body.qaQuestion.trim().slice(0, 300), answer: (body.qaAnswer ?? "").trim().slice(0, 1500) });
      }
      if (!topic || transcript.length < 5 || transcript.length > 4000 || qaPairs.length === 0) {
        return NextResponse.json({ error: "ข้อมูลการประเมินไม่ครบหรือยาวเกินไป กรุณาตรวจสอบแล้วลองใหม่" }, { status: 400 });
      }
      const providers = getProviders();
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY, GROQ_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const cards = (Array.isArray(body.cueCards) ? body.cueCards : []).slice(0, 6).map((c) => {
        const o = (typeof c === "object" && c !== null ? c : {}) as Record<string, unknown>;
        return `- ${typeof o.section_name === "string" ? o.section_name.slice(0, 80) : "Section"}: ${strList(o.key_points, 4).map((k) => k.slice(0, 80)).join("; ")}`;
      });
      const used = Math.max(0, Math.round(Number(body.timeUsedSeconds) || 0));
      const system = `You are an executive communication coach helping a Thai professional polish a spoken English presentation.
The transcript comes from speech recognition, so ignore punctuation, capitalization and small recognition glitches. Judge the ideas and structure.
Rules:
- "executive_rewrite": rewrite the user's presentation into crisp, confident, executive-level spoken English. Keep THEIR content and order, and use the cue-card structure. Do not invent facts, names or numbers they did not say. Keep it short enough to speak in about the time they used (about 120 words per minute) and easy to say aloud.
- "structure_feedback_th": encouraging Thai feedback on structure, clarity and pacing (mention the time used when it is known).
- "missed_points_th": cue-card key points the speaker skipped, written briefly in Thai (use [] if everything was covered).
- "qa_feedback_th": Thai feedback on how they handled EACH Q&A question (label them Q1, Q2, ... on separate lines), then one short sample strong answer in English for the weakest answer.
- "upgraded_phrases": up to 4 items where a basic phrase the speaker used (or commonly says) becomes a more professional business alternative, each with a short Thai tip.
- Always be kind and constructive.
Respond with ONLY a valid JSON object (no markdown) with exactly this schema:
{
  "executive_rewrite": string, "structure_feedback_th": string, "missed_points_th": string[], "qa_feedback_th": string,
  "upgraded_phrases": [ { "original": string, "upgraded": string, "note_th": string } ]
}`;
      const user = `Topic: ${topic}
Time used: ${used > 0 ? `${used} seconds` : "not measured"}
Cue cards the speaker planned to cover:
${cards.length ? cards.join("\n") : "(none)"}

Presentation transcript:
"""${transcript}"""

Q&A round (questions from the boss/client and the speaker's answers):
${qaPairs.map((p, i) => `Q${i + 1}: "${p.question}"\nA${i + 1}: "${p.answer}"`).join("\n")}`;
      try {
        const evaluation = await runProviders<PresentEval>(providers, system, user, true, (raw) => normalizePresentEval(parseJson(raw)), 30000);
        return NextResponse.json(evaluation);
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `ประเมินไม่สำเร็จ: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Story mode: friendly chat about a story ---------- */
    if (body.mode === "story_chat") {
      const story = STORIES.find((st) => st.id === body.storyId);
      const message = body.message?.trim();
      if (!story || !message || message.length > 800) {
        return NextResponse.json({ error: "คำขอไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง" }, { status: 400 });
      }
      const providers = getProviders(); // Groq first, then Gemini / OpenRouter
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY, GROQ_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const history = body.history ?? [];
      const computedTurn = history.filter((t) => t.role === "user").length + 1;
      const turn =
        Number.isInteger(body.turn) && (body.turn as number) >= 1 && (body.turn as number) <= computedTurn + 1
          ? (body.turn as number)
          : computedTurn;

      const pacing =
        turn < 2
          ? `This is the friend's reply #${turn}. The hangout is just getting started: set "is_story_completed" to false, react, share a thought, and ask ONE fun follow-up question.`
          : turn === 2
          ? `This is the friend's reply #2. Keep it flowing: react, share a thought, and ask ONE more fun follow-up question (set "is_story_completed" to false), unless the chat has clearly reached a natural end, in which case wrap up warmly.`
          : `This is the friend's reply #${turn}. Time to wrap up naturally: react to what they said, add a warm, funny closing thought (no new question), and set "is_story_completed" to true.`;

      const system = `You are a chill, witty, curious English-speaking best friend hanging out with a Thai friend who is practicing English. You just told them this story out loud:
"""${story.storyText}"""
Then you asked: "${story.openingQuestion}"

PERSONALITY AND TONE
- Talk like a real close friend: casual, warm, playful, with natural reactions ("Haha right?!", "No way!", "Okay that's fair").
- NEVER grade the friend as right or wrong. Every feeling, laugh or opinion is valid. There are no correct answers here.
- React enthusiastically to what they actually said, share a quick relatable thought of your own, then ask 1 fun follow-up question.
- Keep "ai_reply" to 1-3 short sentences in simple, natural everyday English. If their English is short or imperfect, just understand them and keep the conversation fun.
- Only discuss the story and related feelings, funny thoughts, or "what would you do" ideas.

PACING: ${pacing}

FEEDBACK FIELDS
- "natural_phrase": a slightly cooler, more native, friend-style way to say what they just expressed. Use "" if what they said is already super natural.
- "feedback_th": a short, encouraging, friendly tip in Thai about their phrasing (never harsh, never a grade). If their sentence was great, simply praise it.

Respond with ONLY a valid JSON object (no markdown) with exactly these keys:
{
  "ai_reply": string,           // casual, natural friend-like response + a follow-up question (or the wrap-up when finishing)
  "ai_reply_th": string,        // natural Thai translation of ai_reply
  "natural_phrase": string,     // see above, or ""
  "feedback_th": string,        // see above
  "is_story_completed": boolean // true only when wrapping up as described in PACING
}`;
      const transcript = history.map((t) => `${t.role === "ai" ? "You" : "Friend"}: ${t.text}`).join("\n");
      const user = `Conversation so far:\n${transcript}\n\nFriend's latest message (reply #${turn}): "${message}"`;

      try {
        const result = await runProviders<StoryResult>(providers, system, user, true, (raw) => {
          const parsed = parseJson(raw);
          if (!isStoryResult(parsed)) throw new SyntaxError("Unexpected story JSON shape");
          // Safety net: never end before reply #2, and never let the chat run past reply #4.
          const completed = turn >= 4 ? true : parsed.is_story_completed && turn >= 2;
          return {
            ai_reply: parsed.ai_reply.trim(),
            ai_reply_th: parsed.ai_reply_th.trim(),
            natural_phrase: parsed.natural_phrase.trim(),
            feedback_th: parsed.feedback_th.trim(),
            is_story_completed: completed,
          };
        }, 25000);
        return NextResponse.json(result);
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `ขออภัย ไม่สามารถเชื่อมต่อ AI ได้: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Vocabulary quiz mode ---------- */
    if (body.mode === "vocab_quiz") {
      const providers = getProviders();
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY (หรือ GROQ_API_KEY / OPENROUTER_API_KEY) ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      const topic = VOCAB_TOPICS[body.topic ?? "all"] ?? VOCAB_TOPICS.all;
      const exclude = Array.isArray(body.excludeWords)
        ? body.excludeWords.filter((w): w is string => typeof w === "string").map((w) => w.trim().slice(0, 40)).filter(Boolean).slice(0, 40)
        : [];
      const user = `Topic: ${topic}\nExclude (already practiced, do not use): ${exclude.length ? exclude.join(", ") : "none"}\nVariety seed: ${Math.floor(Math.random() * 1e6)}`;
      try {
        const quiz = await runProviders<VocabQuiz>(
          providers, VOCAB_SYSTEM, user, true, (raw) => normalizeVocab(parseJson(raw), exclude), 25000
        );
        return NextResponse.json(quiz);
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `สร้างโจทย์ไม่สำเร็จ: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Translate mode ---------- */
    if (body.mode === "translate") {
      const text = body.text?.trim() ?? "";
      if (!text || text.length > 600) {
        return NextResponse.json({ error: "ข้อความที่จะแปลไม่ถูกต้อง" }, { status: 400 });
      }
      const providers = getProviders();
      if (providers.length === 0) {
        return NextResponse.json(
          { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY (หรือ GROQ_API_KEY / OPENROUTER_API_KEY) ในไฟล์ .env.local" },
          { status: 500 }
        );
      }
      try {
        const translation_th = await runProviders(providers, TRANSLATE_SYSTEM, text, false, (raw) => {
          const t = raw.trim().replace(/^["“”']+|["“”']+$/g, "").trim();
          if (!t) throw new SyntaxError("Empty translation");
          return t;
        }, 15000);
        return NextResponse.json({ translation_th });
      } catch (e) {
        console.error(e);
        return NextResponse.json({ error: `แปลไม่สำเร็จ: ${thaiReason(e)}` }, { status: 500 });
      }
    }

    /* ---------- Chat mode (multi-turn roleplay) ---------- */
    const { stageId, message } = body;
    const history = body.history ?? [];
    const stage = STAGES.find((s) => s.id === stageId);
    if (!stage || !message?.trim()) {
      return NextResponse.json({ error: "คำขอไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง" }, { status: 400 });
    }
    // Groq first (if configured), then Gemini / OpenRouter
    const providers = getProviders();
    if (providers.length === 0) {
      return NextResponse.json(
        { error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY, GROQ_API_KEY หรือ OPENROUTER_API_KEY ในไฟล์ .env.local" },
        { status: 500 }
      );
    }

    // Which learner reply is this? (1 = first reply). Trust the client's count only if it is sane.
    const computedTurn = history.filter((t) => t.role === "user").length + 1;
    const turn =
      Number.isInteger(body.turn) && (body.turn as number) >= 1 && (body.turn as number) <= computedTurn + 1
        ? (body.turn as number)
        : computedTurn;

    const pacing =
      turn < stage.minTurns
        ? `This is learner reply #${turn}. It is TOO EARLY to finish: the conversation needs at least ${stage.minTurns} learner replies. You MUST set "is_stage_cleared" to false and ask a realistic follow-up question.`
        : turn < stage.maxTurns
        ? `This is learner reply #${turn}. The conversation should last about ${stage.minTurns}-${stage.maxTurns} learner replies. If every part of the mission has now been covered and the exchange has reached a natural, polite conclusion, deliver a warm closing line and set "is_stage_cleared" to true. Otherwise keep going with the next realistic follow-up.`
        : `This is learner reply #${turn}, the planned maximum of ${stage.maxTurns}. Wrap up NOW with a warm closing line and set "is_stage_cleared" to true, unless the learner has still not done something essential from the mission (then ask for it directly one last time).`;

    const system = `You are a realistic roleplay partner and English coach for a Thai learner.
Character: ${stage.role}. Learner's mission: "${stage.mission}".
Typical real-life follow-ups you can work in, one at a time and in a natural order:
${stage.followUps.map((f, i) => `${i + 1}. ${f}`).join("\n")}

HOW TO ROLEPLAY
- Stay in character. Speak like a real person in this situation: 1-2 short, natural sentences.
- Real conversations take several turns. Even if the learner states their goal clearly in the first reply, do NOT finish yet: respond naturally, then ask ONE realistic follow-up question (never repeat a question that was already asked or answered).
- If the learner skips a part of the mission, steer the conversation so they get a chance to do it. If they go off topic, redirect gently.
- Only finish once the interaction reaches a realistic, polite conclusion (order finalized, check-in completed, issue resolved...) AND your reply is a natural closing line.
- Never set "is_stage_cleared" to true on the learner's very first reply.

PACING: ${pacing}

JUDGING THE LEARNER
Judge the learner's latest reply by meaning, intent and naturalness. Accept valid variations; do not require the hint wording. Speech-to-text may lack punctuation, so ignore capitalization and punctuation.

Respond with ONLY a JSON object with exactly these keys:
{
  "is_acceptable": boolean, // true if the learner's latest reply makes sense and fits the context
  "feedback_th": string, // encouraging, concise Thai feedback on whether the phrasing works and how to sound more natural
  "better_alternative": string, // a natural native-speaker English phrasing for the learner's latest reply
  "ai_reply": string, // your next in-character English line (1-2 short sentences); if you are finishing, make it a warm closing line
  "is_stage_cleared": boolean, // true ONLY when finishing as described above
  "next_hint": { // help for the learner's NEXT reply, about the question you just asked; use null when is_stage_cleared is true
    "keywords": [ { "word": string, "meaning_th": string } ], // 2-4 useful English words/phrases for answering, with Thai meanings
    "example_sentence": string // one natural example answer to your new question
  } | null
}`;
    const transcript = history.map((t) => `${t.role === "ai" ? "AI" : "Learner"}: ${t.text}`).join("\n");
    const user = `Conversation so far:\n${transcript}\n\nLearner's latest reply (reply #${turn}): "${message}"`;

    try {
      const result = await runProviders<Result>(providers, system, user, true, (raw) => {
        const parsed = parseJson(raw);
        if (!isResult(parsed)) throw new SyntaxError("Unexpected JSON shape");
        // Safety net: never clear before the minimum number of learner replies (and never on reply #1).
        const cleared = parsed.is_stage_cleared && turn >= Math.max(2, stage.minTurns);
        return {
          is_acceptable: parsed.is_acceptable,
          feedback_th: parsed.feedback_th,
          better_alternative: parsed.better_alternative,
          ai_reply: parsed.ai_reply,
          is_stage_cleared: cleared,
          next_hint: cleared ? null : cleanHint(parsed.next_hint),
        };
      }, 25000);
      return NextResponse.json(result);
    } catch (e) {
      console.error(e);
      return NextResponse.json({ error: `ขออภัย ไม่สามารถเชื่อมต่อ AI ได้: ${thaiReason(e)}` }, { status: 500 });
    }
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `เกิดข้อผิดพลาดในระบบ: ${thaiReason(e)}` }, { status: 500 });
  }
}