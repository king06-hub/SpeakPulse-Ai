import { NextResponse } from "next/server";

const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const MODEL = "whisper-large-v3-turbo";
/** Groq's direct-upload limit on the free tier. Your host may enforce a lower request body limit. */
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
/** Whisper reads at most 224 prompt tokens. About 600 characters of English stays safely below that. */
const MAX_PROMPT_CHARS = 600;
const UPSTREAM_TIMEOUT_MS = 45_000;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Groq detects the audio format from the file extension, so the name must match the content. */
function fileNameFor(mimeType: string): string {
  if (mimeType.includes("mp4") || mimeType.includes("m4a") || mimeType.includes("aac")) return "speech.mp4";
  if (mimeType.includes("ogg")) return "speech.ogg";
  if (mimeType.includes("wav")) return "speech.wav";
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "speech.mp3";
  return "speech.webm";
}

export async function POST(request: Request) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error("[transcribe] GROQ_API_KEY is not set");
    return fail("Speech transcription is not configured on the server.", 500);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("Expected multipart/form-data with an audio file.", 400);
  }

  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return fail("No audio was received.", 400);
  if (file.size > MAX_AUDIO_BYTES) return fail("The recording is too large. Please record a shorter clip.", 413);

  const promptValue = form.get("prompt");
  // Keep the END of a long prompt: the most recent context is the most useful.
  const prompt = typeof promptValue === "string" ? promptValue.trim().slice(-MAX_PROMPT_CHARS) : "";

  const upstream = new FormData();
  upstream.append("file", file, fileNameFor(file.type));
  upstream.append("model", MODEL);
  upstream.append("language", "en");
  upstream.append("response_format", "json");
  upstream.append("temperature", "0");
  if (prompt) upstream.append("prompt", prompt);

  try {
    const res = await fetch(GROQ_TRANSCRIBE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` }, // fetch sets the multipart boundary itself
      body: upstream,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error(`[transcribe] Groq returned ${res.status}: ${detail.slice(0, 500)}`);
      if (res.status === 429) return fail("Too many requests right now. Please wait a moment and try again.", 429);
      if (res.status === 400) return fail("The audio could not be processed. Please record it again.", 400);
      return fail("The transcription service is unavailable. Please try again.", 502);
    }

    const data = (await res.json()) as { text?: unknown };
    if (typeof data.text !== "string") return fail("The transcription service returned an unexpected response.", 502);

    return NextResponse.json({ text: data.text.trim() });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    console.error("[transcribe] request failed:", err);
    return timedOut
      ? fail("Transcription took too long. Please try again.", 504)
      : fail("Could not reach the transcription service. Please try again.", 502);
  }
}