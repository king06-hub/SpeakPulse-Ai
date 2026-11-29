import { NextResponse } from "next/server";

// No `dynamic` / `runtime` exports: they are not allowed with `cacheComponents`.
// POST handlers are never cached, and every fetch below uses `cache: "no-store"`.
export const maxDuration = 30;

/* ---------- Types ---------- */
type Segment = { start: number; duration: number; text: string };
type SupadataItem = { text?: string; offset?: number; duration?: number; lang?: string };
type SupadataResponse = {
  content?: SupadataItem[] | string;
  lang?: string;
  availableLangs?: string[];
  jobId?: string;
  error?: string;
  message?: string;
};

class CaptionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/* ---------- Constants ---------- */
const SUPADATA_URL = "https://api.supadata.ai/v1/youtube/transcript";
const OEMBED_URL = "https://www.youtube.com/oembed";
const REQUEST_TIMEOUT_MS = 20000;
const OEMBED_TIMEOUT_MS = 6000;
const MAX_SEGMENTS = 2000;
const DEFAULT_DURATION_MS = 2000;

/* ---------- Thai messages ---------- */
const MISSING_KEY = "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า SUPADATA_API_KEY กรุณาเพิ่มค่านี้ใน Environment Variables (.env.local หรือ Vercel) แล้วรีสตาร์ตเซิร์ฟเวอร์";
const BAD_URL = "ลิงก์ YouTube ไม่ถูกต้อง กรุณาวางลิงก์แบบ youtube.com/watch?v=… , youtu.be/… , youtube.com/shorts/… หรือ youtube.com/embed/…";
const NO_ENGLISH =
  "วิดีโอนี้ไม่มีคำบรรยายภาษาอังกฤษ หรือเจ้าของปิดคำบรรยายไว้ ลองเลือกวิดีโอที่เปิดซับ (CC) ภาษาอังกฤษ";
const NOT_FOUND = "ไม่พบวิดีโอนี้ วิดีโอถูกลบ หรือเป็นวิดีโอส่วนตัว";
const ACCESS_DENIED =
  "เข้าถึง Supadata API ไม่ได้ API key ไม่ถูกต้อง หมดอายุ หรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบ SUPADATA_API_KEY";
const RATE_LIMITED = "โควต้า Supadata API หมด หรือมีการเรียกถี่เกินไป กรุณารอสักครู่แล้วลองใหม่ หรือตรวจสอบแพ็กเกจของ Supadata";
const RESTRICTED = "วิดีโอถูกตั้งค่าจำกัดการเข้าถึงจาก YouTube (จำกัดอายุ ต้องล็อกอิน หรือถูกจำกัดในบางประเทศ) ลองใช้วิดีโออื่น";
const UPSTREAM = "ดึงคำบรรยายไม่สำเร็จในตอนนี้ กรุณาลองใหม่อีกครั้งในอีกสักครู่";
const TIMEOUT = "บริการดึงคำบรรยายตอบช้าเกินไป กรุณาลองใหม่อีกครั้ง";

/* ---------- Video ID extraction ---------- */
const ID_RE = /^[\w-]{11}$/;

function extractVideoId(input: string): string | null {
  const raw = input.trim();
  if (ID_RE.test(raw)) return raw;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
    let id: string | null = null;
    if (host === "youtu.be") {
      id = u.pathname.split("/").filter(Boolean)[0] ?? null;
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      id = u.searchParams.get("v");
      if (!id) id = u.pathname.match(/^\/(?:embed|shorts|live|v|e)\/([\w-]{11})/)?.[1] ?? null;
    }
    return id && ID_RE.test(id) ? id : null;
  } catch {
    return null;
  }
}

/* ---------- Helpers ---------- */
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const isNoise = (s: string) => s === "" || (/^[[(♪♫\s].*[\])♪♫\s]$/.test(s) && s.length < 24);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Supadata gives offset / duration in milliseconds; the frontend expects seconds. */
function toSegments(items: SupadataItem[]): Segment[] {
  const out: Segment[] = [];
  for (const item of items) {
    if (typeof item.text !== "string" || typeof item.offset !== "number" || !Number.isFinite(item.offset)) continue;
    const text = tidy(item.text);
    if (isNoise(text)) continue;
    const durationMs = typeof item.duration === "number" && item.duration > 0 ? item.duration : DEFAULT_DURATION_MS;
    out.push({ start: round2(item.offset / 1000), duration: round2(durationMs / 1000), text });
    if (out.length >= MAX_SEGMENTS) break;
  }
  return out;
}

/** Title is nice-to-have: a failed oEmbed lookup never fails the request. */
async function fetchTitle(videoId: string): Promise<string> {
  try {
    const u = new URL(OEMBED_URL);
    u.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
    u.searchParams.set("format", "json");
    const res = await fetch(u, { cache: "no-store", signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) });
    if (!res.ok) return "YouTube video";
    const data = (await res.json()) as { title?: unknown };
    return typeof data.title === "string" && data.title.trim() ? data.title.trim() : "YouTube video";
  } catch {
    return "YouTube video";
  }
}

/** Maps a failed Supadata response to a distinct Thai message. */
function supadataError(status: number, body: SupadataResponse): CaptionError {
  const code = (body.error ?? "").toLowerCase();
  const detail = `${code} ${(body.message ?? "").toLowerCase()}`;
  console.warn(`[shadowing-youtube] supadata http=${status} error="${body.error ?? ""}" message="${(body.message ?? "").slice(0, 160)}"`);

  if (status === 401 || status === 403 || /unauthor|forbidden|api[-_ ]?key/.test(detail)) return new CaptionError(502, ACCESS_DENIED);
  if (status === 402 || status === 429 || /limit|quota|upgrade|rate/.test(detail)) return new CaptionError(429, RATE_LIMITED);
  if (/transcript[-_ ]?unavailable|no[-_ ]?transcript|not[-_ ]?available/.test(detail)) return new CaptionError(404, NO_ENGLISH);
  if (/private|age|restrict|region|country|login|sign[-_ ]?in/.test(detail)) return new CaptionError(403, RESTRICTED);
  if (status === 400 || /invalid/.test(detail)) return new CaptionError(400, BAD_URL);
  if (status === 404 || /not[-_ ]?found/.test(detail)) return new CaptionError(404, NOT_FOUND);
  return new CaptionError(502, UPSTREAM);
}

async function fetchTranscript(videoId: string, apiKey: string) {
  const u = new URL(SUPADATA_URL);
  u.searchParams.set("videoId", videoId);
  u.searchParams.set("lang", "en");

  const res = await fetch(u, {
    method: "GET",
    headers: { "x-api-key": apiKey },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as SupadataResponse;

  // 206 is how Supadata reports "video found, but no transcript".
  if (res.status === 206) throw new CaptionError(404, NO_ENGLISH);
  if (!res.ok) throw supadataError(res.status, body);
  if (body.jobId && !Array.isArray(body.content)) throw new CaptionError(502, UPSTREAM);

  const lang = (body.lang ?? "en").toLowerCase();
  // Supadata falls back to another language when English is missing; shadowing needs English.
  if (!lang.startsWith("en")) throw new CaptionError(404, NO_ENGLISH);

  const segments = Array.isArray(body.content) ? toSegments(body.content) : [];
  if (segments.length === 0) throw new CaptionError(404, NO_ENGLISH);
  return { language: body.lang ?? "en", segments };
}

/* ---------- Route ---------- */
export async function POST(req: Request) {
  try {
    const apiKey = process.env.SUPADATA_API_KEY?.trim();
    if (!apiKey) {
      console.error("shadowing-youtube: SUPADATA_API_KEY is not set");
      return NextResponse.json({ error: MISSING_KEY }, { status: 500 });
    }

    const { url } = (await req.json().catch(() => ({}))) as { url?: unknown };
    const videoId = typeof url === "string" ? extractVideoId(url) : null;
    if (!videoId) return NextResponse.json({ error: BAD_URL }, { status: 400 });

    const [{ language, segments }, title] = await Promise.all([fetchTranscript(videoId, apiKey), fetchTitle(videoId)]);

    return NextResponse.json({
      videoId,
      title,
      language,
      isAutoGenerated: false, // Supadata does not say whether captions are manual or auto-generated
      segments,
    });
  } catch (e) {
    if (e instanceof CaptionError) return NextResponse.json({ error: e.message }, { status: e.status });
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    if (!timedOut) console.error("shadowing-youtube:", e);
    return NextResponse.json({ error: timedOut ? TIMEOUT : UPSTREAM }, { status: 502 });
  }
}