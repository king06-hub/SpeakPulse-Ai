"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWhisperRecorder, type WhisperError } from "@/lib/useWhisperRecorder";

type CallPhase = "idle" | "listening" | "processing" | "speaking";

interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

interface FreeTalkLiveCallProps {
  /** Lets the parent page disable its own mic while a call is running. */
  onActiveChange?: (active: boolean) => void;
}

const SILENCE_AUTO_SEND_MS = 2200;

function microphoneMessage(error: WhisperError): string {
  switch (error.code) {
    case "permission":
      return "กรุณาอนุญาตการใช้ไมโครโฟนบนเบราว์เซอร์";
    case "no-mic":
      return "ไม่พบไมโครโฟน กรุณาตรวจสอบอุปกรณ์";
    case "unsupported":
      return "เบราว์เซอร์นี้ไม่รองรับการบันทึกเสียง กรุณาใช้เบราว์เซอร์รุ่นล่าสุดผ่าน HTTPS";
    case "recording":
      return "เปิดไมโครโฟนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
    default:
      return error.message;
  }
}

const PREFERRED_VOICE_KEYWORDS = [
  "Aria Online",
  "Jenny Online",
  "Guy Online",
  "Google US English",
  "Google UK English Female",
  "Google UK English Male",
  "Samantha",
  "Daniel",
  "Natural",
];

function scoreVoice(v: SpeechSynthesisVoice): number {
  let score = 0;
  if (v.lang.toLowerCase().startsWith("en-us")) score += 20;
  else if (v.lang.toLowerCase().startsWith("en")) score += 10;

  for (let i = 0; i < PREFERRED_VOICE_KEYWORDS.length; i++) {
    if (v.name.includes(PREFERRED_VOICE_KEYWORDS[i])) {
      score += 50 - i * 3;
      break;
    }
  }
  return score;
}

function splitIntoNaturalSentences(text: string): string[] {
  const matches = text.match(/[^.!?]+[.!?]*/g);
  if (!matches) return [text.trim()].filter(Boolean);
  return matches.map((s) => s.trim()).filter(Boolean);
}

export default function FreeTalkLiveCall({ onActiveChange }: FreeTalkLiveCallProps) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [error, setError] = useState<string>("");
  const [userText, setUserText] = useState<string>("");
  const [buddyText, setBuddyText] = useState<string>("");
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>("");

  const activeRef = useRef<boolean>(false);
  const callIdRef = useRef<number>(0); // a reply from an earlier call is ignored
  const speechTokenRef = useRef<number>(0); // events from cancelled speech are ignored
  const requestRef = useRef<AbortController | null>(null);
  const speechFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentenceGapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyRef = useRef<ChatTurn[]>([]);
  const selectedVoiceURIRef = useRef<string>("");
  const startListeningRef = useRef<() => void>(() => {});
  const handleTranscriptRef = useRef<(text: string) => void>(() => {});
  const endCallRef = useRef<() => void>(() => {});

  const {
    isRecording,
    micLevel,
    hasSpeech,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useWhisperRecorder({
    autoStopSilenceMs: SILENCE_AUTO_SEND_MS,
    noSpeechTimeoutMs: 10_000,
    onStop: () => setPhase("processing"),
    onTranscript: (text) => handleTranscriptRef.current(text),
    // ยังไม่ได้พูด ให้เปิดฟังต่ออัตโนมัติ
    onNoSpeech: () => startListeningRef.current(),
    onError: (micError) => {
      if (!activeRef.current) return;
      if (micError.code === "transcription") {
        setError(micError.message);
        startListeningRef.current();
      } else {
        endCallRef.current();
        setError(microphoneMessage(micError));
      }
    },
  });

  useEffect(() => {
    selectedVoiceURIRef.current = selectedVoiceURI;
  }, [selectedVoiceURI]);

  // โหลดรายการเสียงภาษาอังกฤษและเลือกเสียงที่เป็นธรรมชาติที่สุดให้อัตโนมัติ
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const loadVoices = () => {
      const all = window.speechSynthesis.getVoices();
      const enVoices = all
        .filter((v) => v.lang.toLowerCase().startsWith("en"))
        .sort((a, b) => scoreVoice(b) - scoreVoice(a));

      setVoices(enVoices);
      if (enVoices.length > 0 && !selectedVoiceURIRef.current) {
        setSelectedVoiceURI(enVoices[0].voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;

    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const stopAudioOutput = useCallback(() => {
    speechTokenRef.current += 1;
    if (speechFallbackTimerRef.current) {
      clearTimeout(speechFallbackTimerRef.current);
      speechFallbackTimerRef.current = null;
    }
    if (sentenceGapTimerRef.current) {
      clearTimeout(sentenceGapTimerRef.current);
      sentenceGapTimerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  // พูดตอบกลับทีละประโยคพร้อมโทนเสียงและจังหวะเว้นวรรคแบบมนุษย์
  const speakNaturally = useCallback(
    (fullReply: string) => {
      if (!activeRef.current) return;

      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        startListeningRef.current();
        return;
      }

      stopAudioOutput();
      setPhase("speaking");
      setBuddyText(fullReply);

      const sentences = splitIntoNaturalSentences(fullReply);
      const allVoices = window.speechSynthesis.getVoices();
      const chosenVoice =
        allVoices.find((v) => v.voiceURI === selectedVoiceURIRef.current) ||
        allVoices.find((v) => v.lang.toLowerCase().startsWith("en")) ||
        null;

      let idx = 0;
      const token = speechTokenRef.current;
      const isCurrent = () => activeRef.current && token === speechTokenRef.current;

      const finishSpeakingTurn = () => {
        if (isCurrent()) startListeningRef.current();
      };

      const speakNextSentence = () => {
        if (!isCurrent()) return;
        if (idx >= sentences.length) {
          finishSpeakingTurn();
          return;
        }

        const sentence = sentences[idx];
        idx += 1;

        const utter = new SpeechSynthesisUtterance(sentence);
        utter.lang = chosenVoice?.lang || "en-US";
        if (chosenVoice) utter.voice = chosenVoice;

        // ปรับน้ำเสียงตามรูปประโยคให้ฟังดูมีชีวิตชีวา
        if (sentence.endsWith("?")) {
          utter.pitch = 1.06;
          utter.rate = 1.02;
        } else if (sentence.endsWith("!")) {
          utter.pitch = 1.05;
          utter.rate = 1.05;
        } else {
          utter.pitch = 1.0;
          utter.rate = 1.0;
        }

        utter.onend = () => {
          if (!isCurrent()) return;
          if (idx < sentences.length) {
            // เว้นจังหวะหายใจสั้นๆ 120ms ระหว่างประโยค
            sentenceGapTimerRef.current = setTimeout(speakNextSentence, 120);
          } else {
            finishSpeakingTurn();
          }
        };

        utter.onerror = () => {
          finishSpeakingTurn();
        };

        window.speechSynthesis.speak(utter);
      };

      // ตัวกันเหนียวกรณีเบราว์เซอร์บางตัวไม่ยิง event onend
      const estimatedMs = Math.max(3500, fullReply.length * 95 + 1500);
      speechFallbackTimerRef.current = setTimeout(finishSpeakingTurn, estimatedMs);

      speakNextSentence();
    },
    [stopAudioOutput]
  );

  // ส่งข้อความที่ถอดเสียงแล้วไปให้ Groq ตอบกลับ
  const sendToBuddy = useCallback(
    async (userSpeech: string) => {
      if (!activeRef.current) return;
      const callId = callIdRef.current;
      const isStale = () => !activeRef.current || callId !== callIdRef.current;

      setPhase("processing");
      setError("");
      setUserText(userSpeech);

      const nextHistory: ChatTurn[] = [
        ...historyRef.current,
        { role: "user", content: userSpeech },
      ];
      const controller = new AbortController();
      requestRef.current = controller;

      try {
        const res = await fetch("/api/freetalk-voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: nextHistory }),
          signal: controller.signal,
        });

        const data = (await res.json()) as { reply?: string; error?: string };
        if (!res.ok || !data.reply) {
          throw new Error(data.error || "Buddy couldn't respond right now.");
        }

        if (isStale()) return;

        historyRef.current = [...nextHistory, { role: "assistant", content: data.reply }];
        speakNaturally(data.reply);
      } catch (err) {
        if (isStale()) return;
        const msg =
          err instanceof Error ? err.message : "เกิดข้อผิดพลาดในการเชื่อมต่อ";
        setError(msg);
        startListeningRef.current();
      }
    },
    [speakNaturally]
  );

  // เปิดไมค์บันทึกเสียงผู้ใช้
  const startListening = useCallback(() => {
    if (!activeRef.current) return;

    stopAudioOutput();
    setPhase("listening");

    // ส่งคำตอบล่าสุดของ Buddy เป็นบริบทให้ Whisper ถอดเสียงแม่นขึ้น
    const lastReply = [...historyRef.current].reverse().find((t) => t.role === "assistant");
    void startRecording({ prompt: lastReply?.content });
  }, [startRecording, stopAudioOutput]);

  const startCall = useCallback(() => {
    setError("");
    setBuddyText("");
    setUserText("");
    historyRef.current = [];
    callIdRef.current += 1;
    activeRef.current = true;
    startListening();
  }, [startListening]);

  const endCall = useCallback(() => {
    activeRef.current = false;
    requestRef.current?.abort();
    cancelRecording();
    stopAudioOutput();
    setUserText("");
    setPhase("idle");
  }, [cancelRecording, stopAudioOutput]);

  useEffect(() => {
    startListeningRef.current = startListening;
    handleTranscriptRef.current = (text) => void sendToBuddy(text);
    endCallRef.current = endCall;
  }, [startListening, sendToBuddy, endCall]);

  // แตะวงกลมเพื่อขัดจังหวะ (Barge-in) หรือกดส่งคำพูดทันที
  const handleOrbTap = useCallback(() => {
    if (phase === "speaking") {
      startListening();
    } else if (phase === "listening" && hasSpeech) {
      void stopRecording();
    }
  }, [phase, hasSpeech, startListening, stopRecording]);

  // the recorder releases the microphone itself on unmount
  useEffect(() => {
    return () => {
      activeRef.current = false;
      requestRef.current?.abort();
      stopAudioOutput();
    };
  }, [stopAudioOutput]);

  const isActive = phase !== "idle";

  useEffect(() => {
    if (!isActive) return;
    onActiveChange?.(true);
    return () => onActiveChange?.(false);
  }, [isActive, onActiveChange]);

  const isHearingUser = phase === "listening" && hasSpeech;
  const level = phase === "listening" && isRecording ? micLevel : 0;

  const statusLabel =
    phase === "listening"
      ? !isRecording
        ? "Opening microphone…"
        : hasSpeech
        ? "Listening… (tap orb to send now)"
        : "Listening… speak naturally"
      : phase === "processing"
      ? "Transcribing & thinking…"
      : "Buddy is speaking… (tap orb to interrupt)";

  return (
    <div className="w-full">
      {!isActive && (
        <div className="flex flex-col items-start gap-2">
          <button
            type="button"
            onClick={startCall}
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 px-4 py-2 text-sm font-semibold text-white shadow-lg transition hover:opacity-90 active:scale-95"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-white animate-pulse" />
            Start Live Voice Call
          </button>
          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>
      )}

      {isActive && (
        <div className="mt-3 flex flex-col items-center justify-between gap-5 rounded-2xl border border-white/10 bg-zinc-950/90 p-6 text-white shadow-2xl backdrop-blur">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-zinc-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
              Live Voice Call (Fast Mode)
            </div>

            {voices.length > 0 && (
              <select
                aria-label="Buddy Voice"
                value={selectedVoiceURI}
                onChange={(e) => setSelectedVoiceURI(e.target.value)}
                className="max-w-[210px] truncate rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-zinc-200 outline-none focus:border-indigo-400"
              >
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI} className="bg-zinc-900">
                    {v.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* วงกลม Orb แสดงสถานะ + แตะเพื่อขัดจังหวะหรือส่งทันที */}
          <button
            type="button"
            onClick={handleOrbTap}
            title={
              phase === "speaking"
                ? "Tap to interrupt Buddy"
                : "Tap to send immediately"
            }
            className="group relative flex h-36 w-36 cursor-pointer items-center justify-center focus:outline-none"
          >
            <div
              className={`absolute inset-0 rounded-full blur-2xl transition-all duration-150 ${
                phase === "speaking"
                  ? "scale-125 bg-purple-500/50 animate-pulse"
                  : phase === "processing"
                  ? "scale-105 bg-amber-400/40 animate-pulse"
                  : isHearingUser
                  ? "bg-emerald-400/50"
                  : "bg-sky-500/35 animate-pulse"
              }`}
              style={phase === "listening" ? { transform: `scale(${1 + level * 0.45})` } : undefined}
            />
            <div
              className={`relative h-24 w-24 rounded-full bg-gradient-to-br shadow-inner transition-transform duration-150 ${
                phase === "speaking"
                  ? "scale-110 from-purple-400 via-fuchsia-500 to-indigo-600 group-hover:scale-105"
                  : phase === "processing"
                  ? "scale-95 from-amber-400 to-orange-500 animate-bounce"
                  : isHearingUser
                  ? "from-emerald-400 via-teal-500 to-sky-600"
                  : "from-sky-400 via-indigo-500 to-purple-600"
              }`}
              style={phase === "listening" ? { transform: `scale(${1 + level * 0.2})` } : undefined}
            />
          </button>

          {/* ข้อความสถานะและคำพูดสด */}
          <div className="flex min-h-[4.5rem] max-w-md flex-col items-center text-center">
            <p className="text-sm font-semibold text-zinc-100">{statusLabel}</p>
            {phase === "listening" && (
              <div aria-hidden="true" className="mt-2 h-1.5 w-40 overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-[width] duration-100"
                  style={{ width: `${Math.round(level * 100)}%` }}
                />
              </div>
            )}
            {userText && (
              <p className="mt-1.5 text-xs text-sky-300">
                You: “{userText}”
              </p>
            )}
            {buddyText && (
              <p className="mt-1.5 text-xs text-purple-300">
                Buddy: “{buddyText}”
              </p>
            )}
            {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
          </div>

          {/* ปุ่มควบคุม */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            {isHearingUser && (
              <button
                type="button"
                onClick={() => void stopRecording()}
                className="rounded-full bg-sky-500/20 px-5 py-2.5 text-sm font-medium text-sky-300 ring-1 ring-sky-400/40 transition hover:bg-sky-500/30 active:scale-95"
              >
                Send Now
              </button>
            )}

            {phase === "speaking" && (
              <button
                type="button"
                onClick={handleOrbTap}
                className="rounded-full bg-white/10 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/20"
              >
                Interrupt
              </button>
            )}

            <button
              type="button"
              onClick={endCall}
              className="rounded-full bg-red-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md transition hover:bg-red-500 active:scale-95"
            >
              End Call
            </button>
          </div>
        </div>
      )}
    </div>
  );
}