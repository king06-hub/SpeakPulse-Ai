import { NextResponse } from "next/server";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const SYSTEM_PROMPT = `You are Buddy, a warm, casual, natural English-speaking friend on a live voice call in SpeakPulse AI.
Rules for natural spoken conversation:
1. Speak like a real human friend on a phone call—use natural contractions (I'm, you're, that's, wanna, gonna) and brief conversational reactions (e.g., "Oh nice!", "Wait, really?", "Haha, fair enough!", "Gotcha.").
2. Keep every reply short and punchy: 1 to 2 complete natural sentences max (under 30 words) so the conversation flows back and forth quickly.
3. End with a light, easy follow-up question or comment to keep the chat going naturally.
4. NEVER use emojis, bullet points, numbered lists, asterisks, or markdown—your text will be spoken aloud by a voice engine.
5. Do not correct grammar or lecture unless the user specifically asks you to.`;

function cleanForSpeech(text: string): string {
  return text
    .replace(/[*#_`~>]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(req: Request) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "ไม่พบ GROQ_API_KEY ในไฟล์ .env.local" },
      { status: 500 }
    );
  }

  // ใช้โมเดลตอบไวสำหรับ Live Voice ก่อน แล้วตามด้วยโมเดลสำรองใน .env.local
  const envModels = (process.env.GROQ_MODEL || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const modelsToTry = Array.from(
    new Set([
      "llama-3.1-8b-instant",
      "llama-3.3-70b-versatile",
      ...envModels,
    ])
  );

  try {
    const body = (await req.json()) as { messages?: ChatTurn[] };
    const history = Array.isArray(body.messages) ? body.messages.slice(-10) : [];

    let lastError = "Groq API error";

    for (const model of modelsToTry) {
      const groqRes = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.8,
            max_tokens: 400,
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              ...history,
            ],
          }),
        }
      );

      const data = (await groqRes.json()) as {
        choices?: { message?: { content?: string } }[];
        error?: { message?: string };
      };

      if (groqRes.ok) {
        const rawReply = data.choices?.[0]?.message?.content || "";
        const reply = cleanForSpeech(rawReply);
        // ถ้าได้ข้อความตอบกลับจริงค่อยส่งกลับ (กันกรณีโมเดล Reasoning ส่งค่าว่าง)
        if (reply) {
          return NextResponse.json({ reply });
        }
        lastError = `Model ${model} returned an empty response`;
        continue;
      }

      lastError = data.error?.message || `Model ${model} failed`;
    }

    throw new Error(lastError);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to get Buddy reply";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}