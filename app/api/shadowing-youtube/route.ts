import { NextResponse } from "next/server";


type Segment = { start: number; duration: number; text: string };
type CaptionTrack = { baseUrl?: string; languageCode?: string; kind?: string };
type PlayerResponse = {
  playabilityStatus?: { status?: string; reason?: string };
  videoDetails?: { title?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
};
type Json3 = { events?: { tStartMs?: number; dDurationMs?: number; segs?: { utf8?: string }[] }[] };

class CaptionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const PLAYER_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
const ANDROID_VERSION = "20.10.38";
const ANDROID_UA = `com.google.android.youtube/${ANDROID_VERSION} (Linux; U; Android 14) gzip`;
const MAX_SEGMENTS = 2000;

const BAD_URL = "ลิงก์ YouTube ไม่ถูกต้อง กรุณาวางลิงก์แบบ youtube.com/watch?v=… หรือ youtu.be/…";
const NOT_FOUND = "ไม่พบวิดีโอนี้ วิดีโอถูกลบ หรือเป็นวิดีโอส่วนตัว";
const RESTRICTED = "วิดีโอนี้เล่นไม่ได้ (จำกัดอายุ ต้องล็อกอิน หรือถูกจำกัดในบางประเทศ) ลองใช้วิดีโออื่น";
const NO_CAPTIONS = "วิดีโอนี้ไม่มีคำบรรยายภาษาอังกฤษ หรือเจ้าของปิดคำบรรยายไว้ ลองเลือกวิดีโอที่เปิดซับ (CC) ภาษาอังกฤษ";
const UPSTREAM = "ดึงคำบรรยายจาก YouTube ไม่สำเร็จในตอนนี้ กรุณาลองใหม่อีกครั้งในอีกสักครู่";

function extractVideoId(input: string): string | null {
  const raw = input.trim();
  if (/^[\w-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    let id: string | null = null;
    if (host === "youtu.be") {
      id = u.pathname.slice(1).split("/")[0] || null;
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      id = u.searchParams.get("v");
      if (!id) id = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1] ?? null;
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** YouTube's XML captions are escaped twice (e.g. "It&amp;#39;s"), so decode twice. */
const decodeXmlText = (raw: string) => decodeEntities(decodeEntities(raw.replace(/<[^>]+>/g, "")));
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const isNoise = (s: string) => s === "" || /^[[(♪♫\s].*[\])♪♫\s]$/.test(s) && s.length < 24;
const round2 = (n: number) => Math.round(n * 100) / 100;

async function fetchPlayer(videoId: string): Promise<PlayerResponse> {
  const res = await fetch(PLAYER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": ANDROID_UA, "Accept-Language": "en-US,en;q=0.9" },
    body: JSON.stringify({
      context: { client: { clientName: "ANDROID", clientVersion: ANDROID_VERSION, androidSdkVersion: 34, hl: "en", gl: "US" } },
      videoId, contentCheckOk: true, racyCheckOk: true,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new CaptionError(502, UPSTREAM);
  return (await res.json()) as PlayerResponse;
}

/** Manual English captions first, then auto-generated English. */
function pickTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const en = tracks.filter((t) => t.baseUrl && t.languageCode?.toLowerCase().startsWith("en"));
  const manual = en.filter((t) => t.kind !== "asr");
  const order = ["en", "en-us", "en-gb"];
  for (const code of order) {
    const hit = manual.find((t) => t.languageCode?.toLowerCase() === code);
    if (hit) return hit;
  }
  return manual[0] ?? en.find((t) => t.languageCode?.toLowerCase() === "en") ?? en[0] ?? null;
}

function parseJson3(body: string): Segment[] | null {
  let data: Json3;
  try { data = JSON.parse(body) as Json3; } catch { return null; }
  if (!Array.isArray(data.events)) return null;
  const out: Segment[] = [];
  for (const ev of data.events) {
    if (!ev.segs || typeof ev.tStartMs !== "number") continue;
    const text = tidy(ev.segs.map((s) => s.utf8 ?? "").join(""));
    if (isNoise(text)) continue;
    out.push({ start: round2(ev.tStartMs / 1000), duration: round2((ev.dDurationMs ?? 2000) / 1000), text });
  }
  return out;
}

/** Fallback for the XML caption formats: <text start dur> and <p t d>. */
function parseXml(body: string): Segment[] {
  const out: Segment[] = [];
  for (const m of body.matchAll(/<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = tidy(decodeXmlText(m[3]));
    if (!isNoise(text)) out.push({ start: round2(Number(m[1])), duration: round2(Number(m[2] ?? 2)), text });
  }
  if (out.length) return out;
  for (const m of body.matchAll(/<p\s+t="(\d+)"(?:\s+d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g)) {
    const text = tidy(decodeXmlText(m[3]));
    if (!isNoise(text)) out.push({ start: round2(Number(m[1]) / 1000), duration: round2(Number(m[2] ?? 2000) / 1000), text });
  }
  return out;
}

export async function POST(req: Request) {
  try {
    const { url } = (await req.json().catch(() => ({}))) as { url?: unknown };
    const videoId = typeof url === "string" ? extractVideoId(url) : null;
    if (!videoId) return NextResponse.json({ error: BAD_URL }, { status: 400 });

    const player = await fetchPlayer(videoId);
    const status = player.playabilityStatus?.status;
    if (status && status !== "OK") {
      const reason = (player.playabilityStatus?.reason ?? "").toLowerCase();
      if (status === "ERROR" || reason.includes("unavailable") || reason.includes("removed") || reason.includes("private")) {
        throw new CaptionError(404, NOT_FOUND);
      }
      throw new CaptionError(403, RESTRICTED);
    }

    const track = pickTrack(player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []);
    if (!track?.baseUrl) throw new CaptionError(404, NO_CAPTIONS);

    const captionUrl = new URL(track.baseUrl);
    captionUrl.searchParams.set("fmt", "json3");
    const capRes = await fetch(captionUrl, { headers: { "User-Agent": ANDROID_UA }, signal: AbortSignal.timeout(15000) });
    if (!capRes.ok) throw new CaptionError(502, UPSTREAM);
    const body = await capRes.text();

    const segments = (parseJson3(body) ?? parseXml(body)).slice(0, MAX_SEGMENTS);
    if (segments.length === 0) throw new CaptionError(404, NO_CAPTIONS);

    return NextResponse.json({
      videoId,
      title: player.videoDetails?.title ?? "YouTube video",
      language: track.languageCode ?? "en",
      isAutoGenerated: track.kind === "asr",
      segments,
    });
  } catch (e) {
    if (e instanceof CaptionError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("shadowing-youtube:", e);
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return NextResponse.json({ error: timedOut ? "YouTube ตอบช้าเกินไป กรุณาลองใหม่อีกครั้ง" : UPSTREAM }, { status: 502 });
  }
}