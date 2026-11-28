import { NextResponse } from "next/server";
import { diffWords } from "@/lib/shadowingDiff";


type CoachResult = { accuracyScore: number; feedbackTh: string; focusWords: string[] };

class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const FAST_MODELS = ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"];
const MAX_TOKENS = 500;

/** Fast chat models first, then every model listed (comma-separated) in GROQ_MODEL, without duplicates. */
function getModels(): string[] {
  const fromEnv = (process.env.GROQ_MODEL || "").split(",").map((m) => m.trim()).filter(Boolean);
  return Array.from(new Set([...FAST_MODELS, ...fromEnv]));
}
const SCORE_WINDOW = 15; // the model may move the score at most this far from the word-level baseline

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function parseResult(raw: string, baseline: number, fallbackWords: string[]): CoachResult {
  const d = JSON.parse(raw) as Record<string, unknown>;
  const score = typeof d.accuracyScore === "number" ? d.accuracyScore : Number(d.accuracyScore);
  if (!Number.isFinite(score) || typeof d.feedbackTh !== "string" || !d.feedbackTh.trim()) {
    throw new SyntaxError("Unexpected JSON shape");
  }
  const words = Array.isArray(d.focusWords)
    ? d.focusWords.filter((w): w is string => typeof w === "string" && w.trim().length > 0).map((w) => w.trim())
    : [];
  return {
    accuracyScore: clamp(Math.round(score), Math.max(0, baseline - SCORE_WINDOW), Math.min(100, baseline + SCORE_WINDOW)),
    feedbackTh: d.feedbackTh.trim(),
    focusWords: (words.length ? words : fallbackWords).slice(0, 5),
  };
}

async function callGroq(model: string, key: string, system: string, user: string, baseline: number, fallbackWords: string[]) {
  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model, temperature: 0.3, max_tokens: MAX_TOKENS, response_format: { type: "json_object" },
      ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new ProviderError(res.status, await res.text().catch(() => ""));
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = body.choices?.[0]?.message?.content?.trim();
  if (!content) throw new SyntaxError("Empty response"); // try the next model
  return parseResult(content, baseline, fallbackWords);
}

const shouldFallback = (e: unknown) =>
  e instanceof SyntaxError ||
  (e instanceof ProviderError && [400, 404, 408, 429, 500, 502, 503, 504].includes(e.status)) ||
  (e instanceof Error && ["TimeoutError", "AbortError", "TypeError"].includes(e.name));

function thaiReason(e: unknown): string {
  if (e instanceof ProviderError) {
    if (e.status === 429) return "ใช้งานเกินโควต้าหรือถูกจำกัดความถี่ (429)";
    if (e.status === 401 || e.status === 403) return "GROQ_API_KEY ไม่ถูกต้องหรือไม่มีสิทธิ์ (" + e.status + ")";
    return `ข้อผิดพลาดจาก AI (${e.status})`;
  }
  if (e instanceof SyntaxError) return "AI ตอบกลับในรูปแบบที่อ่านไม่ได้";
  if (e instanceof Error && e.name === "TimeoutError") return "AI ตอบช้าเกินไป";
  return "เชื่อมต่อ AI ไม่ได้";
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { targetSentence?: unknown; spokenTranscript?: unknown };
    const target = typeof body.targetSentence === "string" ? body.targetSentence.trim().slice(0, 400) : "";
    const spoken = typeof body.spokenTranscript === "string" ? body.spokenTranscript.trim().slice(0, 600) : "";
    if (!target || !spoken) {
      return NextResponse.json({ error: "ไม่มีประโยคเป้าหมายหรือเสียงที่พูด กรุณาอัดเสียงใหม่อีกครั้ง" }, { status: 400 });
    }
    const key = process.env.GROQ_API_KEY;
    if (!key) {
      return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า GROQ_API_KEY ในไฟล์ .env.local" }, { status: 500 });
    }

    const diff = diffWords(target, spoken);
    const system = `You are a friendly English pronunciation coach for a Thai learner who is shadowing a line from a movie, interview or speech.
You get the TARGET sentence and what speech-to-text HEARD when the learner repeated it. The text comes from Whisper, so ignore capitalization and punctuation. A word that is missing or replaced was probably skipped or mispronounced.
You cannot hear the audio, so never claim anything about tone or intonation that the text does not show. Base the feedback on the missed words, word endings, linking sounds (e.g. "want to" -> "wanna", "out of" -> "ou-dov"), reductions and sentence rhythm.
Respond with ONLY a JSON object with exactly these keys:
{
  "accuracyScore": integer 0-100,
  "feedbackTh": string, // 2-3 short, encouraging sentences in Thai: what was good, which words to fix and how, one tip for linking sounds or rhythm
  "focusWords": string[] // up to 5 words or short phrases copied from the TARGET that need practice (empty array if perfect)
}`;
    const user = `TARGET: "${target}"
HEARD: "${spoken}"
Word-level baseline score: ${diff.score}/100. Target words not matched exactly: ${diff.missedWords.length ? diff.missedWords.join(", ") : "none"}.`;

    let lastError: unknown;
    for (const model of getModels()) {
      try {
        return NextResponse.json(await callGroq(model, key, system, user, diff.score, diff.missedWords));
      } catch (e) {
        lastError = e;
        console.warn(`shadowing-coach ${model} failed:`, e instanceof ProviderError ? e.status : e);
        if (!shouldFallback(e)) break;
      }
    }
    return NextResponse.json({ error: `ขออภัย โค้ชไม่สามารถวิเคราะห์ได้ในตอนนี้: ${thaiReason(lastError)}` }, { status: 500 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: `เกิดข้อผิดพลาดในระบบ: ${thaiReason(e)}` }, { status: 500 });
  }
}