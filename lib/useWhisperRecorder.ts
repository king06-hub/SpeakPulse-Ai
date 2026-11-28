"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type WhisperErrorCode = "unsupported" | "permission" | "no-mic" | "recording" | "transcription";

export interface WhisperError {
  code: WhisperErrorCode;
  message: string;
}

export interface UseWhisperRecorderOptions {
  /** Stop automatically after this much silence following speech. `0` (default) = manual stop only. */
  autoStopSilenceMs?: number;
  /** Discard the recording if no speech starts within this time. Default: 8000 with auto-stop, otherwise off. */
  noSpeechTimeoutMs?: number;
  /** Safety limit: the recording is stopped and transcribed when it is reached. Default: 10 minutes. */
  maxDurationMs?: number;
  /** Set to `false` if the UI does not show `micLevel` (avoids re-rendering about 10 times a second). */
  trackMicLevel?: boolean;
  /** Called with every non-empty transcript, after both manual and automatic stops. */
  onTranscript?: (text: string) => void;
  /** Called when recording ends and the upload is about to start. */
  onStop?: () => void;
  /** Called when there was nothing to transcribe (silence, or an empty result). */
  onNoSpeech?: () => void;
  onError?: (error: WhisperError) => void;
}

export interface StartRecordingOptions {
  /** Context hint for Whisper, e.g. the question the learner is answering. */
  prompt?: string;
}

export interface WhisperRecorder {
  isRecording: boolean;
  isTranscribing: boolean;
  /** Current input volume, 0..1. */
  micLevel: number;
  /** True once speech has been detected in the current recording. */
  hasSpeech: boolean;
  /** True when the last upload failed and its audio is still available. */
  canRetry: boolean;
  /** Resolves `true` once the microphone is actually recording. */
  startRecording: (options?: StartRecordingOptions) => Promise<boolean>;
  /** Stops and transcribes. Resolves with the transcript, or "" if there is none. */
  stopRecording: () => Promise<string>;
  /** Stops and throws everything away, including a transcription that is still running. */
  cancelRecording: () => void;
  retryTranscription: () => Promise<string>;
}

interface Session {
  prompt: string;
  recorder: MediaRecorder | null;
  stream: MediaStream | null;
  source: MediaStreamAudioSourceNode | null;
  timer: ReturnType<typeof setInterval> | null;
  chunks: Blob[];
  stopping: boolean;
  /** True once the volume meter has read real audio data. */
  metered: boolean;
  peak: number;
  speechDetected: boolean;
  controller: AbortController;
  done: Promise<string>;
  resolve: (text: string) => void;
}

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
const AUDIO_BITS_PER_SECOND = 32_000; // plenty for speech, keeps uploads small
const TICK_MS = 50;
const NOISE_WINDOW_TICKS = 60; // 3 seconds
const MIN_SPEECH_RMS = 0.01;
const MAX_SPEECH_THRESHOLD = 0.05;
const SPEECH_START_TICKS = 3; // 150 ms of sound before it counts as speech (ignores clicks)
const UPLOAD_TIMEOUT_MS = 60_000;

/** One AudioContext for the whole app. Browsers limit how many can exist, and iOS only unlocks it on a tap. */
let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  const w = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = typeof AudioContext !== "undefined" ? AudioContext : w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioContext || sharedAudioContext.state === "closed") sharedAudioContext = new Ctor();
    if (sharedAudioContext.state !== "running") void sharedAudioContext.resume().catch(() => {});
    return sharedAudioContext;
  } catch {
    return null;
  }
}

function createSession(prompt: string): Session {
  let resolve: (text: string) => void = () => {};
  const done = new Promise<string>((r) => {
    resolve = r;
  });
  return {
    prompt,
    recorder: null,
    stream: null,
    source: null,
    timer: null,
    chunks: [],
    stopping: false,
    metered: false,
    peak: 0,
    speechDetected: false,
    controller: new AbortController(),
    done,
    resolve,
  };
}

function stopMeter(session: Session) {
  if (session.timer) clearInterval(session.timer);
  session.timer = null;
  session.source?.disconnect();
  session.source = null;
}

function releaseMicrophone(session: Session) {
  stopMeter(session);
  session.stream?.getTracks().forEach((track) => track.stop());
  session.stream = null;
}

/** Silent audio is never uploaded: Whisper tends to invent text for it. */
const hasAudibleInput = (s: Session) => !s.metered || s.speechDetected || s.peak >= MIN_SPEECH_RMS;

function microphoneError(err: unknown): WhisperError {
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return { code: "permission", message: "Microphone permission was denied." };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return { code: "no-mic", message: "No microphone was found." };
  }
  return { code: "recording", message: "The microphone could not be started." };
}

async function uploadAudio(audio: Blob, prompt: string, signal: AbortSignal): Promise<string> {
  const extension = audio.type.includes("mp4") ? "mp4" : audio.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("file", audio, `speech.${extension}`);
  if (prompt) form.append("prompt", prompt);

  const res = await fetch("/api/transcribe", { method: "POST", body: form, signal });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok || typeof data.text !== "string") {
    throw new Error(data.error || "Transcription failed. Please try again.");
  }
  return data.text.trim();
}

export function useWhisperRecorder(options: UseWhisperRecorderOptions = {}): WhisperRecorder {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [hasSpeech, setHasSpeech] = useState(false);
  const [canRetry, setCanRetry] = useState(false);

  const sessionRef = useRef<Session | null>(null);
  const failedRef = useRef<{ audio: Blob; prompt: string } | null>(null);
  const optionsRef = useRef<UseWhisperRecorderOptions>(options);

  // Callbacks always see the latest render's state.
  useEffect(() => {
    optionsRef.current = options;
  });

  const resetIndicators = useCallback(() => {
    setIsRecording(false);
    setMicLevel(0);
    setHasSpeech(false);
  }, []);

  /** Uploads the audio for the current session. Results from a cancelled session are ignored. */
  const transcribe = useCallback(async (session: Session, audio: Blob) => {
    setIsTranscribing(true);
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      session.controller.abort();
    }, UPLOAD_TIMEOUT_MS);

    try {
      const text = await uploadAudio(audio, session.prompt, session.controller.signal);
      if (sessionRef.current !== session) return;
      // Free the recorder before the callbacks run, so they can start the next recording.
      sessionRef.current = null;
      setIsTranscribing(false);
      if (text) optionsRef.current.onTranscript?.(text);
      else optionsRef.current.onNoSpeech?.();
      session.resolve(text);
    } catch (err) {
      if (sessionRef.current !== session) return;
      sessionRef.current = null;
      setIsTranscribing(false);
      failedRef.current = { audio, prompt: session.prompt };
      setCanRetry(true);
      const message = timedOut
        ? "Transcription took too long. Please try again."
        : err instanceof Error
          ? err.message
          : "Transcription failed. Please try again.";
      optionsRef.current.onError?.({ code: "transcription", message });
      session.resolve("");
    } finally {
      clearTimeout(timeout);
    }
  }, []);

  /** Runs when the MediaRecorder has delivered all of its audio. */
  const finishSession = useCallback(
    (session: Session) => {
      releaseMicrophone(session);
      if (sessionRef.current !== session) return;
      resetIndicators();

      const type = session.recorder?.mimeType || session.chunks[0]?.type || "audio/webm";
      const audio = new Blob(session.chunks, { type });

      if (audio.size === 0 || !hasAudibleInput(session)) {
        sessionRef.current = null;
        setIsTranscribing(false);
        optionsRef.current.onNoSpeech?.();
        session.resolve("");
        return;
      }
      // The browser ended the recording itself (e.g. the mic was unplugged), so announce the stop here.
      if (!session.stopping) optionsRef.current.onStop?.();
      if (sessionRef.current !== session) return;
      void transcribe(session, audio);
    },
    [resetIndicators, transcribe],
  );

  const cancelRecording = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null;
    failedRef.current = null;
    setCanRetry(false);
    setIsTranscribing(false);
    resetIndicators();
    if (!session) return;

    session.controller.abort();
    const { recorder } = session;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    releaseMicrophone(session);
    session.resolve("");
  }, [resetIndicators]);

  const stopRecording = useCallback((): Promise<string> => {
    const session = sessionRef.current;
    if (!session) return Promise.resolve("");
    // Still waiting for microphone permission: there is nothing to transcribe yet.
    if (!session.recorder) {
      cancelRecording();
      return session.done;
    }
    if (session.stopping) return session.done;

    session.stopping = true;
    stopMeter(session);
    resetIndicators();
    if (hasAudibleInput(session)) {
      setIsTranscribing(true);
      optionsRef.current.onStop?.();
    }
    // The callback above may have cancelled this session.
    if (sessionRef.current === session && session.recorder.state !== "inactive") session.recorder.stop();
    return session.done;
  }, [cancelRecording, resetIndicators]);

  const startRecording = useCallback(
    async (startOptions: StartRecordingOptions = {}): Promise<boolean> => {
      if (sessionRef.current) return false; // already starting, recording or transcribing

      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        optionsRef.current.onError?.({
          code: "unsupported",
          message: "Audio recording is not supported here. Use a current browser over HTTPS.",
        });
        return false;
      }

      const session = createSession(startOptions.prompt?.trim() ?? "");
      sessionRef.current = session;
      failedRef.current = null;
      setCanRetry(false);
      // Must happen before the first `await`, while we are still inside the user's tap.
      const audioContext = getAudioContext();

      let analyser: AnalyserNode | null = null;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (sessionRef.current !== session) {
          stream.getTracks().forEach((track) => track.stop()); // cancelled during the permission prompt
          return false;
        }
        session.stream = stream;

        const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
        const recorder = new MediaRecorder(stream, {
          audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
          ...(mimeType ? { mimeType } : {}),
        });
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) session.chunks.push(event.data);
        };
        recorder.onstop = () => finishSession(session);
        recorder.onerror = () => {
          if (sessionRef.current !== session) return;
          cancelRecording();
          optionsRef.current.onError?.({ code: "recording", message: "Recording stopped unexpectedly." });
        };
        recorder.start(1000);
        session.recorder = recorder;

        if (audioContext) {
          try {
            analyser = audioContext.createAnalyser();
            analyser.fftSize = 2048;
            session.source = audioContext.createMediaStreamSource(stream);
            session.source.connect(analyser);
          } catch {
            analyser = null; // recording still works, with manual stop only
          }
        }
      } catch (err) {
        if (sessionRef.current !== session) return false;
        cancelRecording();
        optionsRef.current.onError?.(microphoneError(err));
        return false;
      }

      setIsRecording(true);

      const startedAt = performance.now();
      const samples = analyser ? new Float32Array(analyser.fftSize) : null;
      const recentLevels: number[] = [];
      let loudTicks = 0;
      let lastVoiceAt = startedAt;
      let tick = 0;

      session.timer = setInterval(() => {
        if (sessionRef.current !== session) return;
        const {
          autoStopSilenceMs = 0,
          noSpeechTimeoutMs = autoStopSilenceMs > 0 ? 8000 : 0,
          maxDurationMs = 10 * 60 * 1000,
          trackMicLevel = true,
        } = optionsRef.current;
        const now = performance.now();

        if (now - startedAt >= maxDurationMs) {
          void stopRecording();
          return;
        }
        if (!analyser || !samples || audioContext?.state !== "running") return;

        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
        const rms = Math.sqrt(sum / samples.length);

        session.metered = true;
        session.peak = Math.max(session.peak, rms);
        tick += 1;
        if (trackMicLevel && tick % 2 === 0) setMicLevel(Math.round(Math.min(1, rms * 8) * 20) / 20);

        // Adaptive threshold: the quietest 10% of the last few seconds approximates the room noise.
        recentLevels.push(rms);
        if (recentLevels.length > NOISE_WINDOW_TICKS) recentLevels.shift();
        const noiseFloor = [...recentLevels].sort((a, b) => a - b)[Math.floor(recentLevels.length * 0.1)];
        const threshold = Math.min(MAX_SPEECH_THRESHOLD, Math.max(MIN_SPEECH_RMS, noiseFloor * 2.5));

        loudTicks = rms > threshold ? loudTicks + 1 : 0;
        if (!session.speechDetected && loudTicks >= SPEECH_START_TICKS) {
          session.speechDetected = true;
          setHasSpeech(true);
        }
        if (session.speechDetected && loudTicks >= 2) lastVoiceAt = now;

        if (session.speechDetected) {
          if (autoStopSilenceMs > 0 && now - lastVoiceAt >= autoStopSilenceMs) void stopRecording();
        } else if (noSpeechTimeoutMs > 0 && now - startedAt >= noSpeechTimeoutMs) {
          cancelRecording();
          optionsRef.current.onNoSpeech?.();
        }
      }, TICK_MS);

      return true;
    },
    [cancelRecording, finishSession, stopRecording],
  );

  const retryTranscription = useCallback((): Promise<string> => {
    const failed = failedRef.current;
    if (!failed || sessionRef.current) return Promise.resolve("");
    const session = createSession(failed.prompt);
    sessionRef.current = session;
    failedRef.current = null;
    setCanRetry(false);
    void transcribe(session, failed.audio);
    return session.done;
  }, [transcribe]);

  // Release the microphone if the component unmounts.
  useEffect(() => cancelRecording, [cancelRecording]);

  return {
    isRecording,
    isTranscribing,
    micLevel,
    hasSpeech,
    canRetry,
    startRecording,
    stopRecording,
    cancelRecording,
    retryTranscription,
  };
}