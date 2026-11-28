"use client";

import FreeTalkLiveCall from "@/components/FreeTalkLiveCall";
import ShadowingMode from "@/components/ShadowingMode";
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  ArrowLeft, BookOpen, Bookmark, MessageCircle, Star, ChevronLeft, Copy, FileText, Upload, Eye, EyeOff, Headphones, Minus, Pause, Play, Check, ChevronRight, Flame, Gauge, History, Languages, Lightbulb, Loader2,
  Lock, MessageSquare, Mic, Send, RotateCcw, Sparkles, Trophy, UserRound, Volume2, X, Zap, type LucideIcon,
} from "lucide-react";
import { STAGES, type Keyword, type Stage } from "@/lib/stages";
import { STORIES, type Story } from "@/lib/stories";
import { MAX_FILE_BYTES, compressSlideImages, extractDocxText, extractPdfSlides, extractPdfText, extractPptxSlides } from "@/lib/fileExtract";
import { supabase } from "@/lib/supabase";
import { useWhisperRecorder, type WhisperError, type WhisperRecorder } from "@/lib/useWhisperRecorder";
import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";

/* ---------- Types ---------- */
type Status = "locked" | "unlocked" | "completed";
type Feedback = { is_acceptable: boolean; feedback_th: string; better_alternative: string };
type Msg = { role: "ai" | "user"; text: string; feedback?: Feedback };
type Saved = { phrase: string; stage: number };
type CareerRecord = { stage: number; completed: boolean; clearedAt: string; msgs: Msg[] };
type StoredCareerRecord = Omit<CareerRecord, "completed"> & { completed?: boolean };
type Translation = { show: boolean; loading?: boolean; text?: string; error?: boolean };
type VocabSynonym = { word: string; note_th: string };
type VocabQuiz = {
  target_word: string; phonetic: string; meaning_th: string; scenario_context_th: string;
  sentence_with_blank: string; full_sentence: string; choices: string[];
  explanation_th: string; synonyms: VocabSynonym[];
};
type VocabHistoryItem = {
  target_word: string; phonetic: string; meaning_th: string;
  synonyms: VocabSynonym[]; full_sentence: string; practicedAt: string;
};
type NextHintResp = { keywords: { word: string; meaning_th: string }[]; example_sentence: string };
type AppView = "home" | "stages" | "story" | "storyArena" | "freetalk" | "shadowing" | "present" | "vocab" | "career" | "arena";
type CueCard = { step: number; section_name: string; signpost_phrase: string; key_points: string[]; stuck_starter: string; stuck_starter_th: string; transition_phrase?: string };
/** A visual keynote slide, paired 1-to-1 with a cue card. `image` is set when the user uploaded slide images. */
type Slide = { headline: string; points: string[]; callout?: { value: string; label: string }; image?: string };
type TutorAlt = { en: string; th: string };
type TutorAnswerResp = { answer_th: string; alternatives: TutorAlt[] };
type TutorMsg = { role: "user" | "tutor"; text: string; alternatives?: TutorAlt[] };
type QaQuestion = { question: string; question_th: string; framework_th: string };
type PresentSetup = { title: string; audience_role: string; slides: Slide[]; cue_cards: CueCard[]; qa_questions: QaQuestion[] };
type UpgradedPhrase = { original: string; upgraded: string; note_th: string };
type PresentEval = {
  executive_rewrite: string; structure_feedback_th: string; missed_points_th: string[]; qa_feedback_th: string; upgraded_phrases: UpgradedPhrase[];
};
type PresentRecord = {
  id: string; topic: string; title: string; audience_role: string; durationSeconds: number; timeUsedSeconds: number; completedAt: string;
  cueCards: CueCard[]; transcript: string; qa: { question: string; question_th: string; answer: string }[]; evaluation: PresentEval;
};
type StoryHistoryRecord = {
  storyId: number; title: string; category: string; coverImage: string;
  completed: boolean; completedAt: string; messages: StoryMsg[];
};
type StoryMsg = { role: "ai" | "user"; text: string; th?: string; natural?: string; tip?: string };
type ModuleCard = { key: string; Art: ComponentType; badge: string; title: string; desc: string; stat: string; Icon: LucideIcon };

const VOCAB_TOPICS = [
  { id: "all", label: "All Everyday Words" },
  { id: "cafe", label: "Cafe & Dining" },
  { id: "travel", label: "Travel & Hotel" },
  { id: "work", label: "Work & Office" },
  { id: "shopping", label: "Shopping & Daily Life" },
];

/** Splits text into sentences so long stories can be read aloud piece by piece. */
const toSentences = (t: string): string[] =>
  t.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)?.map((x) => x.trim()).filter(Boolean) ?? [t];

/* ---------- Missions (daily / weekly quests) and recent play history ---------- */
type QuestId = "d_stage" | "d_vocab" | "d_session" | "w_stage" | "w_story" | "w_present";
type QuestState = { dailyResetDate: string; weeklyResetKey: string; progress: Record<QuestId, number> };
type RecentMode = "Stages" | "Story" | "Present" | "Vocabulary";
type RecentEntry = { id: string; mode: RecentMode; title: string; detail?: string; at: string; count?: number; correct?: number };

const QUEST_DEFS: { id: QuestId; kind: "daily" | "weekly"; title: string; target: number }[] = [
  { id: "d_stage", kind: "daily", title: "Complete 1 Roleplay Stage", target: 1 },
  { id: "d_vocab", kind: "daily", title: "Answer 5 Vocabulary Questions", target: 5 },
  { id: "d_session", kind: "daily", title: "Complete 1 Story or Present Session", target: 1 },
  { id: "w_stage", kind: "weekly", title: "Clear 5 Roleplay Stages", target: 5 },
  { id: "w_story", kind: "weekly", title: "Discuss 3 Story Episodes", target: 3 },
  { id: "w_present", kind: "weekly", title: "Complete 2 Presentation Sessions", target: 2 },
];
const MODE_PILL: Record<RecentMode, string> = {
  Stages: "border-indigo-400/30 bg-indigo-500/15 text-indigo-200",
  Story: "border-fuchsia-400/30 bg-fuchsia-500/15 text-fuchsia-200",
  Present: "border-amber-400/30 bg-amber-500/15 text-amber-200",
  Vocabulary: "border-emerald-400/30 bg-emerald-500/15 text-emerald-200",
};

const localDateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Week identifier: the local date (YYYY-MM-DD) of the Monday that starts the current week. */
const mondayKey = (d: Date) => {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return localDateKey(m);
};
const emptyProgress = (): Record<QuestId, number> => ({ d_stage: 0, d_vocab: 0, d_session: 0, w_stage: 0, w_story: 0, w_present: 0 });
/** Static, deterministic starting point (no clock): the real date is only applied on the client, inside effects and handlers. */
const DEFAULT_QUESTS: QuestState = { dailyResetDate: "", weeklyResetKey: "", progress: emptyProgress() };

/** Loads quest progress and resets the daily quests (new calendar day) and weekly quests (new Monday-start week). */
const normalizeQuests = (raw: QuestState | null | undefined, now: Date): QuestState => {
  const base: QuestState = {
    dailyResetDate: raw?.dailyResetDate ?? "",
    weeklyResetKey: raw?.weeklyResetKey ?? "",
    progress: { ...emptyProgress(), ...(raw?.progress ?? {}) },
  };
  if (base.dailyResetDate !== localDateKey(now)) {
    base.dailyResetDate = localDateKey(now);
    base.progress.d_stage = 0; base.progress.d_vocab = 0; base.progress.d_session = 0;
  }
  if (base.weeklyResetKey !== mondayKey(now)) {
    base.weeklyResetKey = mondayKey(now);
    base.progress.w_stage = 0; base.progress.w_story = 0; base.progress.w_present = 0;
  }
  return base;
};

/** "Today, 23:30", "Yesterday, 09:05" or "Nov 21" */
const formatRecent = (iso: string, now: Date | null) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || !now) return "";
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (localDateKey(d) === localDateKey(now)) return `Today, ${time}`;
  if (localDateKey(d) === localDateKey(yesterday)) return `Yesterday, ${time}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/* ---------- Cloud sync (Supabase) ---------- */
type StarState = { yellow: number; purple: number; awarded: string[] }; // awarded: keys of missions already rewarded in the current day / week
type FtMsg = { role: "ai" | "user"; text: string };
type Progress = {
  status: Record<number, Status>; career: CareerRecord[]; completedStories: number[]; storyHistory: StoryHistoryRecord[];
  presentHistory: PresentRecord[]; vocabMastered: string[]; vocabRecent: string[]; vocabHistory: VocabHistoryItem[];
  saved: Saved[]; quests: QuestState; recent: RecentEntry[]; streak: number; stars: StarState;
};
const DEFAULT_STARS: StarState = { yellow: 0, purple: 0, awarded: [] };
const FT_STARTERS = [
  { id: "day", label: "How was your day?" },
  { id: "movie", label: "Recommend a movie" },
  { id: "debate", label: "Random fun debate" },
  { id: "weekend", label: "Tell me about your weekend" },
];

/** Deterministic default (used as the initial ref value, so nothing reads the clock during render). */
const DEFAULT_PROGRESS: Progress = {
  status: {}, career: [], completedStories: [], storyHistory: [], presentHistory: [],
  vocabMastered: [], vocabRecent: [], vocabHistory: [], saved: [], quests: DEFAULT_QUESTS, recent: [], streak: 1, stars: DEFAULT_STARS,
};
/** Fresh progress for a new/foreign account; only called from effects, with the client's current date. */
const blankProgress = (now: Date): Progress => ({ ...DEFAULT_PROGRESS, status: initialStatus(), quests: normalizeQuests(null, now) });

/** Maps the app's progress onto the columns of public.user_progress. */
const buildCloudRow = (userId: string, p: Progress, updatedAt: string, streakDay: string) => ({
  user_id: userId,
  streak: p.streak,
  completed_stages: { status: p.status, career: p.career, streakDay },
  quests: { ...p.quests, stars: p.stars },
  recent_history: p.recent,
  story_history: { history: p.storyHistory, completed: p.completedStories },
  present_history: p.presentHistory,
  vocab_stats: { mastered: p.vocabMastered, recent: p.vocabRecent, history: p.vocabHistory, saved: p.saved },
  updated_at: updatedAt,
});

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const asObj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Reads a (possibly partial or malformed) cloud row defensively. */
/** Stars saved inside the `quests` JSON of the user's cloud row. */
const parseStars = (q: unknown): StarState => {
  const o = asObj(asObj(q).stars);
  return {
    yellow: Math.max(0, Math.floor(Number(o.yellow) || 0)),
    purple: Math.max(0, Math.floor(Number(o.purple) || 0)),
    awarded: asArray<unknown>(o.awarded).filter((k): k is string => typeof k === "string").slice(-60),
  };
};

const parseCloudRow = (row: Record<string, unknown>): Partial<Progress> & { streakDay?: string } => {
  const cs = asObj(row.completed_stages);
  const sh = asObj(row.story_history);
  const vs = asObj(row.vocab_stats);
  return {
    status: asObj(cs.status) as unknown as Record<number, Status>,
    career: asArray<StoredCareerRecord>(cs.career).map((r) => ({ ...r, completed: r.completed ?? true })),
    completedStories: asArray<number>(sh.completed),
    storyHistory: asArray<StoryHistoryRecord>(sh.history),
    presentHistory: asArray<PresentRecord>(row.present_history),
    vocabMastered: asArray<string>(vs.mastered),
    vocabRecent: asArray<string>(vs.recent),
    vocabHistory: asArray<VocabHistoryItem>(vs.history),
    saved: asArray<Saved>(vs.saved),
    quests: typeof row.quests === "object" && row.quests !== null ? (row.quests as QuestState) : undefined,
    recent: asArray<RecentEntry>(row.recent_history),
    streak: typeof row.streak === "number" ? row.streak : undefined,
    stars: parseStars(row.quests),
    streakDay: typeof cs.streakDay === "string" ? cs.streakDay : undefined,
  };
};

/** Builds the app's progress purely from the signed-in user's cloud row (a missing row means a brand-new account). */
const cloudToProgress = (row: Record<string, unknown> | null, now: Date): { progress: Progress; streakDay: string } => {
  const base = blankProgress(now);
  const today = localDateKey(now);
  if (!row) return { progress: base, streakDay: today };
  const c = parseCloudRow(row);
  const yesterday = localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const lastDay = c.streakDay ?? "";
  const stored = Math.max(c.streak ?? 1, 1);
  const streak = lastDay === "" || lastDay === today ? stored : lastDay === yesterday ? stored + 1 : 1;
  return {
    streakDay: today,
    progress: {
      status: normalizeStatus({ ...initialStatus(), ...(c.status ?? {}) }),
      career: c.career ?? [],
      completedStories: Array.from(new Set([...(c.completedStories ?? []), ...(c.storyHistory ?? []).map((r) => r.storyId)])),
      storyHistory: c.storyHistory ?? [],
      presentHistory: c.presentHistory ?? [],
      vocabMastered: c.vocabMastered ?? [],
      vocabRecent: c.vocabRecent ?? [],
      vocabHistory: c.vocabHistory ?? [],
      saved: c.saved ?? [],
      quests: normalizeQuests(c.quests, now),
      recent: (c.recent ?? []).slice(0, 10),
      streak,
      stars: c.stars ?? DEFAULT_STARS,
    },
  };
};

/* ---------- Presentation Studio (Present mode) ---------- */
/* ---------- Presentation Studio: slides + file uploads ---------- */
/** One visual slide per cue card. Uses the slides that came with the blueprint, or derives simple ones from the cue cards. */
const deriveSlides = (bp: PresentSetup): Slide[] =>
  bp.slides && bp.slides.length === bp.cue_cards.length
    ? bp.slides
    : bp.cue_cards.map((c) => ({
        headline: c.section_name.replace(/^\s*(?:slide\s*)?\d+\s*[.:)-]\s*/i, "").trim() || c.section_name,
        points: c.key_points.slice(0, 3),
      }));

const MAX_UPLOAD_BYTES = MAX_FILE_BYTES; // 25 MB: PDFs, PPTX, DOCX, TXT and MD are processed in the browser, never uploaded raw
const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // slide images are shrunk in the browser before upload
const UPLOAD_DOC_EXTS = ["pdf", "docx", "txt", "md"];
const UPLOAD_DECK_EXTS = ["pdf", "pptx", "png", "jpg", "jpeg", "webp"];
const UPLOAD_IMAGE_EXTS = ["png", "jpg", "jpeg", "webp"];
const extOf = (name: string) => (name.split(".").pop() ?? "").toLowerCase();
const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const legacyOfficeHint = (ext: string) => (ext === "doc" || ext === "ppt" ? " (ไฟล์ .doc / .ppt รุ่นเก่า ให้บันทึกเป็น .docx / .pptx ก่อน)" : "");

const mkCard = (
  step: number, section_name: string, signpost_phrase: string, key_points: string[], stuck_starter: string, stuck_starter_th: string
): CueCard => ({ step, section_name, signpost_phrase, key_points, stuck_starter, stuck_starter_th });

const PRESENT_PRESETS: { id: string; label: string; topic: string; duration: number; blueprint: PresentSetup }[] = [
  {
    id: "elevator", label: "1-Min Elevator Pitch", topic: "1-Min Elevator Pitch", duration: 60,
    blueprint: {
      title: "Your 1-Minute Elevator Pitch",
      audience_role: "Senior manager or potential client",
      cue_cards: [
        mkCard(1, "1. Hook & Problem", "Let me start with a quick problem we all face.",
          ["Common pain point", "Who it affects", "Why it matters now"],
          "Many teams struggle with this, and it costs them a lot of time.", "หลายทีมประสบปัญหานี้ และทำให้เสียเวลามาก"),
        mkCard(2, "2. Proposed Solution", "That's why I'd like to introduce our solution.",
          ["What it is (one sentence)", "How it works", "What makes it different"],
          "In simple terms, our solution helps you work faster and with fewer mistakes.", "พูดง่ายๆ คือ โซลูชันของเราช่วยให้ทำงานเร็วขึ้นและผิดพลาดน้อยลง"),
        mkCard(3, "3. Key Benefits", "Here's what this means for you.",
          ["Time or cost saved", "Quality or customer impact", "One quick proof"],
          "The main benefit is that you can get results much faster.", "ประโยชน์หลักคือคุณได้ผลลัพธ์เร็วขึ้นมาก"),
        mkCard(4, "4. Call to Action", "So, here's my ask.",
          ["The next step", "Who and when", "Thank you"],
          "I'd love to set up a short meeting to talk about the next steps.", "ผมอยากนัดประชุมสั้นๆ เพื่อคุยขั้นตอนต่อไป"),
      ],
      slides: [
        { headline: "The Problem We All Face", points: ["Slow, manual work", "Hours lost every week", "Mistakes that cost money"], callout: { value: "60 sec", label: "to make your case" } },
        { headline: "Our Solution, in One Line", points: ["What it is", "How it works", "Why it's different"] },
        { headline: "What You Gain", points: ["Save time and cost", "Better quality", "Backed by one quick example"], callout: { value: "Faster", label: "results, fewer mistakes" } },
        { headline: "Let's Take the Next Step", points: ["One clear next step", "Who and when", "Thank you"] },
      ],
      qa_questions: [
        { question: "That sounds interesting. How is this different from what we already use?", question_th: "ฟังดูน่าสนใจ แล้วมันต่างจากที่เราใช้อยู่ตอนนี้อย่างไร", framework_th: "[ขอบคุณสำหรับคำถาม] + [บอกความต่างหลักสั้นๆ] + [ย้ำประโยชน์ที่จะได้]" },
        { question: "How long would it take to get started, and what resources would we need?", question_th: "ใช้เวลาเริ่มต้นนานแค่ไหน และต้องใช้ทรัพยากรอะไรบ้าง", framework_th: "[บอกระยะเวลาโดยประมาณ] + [ระบุทรัพยากรหลัก 1-2 อย่าง] + [ย้ำว่าเริ่มได้ง่าย]" },
        { question: "What kind of results can we realistically expect, and how would we measure them?", question_th: "เราคาดหวังผลลัพธ์อะไรได้จริงบ้าง และจะวัดผลอย่างไร", framework_th: "[บอกผลลัพธ์หลัก] + [บอกตัวชี้วัดที่ใช้วัด] + [ให้ตัวอย่างสั้นๆ]" },
        { question: "What would be the next step if we wanted to move forward?", question_th: "ถ้าเราอยากไปต่อ ขั้นตอนต่อไปคืออะไร", framework_th: "[บอกขั้นตอนถัดไปให้ชัด] + [ระบุผู้รับผิดชอบและเวลา] + [เสนอให้เริ่มทันที]" },
      ],
    },
  },
  {
    id: "weekly", label: "Weekly Project Update", topic: "Weekly Project Update", duration: 90,
    blueprint: {
      title: "Weekly Project Update",
      audience_role: "Project manager and team members",
      cue_cards: [
        mkCard(1, "1. Progress Highlights", "Let me walk you through this week's progress.",
          ["What we finished", "Key numbers or milestones", "On track or not"],
          "This week, we completed the main tasks on our plan.", "สัปดาห์นี้เราทำงานหลักตามแผนเสร็จแล้ว"),
        mkCard(2, "2. Challenges & Risks", "Now, a couple of challenges we're working on.",
          ["Biggest blocker", "Impact on schedule", "How we're handling it"],
          "We ran into one issue, but we have a plan to fix it.", "เราเจอปัญหาหนึ่งข้อ แต่มีแผนแก้ไขแล้ว"),
        mkCard(3, "3. Next Steps", "Looking ahead to next week,",
          ["Top 2-3 priorities", "Owners", "Deadlines"],
          "Next week, our top priority is to finish the remaining tasks.", "สัปดาห์หน้าเรามุ่งเน้นทำงานที่เหลือให้เสร็จ"),
        mkCard(4, "4. Support Needed", "Finally, here's where I'd like your support.",
          ["One clear request", "Why it helps", "Thank you"],
          "The one thing I need from you is a quick decision on this.", "สิ่งเดียวที่ต้องการจากคุณคือการตัดสินใจเรื่องนี้โดยเร็ว"),
      ],
      slides: [
        { headline: "This Week's Progress", points: ["Tasks completed", "Key milestones hit", "Status: on track"], callout: { value: "On track", label: "overall project status" } },
        { headline: "Challenges & Risks", points: ["Biggest blocker", "Impact on schedule", "How we're fixing it"] },
        { headline: "Next Week's Plan", points: ["Top 2-3 priorities", "Clear owners", "Firm deadlines"] },
        { headline: "How You Can Help", points: ["One clear request", "Why it matters", "Thank you"] },
      ],
      qa_questions: [
        { question: "Thanks for the update. Are we still on track to meet the deadline?", question_th: "ขอบคุณสำหรับการอัปเดต เรายังทันกำหนดส่งอยู่ไหม", framework_th: "[ตอบตรงๆ ว่าทันหรือไม่] + [บอกเหตุผล/ความเสี่ยงสั้นๆ] + [บอกแผนรองรับ]" },
        { question: "Do you need any extra resources or people to stay on schedule?", question_th: "คุณต้องการทรัพยากรหรือคนเพิ่มเพื่อให้ทันกำหนดไหม", framework_th: "[ตอบว่าต้องการหรือไม่] + [ระบุสิ่งที่ขอให้ชัด] + [บอกว่าช่วยอย่างไร]" },
        { question: "What is the biggest risk right now, and how are you handling it?", question_th: "ตอนนี้ความเสี่ยงที่ใหญ่ที่สุดคืออะไร และคุณจัดการอย่างไร", framework_th: "[ระบุความเสี่ยงหลัก] + [บอกวิธีรับมือ] + [บอกผลกระทบถ้าไม่จัดการ]" },
        { question: "What should we expect to see by next week's update?", question_th: "เราจะได้เห็นอะไรในการอัปเดตสัปดาห์หน้า", framework_th: "[บอกสิ่งที่จะเสร็จ] + [ระบุตัวเลขหรือหมุดหมาย] + [ย้ำความมั่นใจ]" },
      ],
    },
  },
  {
    id: "proposal", label: "Problem & Solution Proposal", topic: "Problem & Solution Proposal", duration: 120,
    blueprint: {
      title: "Problem & Solution Proposal",
      audience_role: "Department head and decision makers",
      cue_cards: [
        mkCard(1, "1. The Problem", "Today, I'd like to walk you through a problem and a solution.",
          ["Current situation", "Evidence or example", "Cost of doing nothing"],
          "Right now, we have a problem that is slowing us down.", "ตอนนี้เรามีปัญหาที่ทำให้เราทำงานช้าลง"),
        mkCard(2, "2. Proposed Solution", "Here is what I recommend.",
          ["The proposal", "How it works", "Why this option"],
          "My proposal is simple: we change the way we handle this process.", "ข้อเสนอของผมง่ายๆ คือเปลี่ยนวิธีจัดการขั้นตอนนี้"),
        mkCard(3, "3. Expected Impact", "So, what do we gain from this?",
          ["Time or cost saved", "Risk reduced", "Who benefits"],
          "This would save us time and reduce mistakes.", "วิธีนี้จะช่วยประหยัดเวลาและลดข้อผิดพลาด"),
        mkCard(4, "4. Next Steps & Budget", "To move forward, here's what I need.",
          ["Timeline", "Budget or resources", "Decision needed"],
          "If you approve, we can start next month.", "ถ้าอนุมัติ เราเริ่มได้เดือนหน้า"),
      ],
      slides: [
        { headline: "The Problem", points: ["Where we are today", "Evidence or example", "Cost of doing nothing"] },
        { headline: "Our Proposal", points: ["What we recommend", "How it works", "Why this option"] },
        { headline: "Expected Impact", points: ["Time or cost saved", "Risk reduced", "Who benefits"], callout: { value: "ROI", label: "a clear, measurable return" } },
        { headline: "Timeline & Budget", points: ["Key milestones", "Budget or resources", "Decision needed today"] },
      ],
      qa_questions: [
        { question: "It sounds reasonable. What would this cost, and how long would it take?", question_th: "ฟังดูสมเหตุสมผล แล้วจะใช้งบเท่าไหร่ และใช้เวลานานแค่ไหน", framework_th: "[ตอบตัวเลขหรือช่วงประมาณการ] + [บอกสิ่งที่รวมอยู่ในนั้น] + [ย้ำความคุ้มค่า]" },
        { question: "What are the main risks, and what happens if it doesn't work?", question_th: "ความเสี่ยงหลักคืออะไร และถ้าไม่ได้ผลจะเกิดอะไรขึ้น", framework_th: "[ยอมรับความเสี่ยงอย่างตรงไปตรงมา] + [บอกวิธีลดความเสี่ยง] + [บอกแผนสำรอง]" },
        { question: "How will we measure whether this is successful?", question_th: "เราจะวัดความสำเร็จอย่างไร", framework_th: "[ระบุตัวชี้วัดหลัก 1-2 ตัว] + [บอกเป้าหมายหรือช่วงเวลา] + [บอกวิธีรายงานผล]" },
        { question: "If we approve it today, what happens next?", question_th: "ถ้าเราอนุมัติวันนี้ จะเกิดอะไรขึ้นต่อ", framework_th: "[บอกขั้นตอนแรก] + [ระบุผู้รับผิดชอบและเวลา] + [ย้ำว่าพร้อมเริ่ม]" },
      ],
    },
  },
  {
    id: "feature", label: "Explaining a New Feature", topic: "Explaining a New Feature", duration: 90,
    blueprint: {
      title: "Introducing Our New Feature",
      audience_role: "Customers and the sales team",
      cue_cards: [
        mkCard(1, "1. Why We Built It", "Let me explain why we built this feature.",
          ["User problem", "What users told us", "Our goal"],
          "Our users told us they needed a faster way to do this.", "ผู้ใช้บอกเราว่าต้องการวิธีที่เร็วกว่านี้"),
        mkCard(2, "2. What It Does", "Here's how it works.",
          ["Main function", "Simple walkthrough", "Easy to use"],
          "In short, this feature lets you do the task in just a few clicks.", "สรุปคือฟีเจอร์นี้ให้คุณทำงานได้ในไม่กี่คลิก"),
        mkCard(3, "3. How It Helps Users", "So, what does this mean for users?",
          ["Time saved", "Fewer errors", "A real example"],
          "The biggest benefit is that users save time every day.", "ประโยชน์ที่ใหญ่ที่สุดคือผู้ใช้ประหยัดเวลาทุกวัน"),
        mkCard(4, "4. Availability & Feedback", "Finally, here's when you can try it.",
          ["Release date", "Who gets it", "How to give feedback"],
          "The feature is available now, and we'd love to hear your feedback.", "ฟีเจอร์พร้อมใช้งานแล้ว และเรายินดีรับฟังความเห็นของคุณ"),
      ],
      slides: [
        { headline: "Why We Built It", points: ["The user problem", "What users told us", "Our goal"] },
        { headline: "What It Does", points: ["The main function", "A quick walkthrough", "Easy to use"] },
        { headline: "How It Helps Users", points: ["Saves time", "Fewer errors", "A real example"], callout: { value: "Fewer clicks", label: "to finish the task" } },
        { headline: "Availability & Feedback", points: ["Release date", "Who gets it", "Share your feedback"] },
      ],
      qa_questions: [
        { question: "That looks useful. Is this feature available for all customers, or only for some plans?", question_th: "ดูมีประโยชน์ดี ฟีเจอร์นี้ใช้ได้กับลูกค้าทุกคนไหม หรือเฉพาะบางแพ็กเกจ", framework_th: "[ตอบตรงๆ ว่าใครใช้ได้บ้าง] + [บอกเงื่อนไขสั้นๆ] + [บอกช่องทางสอบถามเพิ่ม]" },
        { question: "How long did it take to build, and will it need ongoing maintenance?", question_th: "ใช้เวลาพัฒนานานแค่ไหน และต้องดูแลต่อเนื่องไหม", framework_th: "[บอกระยะเวลาโดยสรุป] + [บอกการดูแลหลังเปิดตัว] + [ย้ำว่าทีมพร้อมสนับสนุน]" },
        { question: "How will we know that customers actually like it?", question_th: "เราจะรู้ได้อย่างไรว่าลูกค้าชอบฟีเจอร์นี้จริง", framework_th: "[ระบุตัวชี้วัด] + [บอกวิธีเก็บฟีดแบ็ก] + [บอกว่าจะปรับปรุงต่อ]" },
        { question: "What is planned next for this feature?", question_th: "แผนถัดไปของฟีเจอร์นี้คืออะไร", framework_th: "[บอกแผน 1-2 ข้อ] + [บอกช่วงเวลาคร่าวๆ] + [เชิญให้ร่วมให้ความเห็น]" },
      ],
    },
  },
];

const PRESENT_DURATIONS = [
  { s: 60, label: "60s" },
  { s: 90, label: "90s" },
  { s: 120, label: "2m" },
  { s: 180, label: "3m" },
];

const formatClock = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

const normText = (t: string) => t.toLowerCase().replace(/[^a-z0-9'\s]/g, " ").replace(/\s+/g, " ").trim();
/** True when what the learner said contains (almost) all the words of the target. */
const isSpeechMatch = (heard: string, target: string) => {
  const tt = normText(target).split(" ").filter(Boolean);
  if (tt.length === 0) return false;
  const hh = new Set(normText(heard).split(" ").filter(Boolean));
  const hit = tt.filter((w) => hh.has(w)).length;
  return hit / tt.length >= (tt.length <= 2 ? 1 : 0.8);
};

/* ---------- Constants & helpers ---------- */
const XP_PER_STAGE = 100;
const PREVIEW_TEXT = "Hi there! Nice to meet you. Let's practice English together.";
const VOICE_PRIORITY = ["Natural", "Google US English", "Google UK English Female", "Samantha"];
const SLOW_RATE = 0.85;

const load = <T,>(k: string, fb: T): T => {
  try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : fb; } catch { return fb; }
};
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

const initialStatus = (): Record<number, Status> => {
  const s: Record<number, Status> = {};
  STAGES.forEach((st, i) => { s[st.id] = i === 0 ? "unlocked" : "locked"; });
  return s;
};

/**
 * Merges cached progress (e.g. from the old 5-stage version) with the current stage list:
 * every missing stage id is filled in as "locked", then any stage that follows a completed
 * stage is unlocked. Works for all STAGES.length stages (no hardcoded limit).
 */
const normalizeStatus = (raw: Record<number, Status>): Record<number, Status> => {
  const n: Record<number, Status> = { ...initialStatus(), ...raw };
  STAGES.forEach((st, i) => {
    if (i > 0 && n[STAGES[i - 1].id] === "completed" && n[st.id] === "locked") n[st.id] = "unlocked";
  });
  return n;
};

const isEnglish = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-").startsWith("en");

const pickDefaultVoice = (list: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined => {
  for (const key of VOICE_PRIORITY) {
    const found = list.find((v) => v.name.toLowerCase().includes(key.toLowerCase()));
    if (found) return found;
  }
  return list.find((v) => v.lang.toLowerCase().replace("_", "-") === "en-us") ?? list[0];
};

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/* Roadmap geometry: node centres alternate between these two x positions (% of roadmap width). */
const CHAPTER_SIZE = 10;
const CHAPTER_COUNT = Math.ceil(STAGES.length / CHAPTER_SIZE);
const chapterOf = (stageId: number) => Math.min(CHAPTER_COUNT - 1, Math.max(0, Math.floor((stageId - 1) / CHAPTER_SIZE)));
/** First and last stage number of a chapter, e.g. chapter 1 -> { a: 11, b: 20 } */
const chapterRange = (c: number) => ({ a: c * CHAPTER_SIZE + 1, b: Math.min((c + 1) * CHAPTER_SIZE, STAGES.length) });
const X_LEFT = 40;
const X_RIGHT = 60;

/* ---------- Scenario image banner (falls back to a gradient if the photo fails to load) ---------- */
function SceneBanner({ src, alt, className = "", children }: { src: string; alt: string; className?: string; children?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`relative overflow-hidden bg-gradient-to-br from-[#312E81] to-[#1E3A8A] ${className}`}>
      {!failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0E14]/90 via-[#0B0E14]/30 to-transparent" />
      {children}
    </div>
  );
}

/* ---------- Dark matte 3D cover artwork for the Home "Learning Modules" cards ----------
   Each viewBox is 400x144 and aligned to the right edge (xMax) so the artwork sits on the right/center
   of the cover and never collides with the bottom-left category badge. */
const ART_SVG_PROPS = {
  viewBox: "0 0 400 144",
  preserveAspectRatio: "xMaxYMid slice",
  className: "absolute inset-0 h-full w-full",
  "aria-hidden": true,
} as const;

/** 1. Roleplay: tilted matte notebook / dialogue card with glowing blue speech-waveform bars */
function RoleplayArt() {
  const bars = [10, 22, 36, 18, 44, 26, 38, 14, 28, 12];
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="rp-glow" cx="0.74" cy="0.5" r="0.55">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rp-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#242938" />
          <stop offset="1" stopColor="#191C28" />
        </linearGradient>
        <linearGradient id="rp-side" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1F2332" />
          <stop offset="1" stopColor="#12151E" />
        </linearGradient>
        <filter id="rp-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <rect width="400" height="144" fill="url(#rp-glow)" />
      <ellipse cx="300" cy="138" rx="80" ry="7" fill="#000" opacity="0.35" />
      <g transform="rotate(-8 295 75)">
        {/* page-block thickness */}
        <rect x="237" y="27" width="130" height="108" rx="10" fill="url(#rp-side)" />
        {/* cover */}
        <rect x="230" y="20" width="130" height="108" rx="10" fill="url(#rp-face)" />
        <rect x="230.5" y="20.5" width="129" height="107" rx="9.5" fill="none" stroke="rgba(255,255,255,0.12)" />
        {/* spine */}
        <rect x="230" y="20" width="12" height="108" rx="6" fill="#12151E" opacity="0.55" />
        {/* elastic band */}
        <rect x="343" y="20" width="6" height="108" fill="#12151E" />
        <line x1="343.5" y1="20" x2="343.5" y2="128" stroke="rgba(255,255,255,0.12)" />
        {/* dialogue label plate */}
        <rect x="254" y="32" width="70" height="18" rx="7" fill="#1B1F2E" stroke="rgba(255,255,255,0.12)" />
        <rect x="262" y="38" width="30" height="3" rx="1.5" fill="rgba(255,255,255,0.18)" />
        <rect x="262" y="43" width="46" height="3" rx="1.5" fill="rgba(255,255,255,0.1)" />
        {/* glowing speech waveform */}
        <g filter="url(#rp-blur)" opacity="0.85">
          {bars.map((h, i) => (
            <rect key={i} x={254 + i * 9} y={92 - h / 2} width="5" height={h} rx="2.5" fill="#3B5BFF" />
          ))}
        </g>
        {bars.map((h, i) => (
          <rect key={i} x={254 + i * 9} y={92 - h / 2} width="5" height={h} rx="2.5" fill="#5B7BFF" />
        ))}
      </g>
    </svg>
  );
}

/** 2. Vocabulary: matte minimalist lightbulb with a softly lit filament and floating sparks */
function VocabArt() {
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="vb-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.32" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="vb-glass" cx="0.38" cy="0.32" r="0.8">
          <stop offset="0" stopColor="#2E3446" />
          <stop offset="1" stopColor="#191C28" />
        </radialGradient>
        <radialGradient id="vb-inner" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#6B86FF" stopOpacity="0.5" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="vb-metal" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#12151E" />
          <stop offset="0.45" stopColor="#262B3B" />
          <stop offset="1" stopColor="#12151E" />
        </linearGradient>
        <filter id="vb-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.5" />
        </filter>
      </defs>
      <circle cx="300" cy="62" r="62" fill="url(#vb-glow)" />
      <ellipse cx="300" cy="138" rx="46" ry="6" fill="#000" opacity="0.35" />
      {/* base */}
      <rect x="284" y="92" width="32" height="26" rx="6" fill="url(#vb-metal)" stroke="rgba(255,255,255,0.12)" />
      <line x1="285" y1="99" x2="315" y2="99" stroke="rgba(255,255,255,0.08)" />
      <line x1="285" y1="106" x2="315" y2="106" stroke="rgba(255,255,255,0.08)" />
      <line x1="285" y1="113" x2="315" y2="113" stroke="rgba(255,255,255,0.08)" />
      <rect x="292" y="118" width="16" height="8" rx="4" fill="#12151E" />
      {/* glass bulb */}
      <circle cx="300" cy="62" r="34" fill="url(#vb-glass)" />
      <rect x="288" y="86" width="24" height="10" fill="#191C28" />
      <circle cx="300" cy="62" r="33.5" fill="none" stroke="rgba(255,255,255,0.12)" />
      <path d="M274 50 A30 30 0 0 1 292 32" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" strokeLinecap="round" />
      {/* illuminated filament */}
      <circle cx="300" cy="62" r="22" fill="url(#vb-inner)" />
      <path d="M289 88 L292 66 Q296 52 300 64 Q304 52 308 66 L311 88" fill="none" stroke="#3B5BFF" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" filter="url(#vb-blur)" />
      <path d="M289 88 L292 66 Q296 52 300 64 Q304 52 308 66 L311 88" fill="none" stroke="#9FB1FF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {/* floating sparks */}
      <circle cx="252" cy="34" r="2.2" fill="#6B86FF" opacity="0.8" />
      <circle cx="348" cy="30" r="1.8" fill="#6B86FF" opacity="0.7" />
      <circle cx="358" cy="70" r="2.4" fill="#3B5BFF" opacity="0.8" />
      <circle cx="246" cy="86" r="1.6" fill="#9FB1FF" opacity="0.6" />
      <circle cx="336" cy="108" r="1.6" fill="#6B86FF" opacity="0.6" />
      <path d="M340 48 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2 z" fill="#9FB1FF" opacity="0.55" />
    </svg>
  );
}

/** 3. Career: matte minimalist clock dial paired with a subtle progress-check emblem */
function CareerArt() {
  const cx = 292;
  const cy = 68;
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="cr-glow" cx="0.78" cy="0.55" r="0.5">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.24" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="cr-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2E3446" />
          <stop offset="1" stopColor="#151824" />
        </linearGradient>
        <radialGradient id="cr-dial" cx="0.4" cy="0.35" r="0.85">
          <stop offset="0" stopColor="#242938" />
          <stop offset="1" stopColor="#171A26" />
        </radialGradient>
        <filter id="cr-blur" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <rect width="400" height="144" fill="url(#cr-glow)" />
      <ellipse cx="300" cy="138" rx="70" ry="6" fill="#000" opacity="0.35" />
      {/* clock */}
      <circle cx={cx} cy={cy} r="46" fill="url(#cr-ring)" />
      <circle cx={cx} cy={cy} r="45.5" fill="none" stroke="rgba(255,255,255,0.12)" />
      <circle cx={cx} cy={cy} r="38" fill="url(#cr-dial)" />
      <circle cx={cx} cy={cy} r="37.5" fill="none" stroke="rgba(0,0,0,0.45)" />
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * 30 * Math.PI) / 180;
        const r1 = i % 3 === 0 ? 29 : 32;
        const r2 = 35;
        return (
          <line key={i} x1={(cx + r1 * Math.sin(a)).toFixed(2)} y1={(cy - r1 * Math.cos(a)).toFixed(2)} x2={(cx + r2 * Math.sin(a)).toFixed(2)} y2={(cy - r2 * Math.cos(a)).toFixed(2)}
            stroke={i % 3 === 0 ? "rgba(255,255,255,0.42)" : "rgba(255,255,255,0.2)"} strokeWidth={i % 3 === 0 ? 2 : 1.2} strokeLinecap="round" />
        );
      })}
      {/* hands */}
      <line x1={cx} y1={cy} x2={cx - 14} y2={cy - 8} stroke="#C8D0F0" strokeOpacity="0.85" strokeWidth="3" strokeLinecap="round" />
      <line x1={cx} y1={cy} x2={cx + 21} y2={cy - 12} stroke="#3B5BFF" strokeWidth="5" strokeLinecap="round" filter="url(#cr-blur)" />
      <line x1={cx} y1={cy} x2={cx + 21} y2={cy - 12} stroke="#8FA2FF" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="3.4" fill="#C8D0F0" />
      {/* progress check emblem */}
      <circle cx="350" cy="106" r="17" fill="#3B5BFF" opacity="0.5" filter="url(#cr-blur)" />
      <circle cx="350" cy="106" r="16" fill="#191C28" stroke="rgba(255,255,255,0.12)" />
      <circle cx="350" cy="106" r="13" fill="none" stroke="#3B5BFF" strokeOpacity="0.75" strokeWidth="1.6" />
      <path d="M343 106 l5 5 l9 -10" fill="none" stroke="#9FB1FF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 5. Story Mode: matte open book with a glowing floating chat bubble */
function StoryArt() {
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="st-glow" cx="0.74" cy="0.4" r="0.55">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="st-bubble" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2A3042" />
          <stop offset="1" stopColor="#191C28" />
        </linearGradient>
        <linearGradient id="st-pageL" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#1E2230" />
          <stop offset="1" stopColor="#2A3042" />
        </linearGradient>
        <linearGradient id="st-pageR" x1="1" y1="0" x2="0" y2="0">
          <stop offset="0" stopColor="#1B1F2C" />
          <stop offset="1" stopColor="#2A3042" />
        </linearGradient>
        <filter id="st-blur" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <rect width="400" height="144" fill="url(#st-glow)" />
      <ellipse cx="300" cy="140" rx="84" ry="6" fill="#000" opacity="0.35" />
      {/* open book: cover thickness */}
      <path d="M226 92 L300 106 L374 92 L374 100 L300 116 L226 100 Z" fill="#12151E" />
      {/* left and right pages */}
      <path d="M230 86 L300 99 L300 132 L230 119 Z" fill="url(#st-pageL)" stroke="rgba(255,255,255,0.12)" />
      <path d="M370 86 L300 99 L300 132 L370 119 Z" fill="url(#st-pageR)" stroke="rgba(255,255,255,0.12)" />
      <line x1="300" y1="99" x2="300" y2="132" stroke="rgba(0,0,0,0.5)" strokeWidth="2" />
      {/* text lines on the pages */}
      <path d="M242 96 L290 105" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M242 103 L290 112" stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M242 110 L276 117" stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M358 96 L310 105" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M358 103 L310 112" stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M358 110 L324 117" stroke="rgba(255,255,255,0.1)" strokeWidth="1.5" strokeLinecap="round" />
      {/* floating chat bubble */}
      <rect x="258" y="22" width="84" height="52" rx="14" fill="#3B5BFF" opacity="0.28" filter="url(#st-blur)" />
      <path d="M284 72 L278 88 L304 72 Z" fill="#191C28" stroke="rgba(255,255,255,0.12)" strokeLinejoin="round" />
      <rect x="258" y="22" width="84" height="52" rx="14" fill="url(#st-bubble)" stroke="rgba(255,255,255,0.12)" />
      <path d="M270 28 Q300 24 330 28" fill="none" stroke="rgba(255,255,255,0.14)" strokeLinecap="round" />
      {[278, 300, 322].map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="48" r="6" fill="#3B5BFF" opacity="0.7" filter="url(#st-blur)" />
          <circle cx={cx} cy="48" r="4.4" fill="#6B86FF" />
        </g>
      ))}
      {/* sparks */}
      <circle cx="248" cy="40" r="2" fill="#6B86FF" opacity="0.7" />
      <circle cx="360" cy="34" r="1.8" fill="#9FB1FF" opacity="0.7" />
      <circle cx="366" cy="64" r="2.2" fill="#3B5BFF" opacity="0.8" />
    </svg>
  );
}

/** 6. Presentation Studio: matte slide screen with a glowing bar chart and a stopwatch */
function PresentArt() {
  const bars = [18, 30, 24, 44, 36];
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="pr-glow" cx="0.74" cy="0.45" r="0.55">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="pr-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2A3042" />
          <stop offset="1" stopColor="#171A26" />
        </linearGradient>
        <filter id="pr-blur" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <rect width="400" height="144" fill="url(#pr-glow)" />
      <ellipse cx="300" cy="140" rx="70" ry="5" fill="#000" opacity="0.35" />
      {/* tripod stand */}
      <path d="M300 104 L286 138 M300 104 L314 138 M300 104 L300 140" stroke="#2A3042" strokeWidth="3" strokeLinecap="round" fill="none" />
      {/* screen */}
      <rect x="236" y="14" width="128" height="90" rx="8" fill="url(#pr-face)" stroke="rgba(255,255,255,0.12)" />
      <rect x="244" y="22" width="112" height="74" rx="4" fill="#0C1020" />
      <rect x="252" y="29" width="46" height="5" rx="2.5" fill="rgba(255,255,255,0.22)" />
      <rect x="252" y="38" width="30" height="3" rx="1.5" fill="rgba(255,255,255,0.1)" />
      {/* glowing bar chart */}
      <g filter="url(#pr-blur)" opacity="0.8">
        {bars.map((h, i) => <rect key={i} x={254 + i * 15} y={88 - h} width="9" height={h} rx="2" fill="#3B5BFF" />)}
      </g>
      {bars.map((h, i) => <rect key={i} x={254 + i * 15} y={88 - h} width="9" height={h} rx="2" fill="#5B7BFF" />)}
      <path d="M256 70 L271 60 L286 66 L301 46 L316 54" fill="none" stroke="#C8D0F0" strokeOpacity="0.7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {/* stopwatch */}
      <circle cx="352" cy="108" r="19" fill="#3B5BFF" opacity="0.35" filter="url(#pr-blur)" />
      <rect x="348" y="84" width="8" height="5" rx="2" fill="#12151E" stroke="rgba(255,255,255,0.12)" />
      <circle cx="352" cy="108" r="17" fill="url(#pr-face)" stroke="rgba(255,255,255,0.12)" />
      <circle cx="352" cy="108" r="13" fill="#0C1020" stroke="#3B5BFF" strokeOpacity="0.7" strokeWidth="1.5" />
      <line x1="352" y1="108" x2="352" y2="99" stroke="#9FB1FF" strokeWidth="2" strokeLinecap="round" />
      <line x1="352" y1="108" x2="359" y2="112" stroke="#C8D0F0" strokeOpacity="0.8" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="352" cy="108" r="2" fill="#C8D0F0" />
    </svg>
  );
}

/** 7. Free Talk: two chat bubbles, one matte and one glowing blue, like a friendly back-and-forth */
function FreeTalkArt() {
  return (
    <svg {...ART_SVG_PROPS}>
      <defs>
        <radialGradient id="ft-glow" cx="0.72" cy="0.5" r="0.55">
          <stop offset="0" stopColor="#3B5BFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#3B5BFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ft-face" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2A3042" />
          <stop offset="1" stopColor="#191C28" />
        </linearGradient>
        <linearGradient id="ft-blue" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4F46E5" />
          <stop offset="1" stopColor="#3B82F6" />
        </linearGradient>
        <filter id="ft-blur" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>
      <rect width="400" height="144" fill="url(#ft-glow)" />
      <ellipse cx="300" cy="140" rx="84" ry="5" fill="#000" opacity="0.35" />
      {/* back bubble: matte */}
      <path d="M338 64 L350 82 L322 64 Z" fill="#191C28" stroke="rgba(255,255,255,0.12)" strokeLinejoin="round" />
      <rect x="290" y="16" width="84" height="50" rx="14" fill="url(#ft-face)" stroke="rgba(255,255,255,0.12)" />
      <path d="M304 31 H352 M304 42 H334" stroke="rgba(255,255,255,0.2)" strokeWidth="3.5" strokeLinecap="round" fill="none" />
      {/* front bubble: glowing blue with typing dots */}
      <rect x="232" y="58" width="96" height="58" rx="17" fill="#3B5BFF" opacity="0.4" filter="url(#ft-blur)" />
      <path d="M262 112 L252 132 L286 112 Z" fill="url(#ft-blue)" />
      <rect x="232" y="58" width="96" height="58" rx="17" fill="url(#ft-blue)" stroke="rgba(255,255,255,0.2)" />
      {[260, 280, 300].map((cx) => <circle key={cx} cx={cx} cy="87" r="5.5" fill="#ffffff" opacity="0.92" />)}
      {/* spark and heart */}
      <path d="M352 112 C340 103 337 94 344 90 C348 88 352 91 352 94 C352 91 356 88 360 90 C367 94 364 103 352 112 Z" fill="#6B86FF" opacity="0.8" />
      <circle cx="378" cy="92" r="2" fill="#9FB1FF" opacity="0.7" />
      <circle cx="244" cy="34" r="2.2" fill="#6B86FF" opacity="0.7" />
      <circle cx="226" cy="100" r="1.8" fill="#9FB1FF" opacity="0.6" />
    </svg>
  );
}

/* ---------- Module-level helpers (never evaluated during render) ---------- */
const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const timeId = () => String(Date.now());
const nowMs = () => Date.now();
/** Runs a state update just after the current effect finishes (keeps effects free of synchronous setState). */
const defer = (fn: () => void) => { queueMicrotask(fn); };
/** Tracks the "speak, pause, speak" sequence. A plain module object (not a React ref) so render-time analysis never sees `.current`. */
const speechSeq: { token: number; timer: ReturnType<typeof setTimeout> | null } = { token: 0, timer: null };
/** Invalidates any pending sequence and clears its pause timer. */
const seqCancel = () => {
  speechSeq.token++;
  if (speechSeq.timer) { clearTimeout(speechSeq.timer); speechSeq.timer = null; }
};
/** Starts a new sequence and returns its token. */
const seqBegin = (): number => { seqCancel(); return speechSeq.token; };
const seqIsCurrent = (token: number) => token === speechSeq.token;
const seqSchedule = (fn: () => void, ms: number) => { speechSeq.timer = setTimeout(fn, ms); };

/** Dictation mics stop by themselves after this much silence. */
const SILENCE_MS = 3000;
/** Pronunciation drills are a word or one sentence, so they stop sooner. */
const PRON_SILENCE_MS = 1500;
const NO_SPEECH_EN = "Couldn't hear you. Check your microphone and try again.";
const NO_SPEECH_TH = "ไม่ได้ยินเสียง ตรวจสอบสิทธิ์ไมโครโฟนแล้วลองอีกครั้ง";

const micBusy = (mic: WhisperRecorder) => mic.isRecording || mic.isTranscribing;
/** The latest AI line, sent to Whisper as a context hint. */
const lastAiText = (list: { role: string; text: string }[]) => [...list].reverse().find((m) => m.role === "ai")?.text;
const appendSpeech = (prev: string, spoken: string) => `${prev.trim()} ${spoken}`.trim();

const micErrorText = (e: WhisperError, lang: "en" | "th") => {
  const en = lang === "en";
  switch (e.code) {
    case "permission": return en ? "Microphone permission was denied. Allow it in your browser and try again." : "กรุณาอนุญาตการใช้ไมโครโฟนบนเบราว์เซอร์";
    case "no-mic": return en ? "No microphone was found." : "ไม่พบไมโครโฟน กรุณาตรวจสอบอุปกรณ์";
    case "unsupported": return en ? "Audio recording isn't supported here. Use a current browser over HTTPS, or type instead." : "เบราว์เซอร์นี้ไม่รองรับการบันทึกเสียง ลองเบราว์เซอร์รุ่นล่าสุดผ่าน HTTPS หรือพิมพ์ข้อความแทน";
    case "recording": return en ? "Recording failed. Please try again." : "บันทึกเสียงไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
    default: return e.message;
  }
};

export default function Page() {
  const [view, setView] = useState<AppView>("home");
  const [status, setStatus] = useState<Record<number, Status>>(initialStatus);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [career, setCareer] = useState<CareerRecord[]>([]);
  const [careerOpen, setCareerOpen] = useState<number | null>(null);
  const [careerMode, setCareerMode] = useState<"stages" | "story" | "present" | "vocab">("stages");
  const [vocabHistory, setVocabHistory] = useState<VocabHistoryItem[]>([]);
  const [streak, setStreak] = useState(1);
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<number>(1); // 0 = nothing selected
  const [currentChapter, setCurrentChapter] = useState(0); // 0..CHAPTER_COUNT-1, ten stages per chapter

  /* voice */
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState("");
  const [rate, setRate] = useState(1);

  /* translation cache (keyed by the English sentence) + opened keyword pills */
  const [tr, setTr] = useState<Record<string, Translation>>({});
  const [kwOpen, setKwOpen] = useState<Record<string, boolean>>({});

  /* vocabulary mode */
  const [vocabTopic, setVocabTopic] = useState("all");
  const [vocabMastered, setVocabMastered] = useState<string[]>([]);
  const [vocabRecent, setVocabRecent] = useState<string[]>([]);
  const [quiz, setQuiz] = useState<VocabQuiz | null>(null);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [pronTarget, setPronTarget] = useState<"word" | "sentence" | null>(null);
  const [heard, setHeard] = useState("");
  const [pronOk, setPronOk] = useState(false);
  const [pronError, setPronError] = useState("");
  const quizReq = useRef(0);

  /* story mode */
  const [completedStories, setCompletedStories] = useState<number[]>([]);
  const [story, setStory] = useState<Story | null>(null);
  const [storyMsgs, setStoryMsgs] = useState<StoryMsg[]>([]);
  const [storyInput, setStoryInput] = useState("");
  const [storyBusy, setStoryBusy] = useState(false);
  const [storyError, setStoryError] = useState("");
  const [storyDone, setStoryDone] = useState(false);
  const [showScript, setShowScript] = useState(true);
  const [showSummary, setShowSummary] = useState(false);
  const [showReactions, setShowReactions] = useState(false);
  const [thOpen, setThOpen] = useState<Record<number, boolean>>({});
  const [revealedReactionHints, setRevealedReactionHints] = useState<Record<number, boolean>>({}); // tap-to-reveal Thai meanings
  const [storyHistory, setStoryHistory] = useState<StoryHistoryRecord[]>([]);
  const [careerStoryOpen, setCareerStoryOpen] = useState<number | null>(null);
  const [careerThOpen, setCareerThOpen] = useState<Record<number, boolean>>({});
  const storyEndRef = useRef<HTMLDivElement>(null);

  /* present mode */
  const [presentHistory, setPresentHistory] = useState<PresentRecord[]>([]);
  const [careerPresentOpen, setCareerPresentOpen] = useState<string | null>(null);
  const [pTopic, setPTopic] = useState(""); // custom topic input
  const [pTopicUsed, setPTopicUsed] = useState(""); // topic of the blueprint currently on screen
  const [pPreset, setPPreset] = useState<string | null>(null);
  const [pBlueprint, setPBlueprint] = useState<PresentSetup | null>(null);
  const [pLoading, setPLoading] = useState(false);
  const [pError, setPError] = useState("");
  const [pDuration, setPDuration] = useState(90);
  const [pTimeLeft, setPTimeLeft] = useState(90);
  const [pRunning, setPRunning] = useState(false);
  const [pActiveCard, setPActiveCard] = useState(0);
  const [pStuckOpen, setPStuckOpen] = useState<Record<number, boolean>>({});
  const [pTranscript, setPTranscript] = useState("");
  const [pStep, setPStep] = useState<"deliver" | "qa" | "done">("deliver");
  const [pQaAnswer, setPQaAnswer] = useState("");
  const [pQaThOpen, setPQaThOpen] = useState(false);
  const [pQaIndex, setPQaIndex] = useState(0); // which Q&A question is being asked (0-based)
  const [pQaAnswers, setPQaAnswers] = useState<string[]>([]); // answers to the questions already completed
  const [pHintOpen, setPHintOpen] = useState(false); // answering-framework hint for the current question
  const [pStuckThOpen, setPStuckThOpen] = useState<Record<number, boolean>>({});
  const [pEval, setPEval] = useState<PresentEval | null>(null);
  const [pEvalLoading, setPEvalLoading] = useState(false);
  const [pTimeUsed, setPTimeUsed] = useState(0);
  const [pCopied, setPCopied] = useState(false);
  const [pDocFile, setPDocFile] = useState<File | null>(null); // uploaded document (Document -> Slides + Pitch)
  const [pDeckFiles, setPDeckFiles] = useState<File[]>([]); // uploaded slide deck: one PDF / PPTX or several images
  const [pFocus, setPFocus] = useState(""); // optional focus prompt for the document
  const [pUploading, setPUploading] = useState<"document" | "slides" | null>(null);
  const [pUploadNote, setPUploadNote] = useState(""); // live progress text while a file is being read
  const docInputRef = useRef<HTMLInputElement>(null);
  const deckInputRef = useRef<HTMLInputElement>(null);

  /* Ask AI Tutor (global widget) */
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorMsgs, setTutorMsgs] = useState<TutorMsg[]>([]);
  const [tutorInput, setTutorInput] = useState("");
  const [tutorBusy, setTutorBusy] = useState(false);
  const [tutorError, setTutorError] = useState("");
  const tutorFeedRef = useRef<HTMLDivElement>(null);
  const tutorInputRef = useRef<HTMLInputElement>(null);

  /* streak panel: missions + recent history */
  const [quests, setQuests] = useState<QuestState>(DEFAULT_QUESTS);
  /* mission stars: Daily = yellow, Weekly = purple. Signed-in accounts save them in the cloud; guests keep them in React state only (a refresh resets them). */
  const [stars, setStars] = useState<StarState>(DEFAULT_STARS);
  const [starToast, setStarToast] = useState<{ kind: "yellow" | "purple" | "both"; text: string } | null>(null);
  const prevQuestRef = useRef<QuestState | null>(null);
  const starsRef = useRef<StarState>(DEFAULT_STARS);
  /* free talk */
  const [ftMsgs, setFtMsgs] = useState<FtMsg[]>([]);
  const [ftInput, setFtInput] = useState("");
  const [ftBusy, setFtBusy] = useState(false);
  const [ftError, setFtError] = useState("");
  const [ftAutoSpeak, setFtAutoSpeak] = useState(true);
  const ftEndRef = useRef<HTMLDivElement>(null);
  const ftReqRef = useRef(0);
  const [flameNow, setFlameNow] = useState<Date | null>(null); // "now" captured when the panel is opened (used for Today / Yesterday labels)
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [flameOpen, setFlameOpen] = useState(false);
  const [flameTab, setFlameTab] = useState<"missions" | "history">("missions");
  const flameRef = useRef<HTMLDivElement>(null);

  /* account (Supabase) */
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(!supabase); // false until the saved session (if any) has been restored
  const [guestOk, setGuestOk] = useState(false); // this browser session chose "Continue as Guest" on /login
  const [accountOpen, setAccountOpen] = useState(false);
  const [cloudReady, setCloudReady] = useState(false); // first pull from the cloud finished for the signed-in user
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "synced" | "error">("idle");
  const [syncError, setSyncError] = useState("");
  const accountRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<Progress>(DEFAULT_PROGRESS);
  const hadUserRef = useRef(false); // true once a user was signed in (so sign-out can reset to an empty guest session)
  const streakDayRef = useRef(""); // local date key of the last cloud-synced active day

  /* arena */
  const [stage, setStage] = useState<Stage | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [hint, setHint] = useState(0);
  const [hintOpen, setHintOpen] = useState(false);
  const [dynHint, setDynHint] = useState<{ keywords: Keyword[]; example: string } | null>(null); // hint for the AI's latest follow-up
  const [hintNew, setHintNew] = useState(false);
  const [hintVersion, setHintVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stageCleared, setStageCleared] = useState(false); // true once the AI reports the mission is done
  const [showVictoryModal, setShowVictoryModal] = useState(false); // whether the "Stage Cleared!" pop-up is open
  const victoryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  /* ---------- Microphones (Groq Whisper) ----------
     One recorder per mic button. trackMicLevel is off because this page never draws the volume, which avoids constant re-renders. */
  const arenaMic = useWhisperRecorder({
    autoStopSilenceMs: SILENCE_MS, trackMicLevel: false,
    onTranscript: (t) => setInput(t),
    onNoSpeech: () => setError(NO_SPEECH_EN),
    onError: (e) => setError(micErrorText(e, "en")),
  });
  const storyMic = useWhisperRecorder({
    autoStopSilenceMs: SILENCE_MS, trackMicLevel: false,
    onTranscript: (t) => setStoryInput(t),
    onNoSpeech: () => setStoryError(NO_SPEECH_TH),
    onError: (e) => setStoryError(micErrorText(e, "th")),
  });
  const ftMic = useWhisperRecorder({
    autoStopSilenceMs: SILENCE_MS, trackMicLevel: false,
    onTranscript: (t) => setFtInput(t),
    onNoSpeech: () => setFtError(NO_SPEECH_TH),
    onError: (e) => setFtError(micErrorText(e, "th")),
  });
  const presentQaMic = useWhisperRecorder({
    autoStopSilenceMs: SILENCE_MS, trackMicLevel: false,
    onTranscript: (t) => setPQaAnswer((prev) => appendSpeech(prev, t)),
    onNoSpeech: () => setPError(NO_SPEECH_EN),
    onError: (e) => setPError(micErrorText(e, "en")),
  });
  const presentMic = useWhisperRecorder({
    autoStopSilenceMs: 0, trackMicLevel: false, // manual stop: pauses are part of a presentation
    onTranscript: (t) => setPTranscript((prev) => appendSpeech(prev, t)),
    onNoSpeech: () => setPError(NO_SPEECH_TH),
    onError: (e) => setPError(micErrorText(e, "th")),
  });
  const pronMic = useWhisperRecorder({
    autoStopSilenceMs: PRON_SILENCE_MS, trackMicLevel: false,
    onTranscript: (t) => {
      if (!quiz || !pronTarget) return;
      setHeard(t);
      if (isSpeechMatch(t, pronTarget === "sentence" ? quiz.full_sentence : quiz.target_word)) setPronOk(true);
    },
    onNoSpeech: () => setPronError(NO_SPEECH_TH),
    onError: (e) => setPronError(micErrorText(e, "th")),
  });
  /* a Live Voice Call owns the microphone, so the Free Talk mic is switched off while one is running */
  const [ftCallActive, setFtCallActive] = useState(false);
  const { cancelRecording: cancelFtMic } = ftMic;
  const onCallActiveChange = useCallback((active: boolean) => {
    setFtCallActive(active);
    if (active) cancelFtMic();
  }, [cancelFtMic]);

  /* Guest session: all progress lives only in React state (a refresh starts from zero). Only voice preferences use localStorage. */
  useEffect(() => {
    defer(() => {
      setVoiceURI(load("sp_voice", ""));
      setRate(load("sp_rate", 1));
      setQuests(normalizeQuests(null, new Date()));
      setReady(true);
    });
  }, []);
  useEffect(() => { if (ready && voiceURI) save("sp_voice", voiceURI); }, [voiceURI, ready]);
  useEffect(() => { if (ready) save("sp_rate", rate); }, [rate, ready]);
  useEffect(() => {
    // Natural page flow: follow the newest message, but not when a stage has just opened (keep the banner in view)
    if (view === "arena" && (msgs.length > 1 || busy)) endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, busy, view]);

  /* Esc closes the "Stage Cleared!" pop-up */
  useEffect(() => {
    if (!showVictoryModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowVictoryModal(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showVictoryModal]);

  /* load browser voices reliably (they often arrive asynchronously) */
  useEffect(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const synth = window.speechSynthesis;
    const loadVoices = () => setVoices(synth.getVoices().filter(isEnglish));
    loadVoices();
    synth.onvoiceschanged = loadVoices;
    return () => { synth.onvoiceschanged = null; };
  }, []);

  /* choose a natural default voice when nothing valid is selected */
  useEffect(() => {
    if (!ready || voices.length === 0) return;
    if (!voices.some((v) => v.voiceURI === voiceURI)) {
      const d = pickDefaultVoice(voices);
      if (d) defer(() => setVoiceURI(d.voiceURI));
    }
  }, [voices, voiceURI, ready]);

  const speak = useCallback((text: string, voiceOverride?: SpeechSynthesisVoice | null) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    seqCancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = voiceOverride ?? voices.find((x) => x.voiceURI === voiceURI) ?? null;
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "en-US"; }
    u.rate = rate;
    window.speechSynthesis.speak(u);
  }, [voices, voiceURI, rate]);

  /** Stops all speech, including a sentence that is waiting in its pause. */
  const stopSpeech = () => {
    seqCancel();
    window.speechSynthesis?.cancel();
  };

  /**
   * Reads the pieces of a sentence in order, waiting `gapMs` between pieces (where a blank was),
   * using the selected voice and speed.
   */
  const speakSeq = useCallback((pieces: string[], gapMs = 800) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const token = seqBegin();
    const v = voices.find((x) => x.voiceURI === voiceURI) ?? null;
    const playAt = (i: number) => {
      if (!seqIsCurrent(token) || i >= pieces.length) return;
      const next = () => {
        if (!seqIsCurrent(token) || i + 1 >= pieces.length) return;
        seqSchedule(() => playAt(i + 1), gapMs);
      };
      const text = pieces[i].trim();
      if (!text) { next(); return; } // blank at the very start / end: still pause
      const u = new SpeechSynthesisUtterance(text);
      if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = "en-US"; }
      u.rate = rate;
      u.onend = next;
      synth.speak(u);
    };
    playAt(0);
  }, [voices, voiceURI, rate]);

  /** Vocab question audio: a real pause at the blank until answered, the full sentence afterwards. */
  const speakVocab = (q: VocabQuiz, answered: boolean) => {
    if (answered) speak(q.full_sentence);
    else speakSeq(q.sentence_with_blank.split(/_{2,}/));
  };

  const changeVoice = (uri: string) => {
    setVoiceURI(uri);
    speak(PREVIEW_TEXT, voices.find((v) => v.voiceURI === uri) ?? null);
  };
  const toggleRate = () => setRate((r) => (r === 1 ? SLOW_RATE : 1));

  /* ---------- On-demand Thai translation (cached per sentence) ---------- */
  const toggleTranslate = async (text: string) => {
    const cur = tr[text];
    if (cur?.loading) return;
    if (cur?.text) { // already translated: just show / hide, no extra API call
      setTr((p) => ({ ...p, [text]: { ...cur, show: !cur.show } }));
      return;
    }
    setTr((p) => ({ ...p, [text]: { show: true, loading: true } }));
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "translate", text }),
      });
      const d = (await res.json().catch(() => ({}))) as { translation_th?: string; error?: string };
      if (!res.ok || !d.translation_th) throw new Error(d.error);
      const translated = d.translation_th;
      setTr((p) => ({ ...p, [text]: { show: true, text: translated } }));
    } catch {
      setTr((p) => ({ ...p, [text]: { show: true, error: true } }));
    }
  };

  const translateBtn = (text: string) => {
    const t = tr[text];
    return (
      <button onClick={() => toggleTranslate(text)} disabled={t?.loading}
        className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-amber-200 hover:bg-white/5 disabled:opacity-60">
        <Languages size={12} />{t?.loading ? "กำลังแปล…" : t?.show && t.text ? "ซ่อนคำแปล" : "แปลไทย"}
      </button>
    );
  };

  const translationBox = (text: string, className = "") => {
    const t = tr[text];
    if (!t?.show || t.loading) return null;
    if (t.error) return <p className={`text-xs text-red-400 ${className}`}>แปลไม่สำเร็จ กรุณากด “แปลไทย” อีกครั้ง</p>;
    if (!t.text) return null;
    return <p className={`rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-sm text-amber-100 ${className}`}>{t.text}</p>;
  };

  const nextUnlockedId = (st: Record<number, Status>) => (STAGES.find((s) => st[s.id] === "unlocked") ?? STAGES[0]).id;

  const goHome = () => { setView("home"); window.scrollTo({ top: 0 }); };
  const goStages = () => { setView("stages"); window.scrollTo({ top: 0 }); };
  const goVocab = () => { setView("vocab"); window.scrollTo({ top: 0 }); };
  const goFreeTalk = () => { setView("freetalk"); window.scrollTo({ top: 0 }); };
  const goShadowing = () => { setView("shadowing"); window.scrollTo({ top: 0 }); };
  const goStory = () => { setView("story"); window.scrollTo({ top: 0 }); };
  const goPresent = () => { setView("present"); window.scrollTo({ top: 0 }); };
  /** Jump to a 10-stage chapter: select a stage in it for the preview card and scroll to the top of the roadmap. */
  const goChapter = (ch: number) => {
    const c = Math.max(0, Math.min(CHAPTER_COUNT - 1, ch));
    const inChapter = STAGES.slice(c * CHAPTER_SIZE, (c + 1) * CHAPTER_SIZE);
    const pick = inChapter.find((s) => status[s.id] === "unlocked") ?? inChapter[0];
    setCurrentChapter(c);
    setSelected(pick ? pick.id : 0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const goCareer = () => { setCareerOpen(null); setCareerStoryOpen(null); setCareerPresentOpen(null); setView("career"); window.scrollTo({ top: 0 }); };

  /** Starts (or restarts) a stage: this also resets the chat, so it doubles as "Play Again". */
  const enter = (s: Stage) => {
    stopSpeech(); arenaMic.cancelRecording();
    if (victoryTimer.current) { clearTimeout(victoryTimer.current); victoryTimer.current = null; }
    setStage(s); setMsgs([{ role: "ai", text: s.greeting }]); setInput(""); setHint(0);
    setHintOpen(false); setKwOpen({}); setDynHint(null); setHintNew(false); setStageCleared(false); setShowVictoryModal(false);
    setError(""); setSelected(s.id); setCurrentChapter(chapterOf(s.id)); setView("arena");
    window.scrollTo({ top: 0 }); speak(s.greeting);
  };
  const leave = () => {
    if (victoryTimer.current) { clearTimeout(victoryTimer.current); victoryTimer.current = null; }
    stopSpeech(); arenaMic.cancelRecording(); goStages();
  };
  const backToRoadmap = () => {
    if (victoryTimer.current) { clearTimeout(victoryTimer.current); victoryTimer.current = null; }
    setShowVictoryModal(false);
    setStageCleared(false);
    stopSpeech();
    const targetId = stage && status[stage.id] === "completed" && stage.id < STAGES.length ? stage.id + 1 : stage?.id ?? nextUnlockedId(status);
    setSelected(targetId);
    setCurrentChapter(chapterOf(targetId));
    goStages();
  };
  /** "Next Stage →" (or back to the roadmap after the final stage). Used by the modal and the banner button. */
  const goNext = () => {
    if (!stage || stage.id >= STAGES.length) { backToRoadmap(); return; }
    const nxt = STAGES.find((s) => s.id === stage.id + 1);
    if (nxt) enter(nxt); else backToRoadmap();
  };

  /* ---------- Account + cloud sync (Supabase) ---------- */
  // The latest progress, readable from async callbacks without stale closures.
  // (written in an effect after each commit; it is declared before the effects that read these refs, so they always see the latest values)
  useEffect(() => {
    progressRef.current = {
      status, career, completedStories, storyHistory, presentHistory, vocabMastered, vocabRecent, vocabHistory, saved, quests, recent, streak, stars,
    };
    starsRef.current = stars;
  });

  /* A star is earned when a mission goes from incomplete to complete. Each quest awards once per day / week cycle:
     the keys of already-awarded quests are remembered in `stars.awarded` (and saved with a signed-in account). */
  useEffect(() => {
    const prev = prevQuestRef.current;
    prevQuestRef.current = quests;
    if (!ready || !prev || !prev.dailyResetDate || !quests.dailyResetDate) return; // baseline only: nothing to compare yet
    const awarded = new Set<string>(starsRef.current.awarded);
    let yellow = 0;
    let purple = 0;
    for (const d of QUEST_DEFS) {
      const before = prev.progress[d.id] ?? 0;
      const after = quests.progress[d.id] ?? 0;
      if (before >= d.target || after < d.target) continue; // not a fresh completion
      const cycle = d.kind === "daily" ? quests.dailyResetDate : quests.weeklyResetKey;
      const prevCycle = d.kind === "daily" ? prev.dailyResetDate : prev.weeklyResetKey;
      if (cycle !== prevCycle) continue; // data was replaced or a new cycle started: not progress made just now
      const key = `${d.kind === "daily" ? "d" : "w"}:${cycle}:${d.id}`;
      if (awarded.has(key)) continue; // already rewarded in this cycle
      awarded.add(key);
      if (d.kind === "daily") yellow++; else purple++;
    }
    if (yellow === 0 && purple === 0) return;
    const keep = Array.from(awarded).filter((k) => k.startsWith(`d:${quests.dailyResetDate}:`) || k.startsWith(`w:${quests.weeklyResetKey}:`));
    setStars((s) => ({ yellow: s.yellow + yellow, purple: s.purple + purple, awarded: keep }));
    setStarToast({
      kind: yellow > 0 && purple > 0 ? "both" : yellow > 0 ? "yellow" : "purple",
      text: yellow > 0 && purple > 0 ? `+${yellow} Yellow Star & +${purple} Purple Star earned!`
        : yellow > 0 ? `+${yellow} Yellow Star! Daily mission complete` : `+${purple} Purple Star! Weekly mission complete`,
    });
  }, [quests, ready]);

  /* the star toast hides itself */
  useEffect(() => {
    if (!starToast) return;
    const t = setTimeout(() => setStarToast(null), 3500);
    return () => clearTimeout(t);
  }, [starToast]);

  /** Puts progress (a cloud account's data, or a blank slate) into component state. */
  const applyProgress = (p: Progress) => {
    setStatus(p.status); setCareer(p.career); setCompletedStories(p.completedStories); setStoryHistory(p.storyHistory);
    setPresentHistory(p.presentHistory); setVocabMastered(p.vocabMastered); setVocabRecent(p.vocabRecent);
    setVocabHistory(p.vocabHistory); setSaved(p.saved);
    prevQuestRef.current = p.quests; setStars(p.stars); // replaced data must not look like freshly earned stars
    setQuests(p.quests); setRecent(p.recent); setStreak(p.streak);
    const activeId = (STAGES.find((s) => p.status[s.id] === "unlocked") ?? STAGES[0]).id;
    setSelected(activeId);
    setCurrentChapter(Math.floor((activeId - 1) / CHAPTER_SIZE));
  };

  /* restore the session and follow sign-in / sign-out */
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession()
      .then(({ data }) => { if (active) setUser(data.session?.user ?? null); })
      .catch(() => { /* stay a guest */ })
      .finally(() => { if (active) setAuthChecked(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => { setUser(session?.user ?? null); setAuthChecked(true); });
    return () => { active = false; sub.subscription.unsubscribe(); };
  }, []);

  /* signed in: load ONLY the cloud account's data (guest progress is never merged or imported); signed out: back to an empty guest session */
  useEffect(() => {
    if (!supabase || !user || !ready) {
      const signedOut = !user;
      const hadUser = hadUserRef.current;
      if (signedOut) hadUserRef.current = false;
      defer(() => {
        setCloudReady(false);
        if (signedOut) {
          setSyncStatus("idle"); setSyncError("");
          if (hadUser) applyProgress(blankProgress(new Date()));
        }
      });
      return;
    }
    hadUserRef.current = true;
    const client = supabase;
    const uid = user.id;
    let cancelled = false;
    (async () => {
      setSyncStatus("syncing"); setSyncError("");
      const { data: row, error } = await client.from("user_progress").select("*").eq("user_id", uid).maybeSingle();
      if (cancelled) return;
      const now = new Date();
      if (error) {
        applyProgress(blankProgress(now)); // never show guest progress under a signed-in account, and never upload over the cloud copy
        setSyncStatus("error"); setSyncError(error.message);
        return;
      }
      const { progress, streakDay } = cloudToProgress(row as Record<string, unknown> | null, now);
      streakDayRef.current = streakDay;
      applyProgress(progress);
      setCloudReady(true); // the upload effect below then saves the loaded progress (a brand-new account gets its first row)
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, ready]);

  /* whenever progress changes, upsert it to the cloud in the background (signed-in users only) */
  useEffect(() => {
    if (!supabase || !user || !cloudReady) return;
    const client = supabase;
    const uid = user.id;
    const timer = setTimeout(async () => {
      setSyncStatus("syncing");
      const { error } = await client.from("user_progress").upsert(
        buildCloudRow(uid, progressRef.current, new Date().toISOString(), streakDayRef.current), { onConflict: "user_id" });
      if (error) { setSyncStatus("error"); setSyncError(error.message); }
      else { setSyncStatus("synced"); setSyncError(""); }
    }, 1200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, cloudReady, status, career, completedStories, storyHistory, presentHistory, vocabMastered, vocabRecent, vocabHistory, saved, quests, recent, streak, stars]);

  /** Signed out: go to the dedicated login page. Signed in: toggle the account menu. */
  const openProfile = () => {
    if (user) { setAccountOpen((o) => !o); return; }
    router.push("/login");
  };

  /* Route gate: signed-in users and chosen guests may stay on "/", everyone else is sent to /login */
  useEffect(() => {
    if (!authChecked) return;
    if (user) {
      try { sessionStorage.removeItem("speakpulse_guest"); } catch { /* ignore */ }
      defer(() => setGuestOk(false));
      return;
    }
    let guest = false;
    try { guest = sessionStorage.getItem("speakpulse_guest") === "true"; } catch { /* ignore */ }
    if (guest) defer(() => setGuestOk(true));
    else router.replace("/login");
  }, [authChecked, user, router]);

  const signOut = async () => {
    setAccountOpen(false);
    try { sessionStorage.removeItem("speakpulse_guest"); } catch { /* ignore */ }
    if (supabase) { try { await supabase.auth.signOut(); } catch { /* the listener above still clears the session if it worked */ } }
    router.replace("/login");
  };

  /* click outside / Esc closes the account popover and the sign-in modal */
  useEffect(() => {
    if (!accountOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) setAccountOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAccountOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);
  /* ---------- Missions + recent history ---------- */
  /** +1 on the given quests (daily/weekly are reset first if the day or week changed). */
  const bumpQuests = (ids: QuestId[]) => {
    const now = new Date(); // read here (event handler), not inside the state updater
    setQuests((q) => {
      const n = normalizeQuests(q, now);
      const progress = { ...n.progress };
      for (const id of ids) {
        const def = QUEST_DEFS.find((d) => d.id === id);
        if (def) progress[id] = Math.min(def.target, (progress[id] ?? 0) + 1);
      }
      return { ...n, progress };
    });
  };

  /** Prepends a finished session to the 10-item recent history. */
  const pushRecent = (mode: RecentMode, title: string, detail?: string) => {
    const at = new Date().toISOString();
    const id = makeId();
    setRecent((r) => [{ id, mode, title, detail, at }, ...r].slice(0, 10));
  };

  /** Vocabulary answers are grouped into one entry per quiz session (30 minutes) so they don't flood the list. */
  const pushVocabRecent = (word: string, correct: boolean) => {
    const now = nowMs();
    const atIso = new Date(now).toISOString();
    const newId = makeId();
    setRecent((r) => {
      const head = r[0];
      if (head && head.mode === "Vocabulary" && head.count && now - new Date(head.at).getTime() < 30 * 60 * 1000) {
        const count = head.count + 1;
        const right = (head.correct ?? 0) + (correct ? 1 : 0);
        return [{ ...head, count, correct: right, detail: `${count} questions · ${right} correct · last word: ${word}`, at: atIso }, ...r.slice(1)];
      }
      return [
        {
          id: newId, mode: "Vocabulary" as RecentMode, title: "Vocabulary quiz",
          detail: `1 question · ${correct ? 1 : 0} correct · last word: ${word}`, count: 1, correct: correct ? 1 : 0, at: atIso,
        },
        ...r,
      ].slice(0, 10);
    });
  };

  const toggleFlame = () => {
    if (!flameOpen) {
      const now = new Date();
      setFlameNow(now);
      setQuests((q) => normalizeQuests(q, now)); // reset stale daily / weekly quests whenever the panel opens
    }
    setFlameOpen(!flameOpen);
  };

  /* click outside or Esc closes the streak panel */
  useEffect(() => {
    if (!flameOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (flameRef.current && !flameRef.current.contains(e.target as Node)) setFlameOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFlameOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [flameOpen]);

  /* ---------- Present mode ---------- */
  /** Stops recording but keeps what was said: it is transcribed and added to the text box. */
  const stopPresentMics = () => {
    void presentMic.stopRecording(); void presentQaMic.stopRecording();
  };
  /** Throws away recordings, pending transcriptions and failed uploads. */
  const cancelPresentMics = () => {
    presentMic.cancelRecording(); presentQaMic.cancelRecording();
  };

  /** Clears the current run (transcript, Q&A, results, timer) and sets the target duration. */
  const resetPresentRun = (duration: number) => {
    cancelPresentMics(); stopSpeech();
    setPRunning(false); setPDuration(duration); setPTimeLeft(duration);
    setPTranscript(""); setPQaAnswer(""); setPStep("deliver"); setPEval(null); setPTimeUsed(0);
    setPActiveCard(0); setPStuckOpen({}); setPStuckThOpen({}); setPError(""); setPCopied(false); setPQaThOpen(false);
    setPQaIndex(0); setPQaAnswers([]); setPHintOpen(false);
  };

  const loadPreset = (pr: (typeof PRESENT_PRESETS)[number]) => {
    resetPresentRun(pr.duration);
    setPBlueprint(pr.blueprint); setPTopicUsed(pr.topic); setPPreset(pr.id);
  };

  const generateCueCards = async () => {
    const topic = pTopic.trim();
    if (pLoading) return;
    if (topic.length < 5) { setPError("กรุณาพิมพ์หัวข้อหรือไอเดียการนำเสนอเป็นภาษาอังกฤษ (อย่างน้อย 5 ตัวอักษร)"); return; }
    stopPresentMics(); setPLoading(true); setPError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "present_setup", topic, durationSeconds: pDuration }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<PresentSetup> & { error?: string };
      if (!res.ok || !Array.isArray(d.cue_cards) || d.cue_cards.length === 0) throw new Error(d.error);
      resetPresentRun(pDuration);
      setPBlueprint({ ...(d as PresentSetup), slides: deriveSlides(d as PresentSetup) }); setPTopicUsed(topic); setPPreset(null);
    } catch (e) {
      setPError(e instanceof Error && e.message ? e.message : "สร้างการ์ดไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setPLoading(false); }
  };

  /* ---------- Upload a document / slide deck (Gemini builds slides + speaking cue cards) ---------- */
  const pickDocFile = (f: File | null) => {
    setPError("");
    if (!f) { setPDocFile(null); return; }
    const ext = extOf(f.name);
    if (!UPLOAD_DOC_EXTS.includes(ext)) { setPError(`ไม่รองรับไฟล์ “${f.name}” รองรับเฉพาะ PDF, DOCX, TXT, MD${legacyOfficeHint(ext)}`); return; }
    if (f.size === 0) { setPError(`ไฟล์ “${f.name}” ว่างเปล่า`); return; }
    if (f.size > MAX_UPLOAD_BYTES) { setPError(`ไฟล์ “${f.name}” ใหญ่เกินไป (${formatBytes(f.size)}) จำกัดไม่เกิน ${formatBytes(MAX_UPLOAD_BYTES)}`); return; }
    setPDocFile(f);
  };

  const pickDeckFiles = (list: FileList | File[] | null) => {
    setPError("");
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    if (files.length > 10) { setPError("เลือกรูปสไลด์ได้สูงสุด 10 รูป"); return; }
    for (const f of files) {
      const ext = extOf(f.name);
      if (!UPLOAD_DECK_EXTS.includes(ext)) { setPError(`ไม่รองรับไฟล์ “${f.name}” รองรับเฉพาะ PDF, PPTX, PNG, JPG, WEBP${legacyOfficeHint(ext)}`); return; }
      if (f.size === 0) { setPError(`ไฟล์ “${f.name}” ว่างเปล่า`); return; }
      const limit = UPLOAD_IMAGE_EXTS.includes(ext) ? MAX_IMAGE_BYTES : MAX_UPLOAD_BYTES;
      if (f.size > limit) { setPError(`ไฟล์ “${f.name}” ใหญ่เกินไป (${formatBytes(f.size)}) จำกัดไม่เกิน ${formatBytes(limit)}`); return; }
    }
    if (files.length > 1 && !files.every((f) => UPLOAD_IMAGE_EXTS.includes(extOf(f.name)))) {
      setPError("เลือกได้ 1 ไฟล์ PDF / PPTX หรือรูปภาพสไลด์หลายรูป (ห้ามปนกัน)"); return;
    }
    setPDeckFiles(files);
  };

  const uploadPresentFile = async (kind: "document" | "slides") => {
    const files = kind === "document" ? (pDocFile ? [pDocFile] : []) : pDeckFiles;
    if (files.length === 0 || pUploading || pLoading) return;
    stopPresentMics(); setPUploading(kind); setPError(""); setPUploadNote("");
    try {
      // Heavy work (PDF / DOCX / PPTX parsing, thumbnails) happens here in the browser, so only light JSON reaches /api/chat.
      const first = files[0];
      const ext = extOf(first.name);
      const payload: Record<string, unknown> = {
        mode: "present_upload", kind, durationSeconds: pDuration, fileName: files.map((f) => f.name).join(", "),
      };
      let imageUrls: string[] = [];

      if (kind === "document") {
        if (pFocus.trim()) payload.focus = pFocus.trim();
        let text = "";
        if (ext === "pdf") {
          setPUploadNote("Reading your PDF in the browser...");
          const r = await extractPdfText(first, { maxPages: 25, maxChars: 18000, onProgress: (d, t) => setPUploadNote(`Reading PDF page ${d} / ${t}...`) });
          text = r.text;
        } else if (ext === "docx") {
          setPUploadNote("Reading your document...");
          text = await extractDocxText(first);
        } else {
          text = await first.text();
        }
        text = text.replace(/\r/g, "").trim().slice(0, 24000);
        if (text.length < 30) throw new Error("ไม่พบข้อความในเอกสารนี้ (ไฟล์อาจว่างหรือเป็นรูปภาพล้วน ลองอัปโหลดเป็นสไลด์แทน)");
        payload.text = text;
      } else if (ext === "pptx") {
        setPUploadNote("Reading your slides...");
        const slides = await extractPptxSlides(first);
        if (!slides.some((sl) => sl.text.trim())) throw new Error("ไม่พบข้อความในสไลด์ (อาจเป็นรูปภาพล้วน ลองอัปโหลดเป็น PDF หรือรูปภาพแทน)");
        payload.slides = slides.slice(0, 12);
      } else if (ext === "pdf") {
        setPUploadNote("Reading your PDF in the browser...");
        const r = await extractPdfSlides(first, { maxSlides: 12, onProgress: (d, t) => setPUploadNote(`Rendering slide previews ${d} / ${t}...`) });
        payload.slides = r.slides;
        payload.images = r.images;
        imageUrls = r.images; // real slide previews for the 16:9 viewer, and slide visuals for Gemini
      } else {
        setPUploadNote("Compressing slide images...");
        imageUrls = await compressSlideImages(files);
        payload.images = imageUrls;
      }

      setPUploadNote(kind === "document" ? "Analyzing document & building slides..." : "Reading your slides & writing speaking guidelines...");
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<PresentSetup> & { error?: string };
      if (!res.ok || !Array.isArray(d.cue_cards) || d.cue_cards.length === 0) throw new Error(d.error);
      const bp = d as PresentSetup;
      const slides = deriveSlides(bp).map((s, i) => (imageUrls[i] ? { ...s, image: imageUrls[i] } : s));
      resetPresentRun(pDuration);
      setPBlueprint({ ...bp, slides });
      setPTopicUsed(kind === "document" ? `Document: ${first.name}` : `Slides: ${files.length > 1 ? `${files.length} images` : first.name}`);
      setPPreset(null);
    } catch (e) {
      setPError(e instanceof Error && e.message ? e.message : "วิเคราะห์ไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setPUploading(null); setPUploadNote(""); }
  };

  const changePresentDuration = (sec: number) => {
    if (pRunning) return;
    setPDuration(sec); setPTimeLeft(sec);
  };
  const togglePresentTimer = () => { if (pTimeLeft > 0) setPRunning((r) => !r); };
  const resetPresentTimer = () => { setPRunning(false); setPTimeLeft(pDuration); };

  /** Presentation delivery: tap to start, tap again to stop. Starting to speak also starts the countdown. */
  const togglePresentMic = () => {
    if (presentMic.isTranscribing) return;
    if (presentMic.isRecording) { void presentMic.stopRecording(); return; }
    stopSpeech(); setPError("");
    void presentMic.startRecording({ prompt: pTopicUsed || pBlueprint?.title }).then((started) => {
      if (started && pTimeLeft > 0) setPRunning(true);
    });
  };

  /** Q&A answer dictation. */
  const togglePresentQaMic = () => {
    if (presentQaMic.isTranscribing) return;
    if (presentQaMic.isRecording) { void presentQaMic.stopRecording(); return; }
    stopSpeech(); setPError("");
    void presentQaMic.startRecording({ prompt: pBlueprint?.qa_questions[pQaIndex]?.question });
  };

  const finishPresentation = () => {
    if (!pBlueprint || micBusy(presentMic)) return;
    if (pTranscript.trim().length < 5) { setPError("Completely Before Finish Presentation"); return; }
    cancelPresentMics(); setPRunning(false);
    setPTimeUsed(Math.max(0, pDuration - pTimeLeft));
    setPError(""); setPStep("qa");
    speak(pBlueprint.qa_questions[0]?.question ?? ""); // the boss / client asks the first question aloud
  };

  /** Saves the current answer and moves on to the next question (the hint is hidden again). */
  const nextQaQuestion = () => {
    if (!pBlueprint || micBusy(presentQaMic)) return;
    if (pQaAnswer.trim().length < 2) { setPError("Answer This Question First (Speak or Type) Then Proceed to the Next"); return; }
    cancelPresentMics(); setPError("");
    const nextIdx = pQaIndex + 1;
    setPQaAnswers((a) => [...a, pQaAnswer.trim()]);
    setPQaAnswer(""); setPHintOpen(false); setPQaThOpen(false); setPQaIndex(nextIdx);
    speak(pBlueprint.qa_questions[nextIdx]?.question ?? "");
  };

  const getExecutiveFeedback = async () => {
    if (!pBlueprint || pEvalLoading || micBusy(presentQaMic)) return;
    const answers = [...pQaAnswers, pQaAnswer.trim()];
    if (pQaIndex !== pBlueprint.qa_questions.length - 1 || answers.length !== pBlueprint.qa_questions.length || answers.some((a) => a.length < 2)) {
      setPError("Answer all Q&A questions before submitting feedback"); return;
    }
    const qa = pBlueprint.qa_questions.map((q, i) => ({ question: q.question, question_th: q.question_th, answer: answers[i] }));
    cancelPresentMics(); stopSpeech(); setPEvalLoading(true); setPError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "present_eval",
          topic: pTopicUsed,
          cueCards: pBlueprint.cue_cards.map((c) => ({ section_name: c.section_name, key_points: c.key_points })),
          presentationTranscript: pTranscript.trim(),
          qaPairs: qa.map((x) => ({ question: x.question, answer: x.answer })),
          timeUsedSeconds: pTimeUsed,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<PresentEval> & { error?: string };
      if (!res.ok || !d.executive_rewrite) throw new Error(d.error);
      const evaluation = d as PresentEval;
      setPEval(evaluation); setPQaAnswers(answers); setPStep("done");
      const record: PresentRecord = {
        id: timeId(), topic: pTopicUsed, title: pBlueprint.title, audience_role: pBlueprint.audience_role,
        durationSeconds: pDuration, timeUsedSeconds: pTimeUsed, completedAt: new Date().toISOString(),
        cueCards: pBlueprint.cue_cards, transcript: pTranscript.trim(), qa, evaluation,
      };
      setPresentHistory((h) => [record, ...h].slice(0, 30)); // saved to My Career
      bumpQuests(["d_session", "w_present"]);
      pushRecent("Present", pBlueprint.title, pTopicUsed ? `Topic: ${pTopicUsed}` : undefined);
    } catch (e) {
      setPError(e instanceof Error && e.message ? e.message : "ประเมินไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setPEvalLoading(false); }
  };

  const copyScript = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* clipboard not available */ }
      document.body.removeChild(ta);
    }
    setPCopied(true);
    setTimeout(() => setPCopied(false), 2000);
  };

  /** Returns Presentation Studio to its clean, empty state: session, cue cards, transcript, Q&A / evaluation, timer, uploads and messages. */
  const resetPresentationStudio = () => {
    resetPresentRun(pDuration); // stops mics + speech, pauses and resets the timer, clears transcript / Q&A / evaluation / active card / hints / errors
    setPBlueprint(null); setPPreset(null); setPTopic(""); setPTopicUsed("");
    setPDocFile(null); setPDeckFiles([]); setPFocus("");
    setPUploadNote(""); setPError(""); setPCopied(false);
    if (docInputRef.current) docInputRef.current.value = ""; // so the same file can be picked again straight away
    if (deckInputRef.current) deckInputRef.current.value = "";
  };

  const practiceAnotherPitch = () => {
    resetPresentRun(pDuration);
    setPBlueprint(null); setPPreset(null); setPTopic(""); setPTopicUsed("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /* countdown timer (on hold while the delivery is being transcribed, so waiting doesn't count as speaking time) */
  const presentTranscribing = presentMic.isTranscribing;
  useEffect(() => {
    if (!pRunning || presentTranscribing) return;
    const id = setInterval(() => setPTimeLeft((t) => (t > 0 ? t - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [pRunning, presentTranscribing]);
  useEffect(() => { if (pRunning && pTimeLeft === 0) defer(() => setPRunning(false)); }, [pRunning, pTimeLeft]);

  /* leaving the Present tab pauses the timer (the microphones are handled together with the others below) */
  useEffect(() => {
    if (view !== "present") defer(() => setPRunning(false));
  }, [view]);

  /* bring the newly revealed step into view */
  useEffect(() => {
    if (view !== "present") return;
    if (pStep === "qa") document.getElementById("present-step-b")?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (pStep === "done") document.getElementById("present-step-c")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [pStep, view]);

  /* ---------- Free Talk (casual chat with an AI buddy) ---------- */
  const askBuddy = async (opts: { message?: string; starter?: string }) => {
    if (ftBusy || (opts.message !== undefined && micBusy(ftMic))) return;
    const message = opts.message?.trim();
    if (!message && !opts.starter) return;
    const history = ftMsgs.slice(-20).map(({ role, text }) => ({ role, text }));
    const myReq = ++ftReqRef.current; // lets "Clear Chat" cancel a reply that is still on its way
    ftMic.cancelRecording();
    if (message) setFtMsgs((ms) => [...ms, { role: "user", text: message }]);
    setFtInput(""); setFtBusy(true); setFtError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "free_talk", history, message, starter: opts.starter }),
      });
      const d = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (myReq !== ftReqRef.current) return; // chat was cleared meanwhile
      if (!res.ok || !d.reply) throw new Error(d.error);
      const reply = d.reply;
      setFtMsgs((ms) => [...ms, { role: "ai", text: reply }]);
      if (ftAutoSpeak) speak(reply);
    } catch (e) {
      if (myReq !== ftReqRef.current) return;
      setFtError(e instanceof Error && e.message ? e.message : "เชื่อมต่อเพื่อน AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (myReq === ftReqRef.current) setFtBusy(false);
    }
  };

  /** Wipes the conversation so the user can start a fresh chat right away (no confirmation needed). */
  const clearFreeTalk = () => {
    ftReqRef.current++;
    ftMic.cancelRecording();
    stopSpeech();
    setFtMsgs([]); setFtInput(""); setFtBusy(false); setFtError("");
  };

  const toggleFtMic = () => {
    if (ftMic.isTranscribing || ftCallActive) return;
    if (ftMic.isRecording) { void ftMic.stopRecording(); return; }
    stopSpeech(); setFtError("");
    void ftMic.startRecording({ prompt: lastAiText(ftMsgs) });
  };

  /* follow the newest message (the sticky input bar covers the bottom, hence the scroll margin on the end marker) */
  useEffect(() => {
    if (view === "freetalk" && (ftMsgs.length > 0 || ftBusy)) ftEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [ftMsgs, ftBusy, view]);

  /* ---------- Story mode ---------- */
  /** Reads the story sentence by sentence (long single utterances get cut off in some browsers), then the opening question. */
  const playStory = (s: Story) => {
    speakSeq([...toSentences(s.storyText), s.openingQuestion], 350);
  };

  const enterStory = (s: Story) => {
    stopSpeech(); storyMic.cancelRecording();
    setStory(s); setStoryMsgs([{ role: "ai", text: s.openingQuestion }]); setStoryInput(""); setStoryDone(false);
    setStoryError(""); setShowSummary(false); setShowReactions(false); setThOpen({}); setRevealedReactionHints({}); setShowScript(true);
    setView("storyArena"); window.scrollTo({ top: 0 });
    playStory(s);
  };

  const leaveStory = () => {
    stopSpeech(); storyMic.cancelRecording();
    setView("story"); window.scrollTo({ top: 0 });
  };

  const toggleStoryMic = () => {
    if (storyMic.isTranscribing) return;
    if (storyMic.isRecording) { void storyMic.stopRecording(); return; }
    stopSpeech(); setStoryError("");
    void storyMic.startRecording({ prompt: lastAiText(storyMsgs) });
  };

  const sendStory = async () => {
    const text = storyInput.trim();
    if (!text || storyBusy || !story || storyDone || micBusy(storyMic)) return;
    const sid = story.id;
    const meta = { title: story.title, category: story.category, coverImage: story.coverImage };
    const history = storyMsgs.map(({ role, text }) => ({ role, text })); // full chat so far
    const turn = storyMsgs.filter((m) => m.role === "user").length + 1; // which reply this is
    const idx = storyMsgs.length;
    const base: StoryMsg[] = [...storyMsgs, { role: "user", text }];
    setStoryMsgs(base);
    setStoryInput(""); setStoryBusy(true); setStoryError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "story_chat", storyId: sid, history, turn, message: text }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error);
      }
      const d = (await res.json()) as {
        ai_reply: string; ai_reply_th: string; natural_phrase: string; feedback_th: string; is_story_completed: boolean;
      };
      const next: StoryMsg[] = [...base];
      next[idx] = { ...next[idx], natural: d.natural_phrase || undefined, tip: d.feedback_th || undefined };
      next.push({ role: "ai", text: d.ai_reply, th: d.ai_reply_th || undefined });
      setStoryMsgs(next);
      speak(d.ai_reply);
      if (d.is_story_completed) {
        setStoryDone(true);
        bumpQuests(["d_session", "w_story"]);
        pushRecent("Story", `Story ${sid}: ${meta.title}`, meta.category);
        setCompletedStories((c) => (c.includes(sid) ? c : [...c, sid]));
        const completedAt = new Date().toISOString();
        setStoryHistory((h) => [
          { storyId: sid, ...meta, completed: true, completedAt, messages: next },
          ...h.filter((r) => r.storyId !== sid),
        ]);
      }
    } catch (e) {
      setStoryError(e instanceof Error && e.message ? e.message : "เชื่อมต่อ AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setStoryBusy(false); }
  };

  /* keep the newest chat message in view (but don't jump past the banner when the episode opens) */
  useEffect(() => {
    if (view === "storyArena" && (storyMsgs.length > 1 || storyBusy)) {
      storyEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [storyMsgs, storyBusy, view]);

  /* ---------- Vocabulary mode ---------- */
  const loadQuiz = async (topicId: string = vocabTopic) => {
    pronMic.cancelRecording();
    stopSpeech();
    const reqId = ++quizReq.current;
    setQuiz(null); setPicked(null); setHeard(""); setPronOk(false); setPronTarget(null);
    setPronError(""); setQuizError(""); setQuizLoading(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "vocab_quiz", topic: topicId, excludeWords: vocabRecent.slice(0, 30) }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<VocabQuiz> & { error?: string };
      if (reqId !== quizReq.current) return; // a newer request replaced this one
      if (!res.ok || !d.target_word || !Array.isArray(d.choices)) throw new Error(d.error);
      const q = d as VocabQuiz;
      setQuiz(q);
      setVocabRecent((r) => [q.target_word, ...r.filter((w) => w.toLowerCase() !== q.target_word.toLowerCase())].slice(0, 40));
    } catch (e) {
      if (reqId !== quizReq.current) return;
      setQuizError(e instanceof Error && e.message ? e.message : "โหลดโจทย์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (reqId === quizReq.current) setQuizLoading(false);
    }
  };

  const changeVocabTopic = (id: string) => {
    if (id === vocabTopic && quiz && !quizError) return;
    setVocabTopic(id);
    loadQuiz(id);
  };

  const chooseAnswer = (choice: string) => {
    if (!quiz || picked) return;
    setPicked(choice);
    const item: VocabHistoryItem = {
      target_word: quiz.target_word, phonetic: quiz.phonetic, meaning_th: quiz.meaning_th,
      synonyms: quiz.synonyms, full_sentence: quiz.full_sentence, practicedAt: new Date().toISOString(),
    };
    setVocabHistory((h) => [item, ...h.filter((x) => x.target_word.toLowerCase() !== item.target_word.toLowerCase())]);
    const target = quiz.target_word;
    bumpQuests(["d_vocab"]);
    pushVocabRecent(target, choice.trim().toLowerCase() === target.trim().toLowerCase());
    if (choice.trim().toLowerCase() === target.trim().toLowerCase()) {
      setVocabMastered((m) => (m.some((w) => w.toLowerCase() === target.toLowerCase()) ? m : [target, ...m]));
    }
  };

  /** Record the word / sentence, then compare the transcript with the target. No context hint: it would bias the check. */
  const practicePron = (which: "word" | "sentence") => {
    if (!quiz || pronMic.isTranscribing) return;
    if (pronMic.isRecording) { void pronMic.stopRecording(); return; }
    stopSpeech();
    setPronTarget(which); setHeard(""); setPronOk(false); setPronError("");
    void pronMic.startRecording();
  };

  /* entering the Vocabulary tab loads the first question */
  useEffect(() => {
    if (view !== "vocab") return;
    if (!quiz && !quizLoading && !quizError) defer(() => { loadQuiz(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  /* Auto-read the sentence when a new question loads / the tab opens, and the full sentence after answering */
  useEffect(() => {
    if (view !== "vocab" || !quiz) return;
    speakVocab(quiz, picked !== null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiz, picked, view]);

  const toggleMic = () => {
    if (arenaMic.isTranscribing) return;
    if (arenaMic.isRecording) { void arenaMic.stopRecording(); return; }
    stopSpeech(); setError("");
    void arenaMic.startRecording({ prompt: lastAiText(msgs) });
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy || !stage || micBusy(arenaMic)) return;
    const sid = stage.id;
    const history = msgs.map(({ role, text }) => ({ role, text })); // full conversation so far
    const turn = msgs.filter((m) => m.role === "user").length + 1; // which learner reply this is
    const idx = msgs.length;
    const base: Msg[] = [...msgs, { role: "user", text }];
    setMsgs(base);
    setInput(""); setBusy(true); setError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "chat", stageId: sid, history, turn, message: text }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error);
      }
      const d = (await res.json()) as Feedback & { ai_reply: string; is_stage_cleared: boolean; next_hint?: NextHintResp | null };
      const next: Msg[] = [...base];
      next[idx] = { ...next[idx], feedback: { is_acceptable: d.is_acceptable, feedback_th: d.feedback_th, better_alternative: d.better_alternative } };
      next.push({ role: "ai", text: d.ai_reply });
      setMsgs(next);
      speak(d.ai_reply);
      // The AI asked a new follow-up: swap in keywords + an example answer for that specific question
      if (!d.is_stage_cleared && d.next_hint && Array.isArray(d.next_hint.keywords) && d.next_hint.keywords.length > 0 && d.next_hint.example_sentence) {
        setDynHint({
          keywords: d.next_hint.keywords.map((k) => ({ en: k.word, th: k.meaning_th })),
          example: d.next_hint.example_sentence,
        });
        setKwOpen({});
        setHintVersion((v) => v + 1);
        setHintNew(true);
      }
      if (d.is_stage_cleared) {
        bumpQuests(["d_stage", "w_stage"]);
        pushRecent("Stages", `Stage ${sid}: ${stage.title}`);
        // 1) mark the stage completed and unlock the following stage (works for every stage up to STAGES.length)
        setStatus((s) => normalizeStatus({ ...s, [sid]: "completed" as Status }));
        // 2) save the My Career record: completed flag + full transcript + timestamp
        const clearedAt = new Date().toISOString();
        setCareer((prev) =>
          [
            ...prev.filter((r) => r.stage !== sid),
            { stage: sid, completed: true, clearedAt, msgs: next },
          ].sort((a, b) => a.stage - b.stage)
        );
        setSelected(sid < STAGES.length ? sid + 1 : sid);
        setStageCleared(true);
        if (victoryTimer.current) clearTimeout(victoryTimer.current);
        victoryTimer.current = setTimeout(() => { setShowVictoryModal(true); victoryTimer.current = null; }, 1200);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "เชื่อมต่อ AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setBusy(false); }
  };

  /* leaving a screen releases its microphone: dictation is still transcribed, a pronunciation check is dropped */
  const { stopRecording: stopArenaMic } = arenaMic;
  const { stopRecording: stopStoryMic } = storyMic;
  const { stopRecording: stopFtMic } = ftMic;
  const { stopRecording: stopDeliveryMic } = presentMic;
  const { stopRecording: stopQaMic } = presentQaMic;
  const { cancelRecording: cancelPronMic } = pronMic;
  useEffect(() => {
    if (view !== "arena") void stopArenaMic();
    if (view !== "storyArena") void stopStoryMic();
    if (view !== "freetalk") void stopFtMic();
    if (view !== "present") { void stopDeliveryMic(); void stopQaMic(); }
    if (view !== "vocab") cancelPronMic();
  }, [view, stopArenaMic, stopStoryMic, stopFtMic, stopDeliveryMic, stopQaMic, cancelPronMic]);

  const isSaved = (p: string) => saved.some((x) => x.phrase === p);
  const savePhrase = (phrase: string, stageId: number) => {
    setSaved((s) => (s.some((p) => p.phrase === phrase) ? s : [{ phrase, stage: stageId }, ...s]));
  };
  const saveAllPhrases = (phrases: string[], stageId: number) => {
    setSaved((s) => [...phrases.filter((p) => !s.some((x) => x.phrase === p)).map((phrase) => ({ phrase, stage: stageId })), ...s]);
  };

  /* ---------- Shared UI pieces ---------- */
  /** "Listening" / "Transcribing" line shown next to a mic while it is busy. */
  const micStatus = (mic: WhisperRecorder, listeningText: string, className = "mt-2") => {
    if (!micBusy(mic)) return null;
    return (
      <p role="status" className={`flex items-center gap-1.5 text-xs ${mic.isTranscribing ? "text-amber-200" : "text-blue-300"} ${className}`}>
        {mic.isTranscribing && <Loader2 size={12} className="animate-spin" />}
        {mic.isTranscribing ? "Transcribing your speech… กำลังถอดเสียง" : listeningText}
      </p>
    );
  };
  const nav = (label: string, active: boolean, on: () => void) => (
    <button onClick={on} className={`relative py-5 text-sm transition-colors ${active ? "text-white" : "text-gray-400 hover:text-white"}`}>
      {label}
      {active && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded bg-blue-500" />}
    </button>
  );

  /** One chat message (+ AI feedback). Used in the arena and in My Career history. */
  const renderMsg = (m: Msg, i: number, stageId: number, replay = true) => (
    <div key={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
      {m.role === "user" ? (
        <div className="flex max-w-[85%] items-start gap-2 rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-2.5 text-white">
          <span>{m.text}</span>
        </div>
      ) : (
        <>
          <div className="flex max-w-[85%] items-end gap-2">
            <div className="flex items-start gap-2 rounded-2xl border border-white/10 bg-[#131722] px-4 py-2.5">
              <span>{m.text}</span>
              {replay && (
                <button aria-label="Replay" onClick={() => speak(m.text)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={16} /></button>
              )}
            </div>
            {translateBtn(m.text)}
          </div>
          {translationBox(m.text, "mt-1.5 max-w-[85%]")}
        </>
      )}
      {m.feedback && (
        <div className="mt-2 w-full max-w-[85%] rounded-xl border border-white/10 bg-[#131722] p-3 text-sm">
          <p className="flex items-start gap-2 text-gray-200">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${m.feedback.is_acceptable ? "bg-emerald-400" : "bg-amber-400"}`} />
            {m.feedback.feedback_th}
          </p>
          <div className="mt-2 flex items-center justify-between gap-3 border-t border-white/10 pt-2">
            <p className="text-blue-300">“{m.feedback.better_alternative}”</p>
            <button onClick={() => savePhrase(m.feedback!.better_alternative, stageId)} disabled={isSaved(m.feedback.better_alternative)}
              className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-xs text-gray-300 hover:bg-white/5 disabled:text-emerald-300">
              <Bookmark size={13} />{isSaved(m.feedback.better_alternative) ? "Saved" : "Save Phrase"}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  /** Floating glassmorphic summary card shown next to / below the selected roadmap node. */
  const summaryCard = (s: Stage, st: Status) => (
    <div className="overflow-hidden rounded-2xl border border-indigo-500/30 bg-[#131722]/90 text-left shadow-2xl shadow-indigo-500/10 backdrop-blur-md">
      <SceneBanner key={s.sceneImage} src={s.sceneImage} alt={s.title} className="h-24" />
      <div className="p-5">
        <p className={`text-[11px] font-semibold tracking-wider ${st === "completed" ? "text-emerald-300" : "text-blue-300"}`}>
          STAGE {s.id} • {st === "completed" ? "COMPLETED" : "ACTIVE"}
        </p>
        <h3 className="mt-1 text-lg font-bold text-white">{s.title}</h3>
        <p className="mt-3 text-xs text-gray-400">Scenario</p>
        <p className="text-sm text-gray-200">You&apos;re talking to: {s.role}</p>
        <p className="mt-3 text-xs text-gray-400">Mission</p>
        <p className="text-sm text-gray-200">{s.mission}</p>
        <p className="mt-3 text-xs text-gray-400">Key phrases</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {s.hint1.slice(0, 3).map((k) => (
            <span key={k.en} className="rounded-full border border-indigo-400/20 bg-indigo-500/10 px-2.5 py-0.5 text-xs text-blue-200">{k.en}</span>
          ))}
        </div>
        <button onClick={() => enter(s)}
          className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110">
          {st === "completed" ? "Practice Again" : "Start Stage"} <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );

  /* Voice & speed controls (used in the roleplay arena and the Vocabulary tab) */
  const voiceControls = (
    <div className="ml-auto flex items-center gap-2">
      <select
        aria-label="AI voice"
        value={voiceURI}
        disabled={voices.length === 0}
        onChange={(e) => changeVoice(e.target.value)}
        className="h-9 w-36 rounded-lg border border-white/10 bg-[#131722] px-2 text-xs text-gray-200 outline-none focus:border-indigo-500 disabled:opacity-50 sm:w-44">
        {voices.length === 0 && <option value="">Default voice</option>}
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.voiceURI} className="bg-[#131722]">{v.name} ({v.lang})</option>
        ))}
      </select>
      <button aria-label="Preview voice" title="Preview voice" onClick={() => speak(PREVIEW_TEXT)}
        className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 bg-[#131722] text-gray-300 hover:bg-white/5 hover:text-white">
        <Volume2 size={16} />
      </button>
      <button onClick={toggleRate} aria-label="Toggle speech speed" title="Toggle speech speed"
        className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
          rate === 1 ? "border-white/10 bg-[#131722] text-gray-300 hover:bg-white/5" : "border-indigo-500/40 bg-indigo-500/15 text-blue-200"}`}>
        <Gauge size={14} />{rate === 1 ? "1.0x Normal" : `${SLOW_RATE}x Slow`}
      </button>
    </div>
  );

  /* ---------- Derived data ---------- */
  const detail = careerOpen !== null ? career.find((r) => r.stage === careerOpen) : undefined;
  const detailStage = detail ? STAGES.find((s) => s.id === detail.stage) : undefined;
  const completedCount = STAGES.filter((s) => status[s.id] === "completed" || career.some((r) => r.stage === s.id && r.completed)).length;
  const mastered = showVictoryModal
    ? Array.from(new Set(msgs.filter((m) => m.feedback?.better_alternative).map((m) => m.feedback!.better_alternative)))
    : [];
  const masteredList = stage && mastered.length === 0 ? [stage.hint2] : mastered;
  const allMasteredSaved = masteredList.length > 0 && masteredList.every((p) => isSaved(p));
  const isLastStage = stage ? stage.id >= STAGES.length : false;
  const hintKeywords: Keyword[] = dynHint?.keywords ?? stage?.hint1 ?? [];
  const hintExample = dynHint?.example ?? stage?.hint2 ?? "";
  const storyDiscussedCount = STORIES.filter((st) => completedStories.includes(st.id) || storyHistory.some((r) => r.storyId === st.id && r.completed)).length;
  const presentDetail = careerMode === "present" && careerPresentOpen !== null ? presentHistory.find((r) => r.id === careerPresentOpen) : undefined;
  const storyDetail = careerMode === "story" && careerStoryOpen !== null ? storyHistory.find((r) => r.storyId === careerStoryOpen) : undefined;
  const chapterStages = STAGES.slice(currentChapter * CHAPTER_SIZE, (currentChapter + 1) * CHAPTER_SIZE);
  const vocabParts = quiz ? quiz.sentence_with_blank.split("______") : [];
  const vocabCorrect = !!quiz && !!picked && picked.trim().toLowerCase() === quiz.target_word.trim().toLowerCase();
  const pronTargetText = quiz ? (pronTarget === "sentence" ? quiz.full_sentence : quiz.target_word) : "";
  const modules: ModuleCard[] = [
    {
      key: "roleplay", Art: RoleplayArt, badge: `ROLEPLAY • ${STAGES.length} STAGES`,
      title: "Real-World Roleplay Stages",
      desc: `ฝึกพูดจำลองสถานการณ์ ${STAGES.length} ด่าน — talk with an AI partner and get instant feedback.`,
      stat: `${completedCount} / ${STAGES.length} Stages Cleared`, Icon: Trophy,
    },
    {
      key: "story", Art: StoryArt, badge: `STORY • ${STORIES.length} EPISODES`,
      title: "Story Mode",
      desc: "ฟังเรื่องเล่าสนุกๆ แล้วคุยกับเพื่อน AI — chat about wild true stories and movie what-ifs.",
      stat: `${completedStories.length} / ${STORIES.length} Stories Discussed`, Icon: Headphones,
    },
    {
      key: "freetalk", Art: FreeTalkArt, badge: "FREE TALK • AI BUDDY",
      title: "Free Talk",
      desc: "คุยเล่นกับเพื่อน AI เรื่องอะไรก็ได้ — casual, open-ended chat with no grading.",
      stat: ftMsgs.length > 0 ? `${ftMsgs.length} messages in this chat` : "Chat about anything, anytime", Icon: MessageCircle,
    },
    {
      key: "present", Art: PresentArt, badge: "PRESENT • EXEC STUDIO",
      title: "Presentation Studio",
      desc: "ซ้อมพรีเซนต์งานภาษาอังกฤษ — cue cards, countdown timer, Q&A pressure test and an executive polish.",
      stat: `${presentHistory.length} Presentations Saved`, Icon: Mic,
    },
    {
      key: "vocab", Art: VocabArt, badge: "VOCABULARY • AI QUIZ",
      title: "Smart Vocabulary & Pronunciation",
      desc: "ฝึกคำศัพท์ใช้บ่อยและการออกเสียง — AI quiz, synonyms and speaking practice.",
      stat: `High-Frequency Words · ${vocabMastered.length} mastered`, Icon: BookOpen,
    },
    {
      key: "career", Art: CareerArt, badge: "PROGRESS • HISTORY",
      title: "My Career & Chat History",
      desc: "ประวัติการฝึกฝนและบทสนทนาย้อนหลัง — review every cleared stage and saved phrase.",
      stat: `${career.length} Saved Chat Logs`, Icon: History,
    },
  ];
  /** Opens a module card (kept out of the `modules` data so render never touches handler functions). */
  const openModule = (key: string) => {
    switch (key) {
      case "roleplay": goStages(); break;
      case "story": goStory(); break;
      case "freetalk": goFreeTalk(); break;
      case "present": goPresent(); break;
      case "vocab": goVocab(); break;
      case "career": goCareer(); break;
    }
  };

  /* ---------- Ask AI Tutor: live screen context + question sending ---------- */
  /** Describes whatever the learner is looking at right now, so the tutor knows what "this word" or "this sentence" means. */
  const getCurrentScreenContext = (): { label: string; text: string } => {
    const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);
    const recentChat = (arr: { role: string; text: string }[], ai: string, you: string) =>
      arr.slice(-6).map((m) => `${m.role === "ai" ? ai : you}: ${clip(m.text, 300)}`).join("\n");
    let label = "Home";
    let text = "Screen: Home. The learner sees the Learning Modules (Roleplay Stages, Story Mode, Free Talk, Presentation Studio, Vocabulary, My Career).";

    switch (view) {
      case "arena":
        if (stage) {
          label = `Stage ${stage.id}`;
          text = [
            `Screen: Roleplay Stage ${stage.id} of ${STAGES.length}: "${stage.title}".`,
            `Mission: ${stage.mission}`,
            `The AI plays: ${stage.role}.`,
            `Current hint keywords: ${hintKeywords.map((k) => `${k.en} (${k.th})`).join(", ")}. Example answer: "${hintExample}"`,
            `Recent conversation:\n${recentChat(msgs, "AI character", "Learner") || "(not started)"}`,
          ].join("\n");
        }
        break;
      case "freetalk":
        label = "Free Talk";
        text = `Screen: Free Talk, a casual open chat with an AI buddy.\nRecent chat:\n${recentChat(ftMsgs, "AI buddy", "Learner") || "(not started)"}`;
        break;
      case "stages": {
        const sel = STAGES.find((st) => st.id === selected);
        const { a, b } = chapterRange(currentChapter);
        label = sel ? `Stage ${sel.id}` : "Stages";
        text = `Screen: Roleplay Stages roadmap, chapter ${currentChapter + 1} of ${CHAPTER_COUNT} (Stages ${a}-${b}).` +
          (sel ? `\nSelected stage ${sel.id}: "${sel.title}". Mission: ${sel.mission}. The AI plays: ${sel.role}. Key phrases: ${sel.hint1.map((k) => `${k.en} (${k.th})`).join(", ")}.` : "");
        break;
      }
      case "storyArena":
        if (story) {
          label = `Story ${story.id}`;
          text = [
            `Screen: Story Mode, episode ${story.id} of ${STORIES.length}: "${story.title}" (${story.category}).`,
            `Story script: ${story.storyText}`,
            `Opening question: ${story.openingQuestion}`,
            `Reaction ideas: ${story.reactionHints.map((h) => h.phrase).join(" | ")}`,
            `Recent discussion:\n${recentChat(storyMsgs, "AI friend", "Learner") || "(not started)"}`,
          ].join("\n");
        }
        break;
      case "story":
        label = "Story";
        text = `Screen: Story Mode episode selector. ${STORIES.length} episodes (${STORIES.map((st) => st.title).join("; ")}). The learner has discussed ${completedStories.length} of them.`;
        break;
      case "present": {
        label = "Present";
        const qa = pBlueprint?.qa_questions[Math.min(pQaIndex, (pBlueprint?.qa_questions.length ?? 1) - 1)];
        const stepName = pStep === "deliver" ? "delivering the presentation" : pStep === "qa" ? "answering Q&A questions" : "reading the executive feedback";
        text = [
          `Screen: Presentation Studio. The learner is ${pBlueprint ? stepName : "choosing a scenario or topic"}.`,
          pTopicUsed || pTopic ? `Topic: ${pTopicUsed || pTopic}` : "",
          pBlueprint ? `Presentation title: ${pBlueprint.title}. Audience: ${pBlueprint.audience_role}.` : "",
          pBlueprint ? `Cue cards:\n${pBlueprint.cue_cards.map((c) => `- ${c.section_name}: "${c.signpost_phrase}" | ${c.key_points.join("; ")}`).join("\n")}` : "",
          pBlueprint && pStep === "qa" && qa ? `Current Q&A question (${pQaIndex + 1} of ${pBlueprint.qa_questions.length}): ${qa.question}` : "",
          pTranscript ? `What the learner said so far: ${clip(pTranscript, 500)}` : "",
        ].filter(Boolean).join("\n");
        break;
      }
      case "vocab":
        label = "Vocab";
        text = quiz
          ? [
              `Screen: Vocabulary quiz (topic: ${VOCAB_TOPICS.find((t) => t.id === vocabTopic)?.label ?? "All Everyday Words"}).`,
              `Fill-in-the-blank sentence: ${picked ? quiz.full_sentence : quiz.sentence_with_blank}`,
              `Target word: ${quiz.target_word} ${quiz.phonetic} (${quiz.meaning_th}).`,
              `Choices: ${quiz.choices.join(", ")}.`,
              picked ? `The learner chose "${picked}" (${vocabCorrect ? "correct" : "wrong"}).` : "The learner has not answered yet.",
              `Synonyms: ${quiz.synonyms.map((sy) => sy.word).join(", ")}`,
            ].join("\n")
          : "Screen: Vocabulary mode. A question is loading.";
        break;
      case "career": {
        label = "Career";
        const mode = careerMode === "stages" ? "Roleplay Stages" : careerMode === "story" ? "Story Mode" : careerMode === "present" ? "Present" : "Vocabulary";
        const open = detail && detailStage
          ? ` Reading the transcript of Stage ${detailStage.id}: "${detailStage.title}".`
          : storyDetail ? ` Reading the saved chat of story "${storyDetail.title}".`
          : presentDetail ? ` Reading the saved presentation "${presentDetail.title}" and its executive script.` : "";
        text = `Screen: My Career, "${mode}" history tab.${open}`;
        break;
      }
      default:
        break;
    }
    return { label, text: clip(text, 2800) };
  };

  const askTutor = async (preset?: string) => {
    const question = (preset ?? tutorInput).trim();
    if (!question || tutorBusy) return;
    const ctx = getCurrentScreenContext();
    const chatHistory = tutorMsgs.slice(-8).map((m) => ({ role: m.role, text: m.text }));
    setTutorMsgs((ms) => [...ms, { role: "user", text: question }]);
    setTutorInput(""); setTutorBusy(true); setTutorError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "tutor_ask", question, chatHistory, screenContext: ctx.text }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<TutorAnswerResp> & { error?: string };
      if (!res.ok || !d.answer_th) throw new Error(d.error);
      setTutorMsgs((ms) => [...ms, { role: "tutor", text: d.answer_th ?? "", alternatives: Array.isArray(d.alternatives) ? d.alternatives : [] }]);
    } catch (e) {
      setTutorError(e instanceof Error && e.message ? e.message : "ถามไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally { setTutorBusy(false); }
  };

  /* keep the newest tutor message in view, and focus the input when the widget opens */
  useEffect(() => {
    const el = tutorFeedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tutorMsgs, tutorBusy, tutorOpen]);
  useEffect(() => { if (tutorOpen) tutorInputRef.current?.focus(); }, [tutorOpen]);

  /* While the session is being checked (or the redirect to /login is happening) show only a loader */
  if (!authChecked || (!user && !guestOk)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090C14]" role="status" aria-label="Loading">
        <Loader2 size={28} className="animate-spin text-blue-400" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0E14] text-gray-100">
      <style>{`@keyframes sp-pulse{0%{box-shadow:0 0 0 0 rgba(79,70,229,.6)}100%{box-shadow:0 0 0 22px rgba(79,70,229,0)}}
        @keyframes sp-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
        @media (prefers-reduced-motion:reduce){.sp-anim{animation:none!important}}`}</style>

      {/* Navbar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0E14]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5">
          <div className="flex items-center gap-4 sm:gap-8">
            <span className="hidden bg-gradient-to-r from-indigo-300 to-blue-400 bg-clip-text text-lg font-bold text-transparent sm:inline">SpeakPulse AI</span>
            <nav className="flex gap-4 overflow-x-auto whitespace-nowrap sm:gap-6">
              {nav("Home", view === "home", goHome)}
              {nav("Stages", view === "stages" || view === "arena", goStages)}
              {nav("Story", view === "story" || view === "storyArena", goStory)}
              {nav("Vocabulary", view === "vocab", goVocab)}
              {nav("Present", view === "present", goPresent)}
              {nav("Free Talk", view === "freetalk", goFreeTalk)}
              {nav("Shadowing", view === "shadowing", goShadowing)}
              {nav("My Career", view === "career", goCareer)}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <div ref={flameRef} className="relative">
              <button onClick={toggleFlame} aria-expanded={flameOpen} aria-label="Open streak, missions and history"
                className={`flex cursor-pointer items-center gap-1 rounded-full border bg-[#131722] px-3 py-1 text-sm text-slate-300 transition hover:border-white/25 hover:bg-white/5 ${
                  flameOpen ? "border-slate-300/50 ring-2 ring-slate-300/20" : "border-white/10"}`}>
                <BookOpen size={15} className="text-slate-300" />{streak}
              </button>

              {flameOpen && (
                <div role="dialog" aria-label="Streak, missions and history"
                  className="sp-anim absolute right-0 top-full z-50 mt-2 w-[min(360px,calc(100vw-2rem))] rounded-2xl border border-white/15 bg-[#0F131D]/95 shadow-2xl backdrop-blur-xl sm:w-[410px]"
                  style={{ animation: "sp-fade .2s ease-out" }}>
                  {/* streak summary */}
                  <div className="flex items-center gap-3 px-4 pt-4">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-500/15 text-orange-300"><Flame size={22} /></span>
                    <div className="min-w-0">
                      <p className="font-semibold text-white">{streak}-day streak</p>
                      <p className="text-xs text-gray-400">
                        Daily missions {QUEST_DEFS.filter((d) => d.kind === "daily" && (quests.progress[d.id] ?? 0) >= d.target).length}/{QUEST_DEFS.filter((d) => d.kind === "daily").length} done today
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-3" aria-label="Mission stars">
                      <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-white" title="Daily Stars">
                        <Star size={16} className="fill-amber-400 text-amber-400" />{stars.yellow}
                      </span>
                      <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-white" title="Weekly Stars">
                        <Star size={16} className="fill-purple-400 text-purple-400" />{stars.purple}
                      </span>
                    </div>
                  </div>

                  {/* segmented tabs */}
                  <div className="mx-4 mt-3 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-1" role="tablist">
                    {(["missions", "history"] as const).map((t) => (
                      <button key={t} role="tab" aria-selected={flameTab === t} onClick={() => setFlameTab(t)}
                        className={`rounded-lg py-1.5 text-sm font-medium transition ${
                          flameTab === t ? "bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/20" : "text-gray-400 hover:text-white"}`}>
                        {t === "missions" ? "Missions" : "History"}
                      </button>
                    ))}
                  </div>

                  {/* Missions tab */}
                  {flameTab === "missions" && (
                    <div className="max-h-[380px] space-y-2 overflow-y-auto px-4 pb-4 pt-3">
                      {QUEST_DEFS.map((d) => {
                        const cur = Math.min(d.target, quests.progress[d.id] ?? 0);
                        const done = cur >= d.target;
                        return (
                          <div key={d.id} className={`rounded-xl border p-3 ${done ? "border-emerald-400/30 bg-emerald-500/5" : "border-white/10 bg-[#131722]"}`}>
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-sm font-medium text-white">{d.title}</p>
                              {done ? (
                                <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                  <Check size={12} strokeWidth={3} /> Done
                                </span>
                              ) : (
                                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                                  d.kind === "daily" ? "border-amber-400/30 bg-amber-500/15 text-amber-200" : "border-purple-400/30 bg-purple-500/15 text-purple-200"}`}>
                                  {d.kind === "daily" ? "Daily" : "Weekly"}
                                </span>
                              )}
                            </div>
                            <div className="mt-2 flex items-center gap-3">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={d.target} aria-valuenow={cur}>
                                <div className={`h-full rounded-full transition-all ${done ? "bg-emerald-400" : d.kind === "daily" ? "bg-gradient-to-r from-amber-400 to-orange-400" : "bg-gradient-to-r from-purple-500 to-fuchsia-400"}`}
                                  style={{ width: `${(cur / d.target) * 100}%` }} />
                              </div>
                              <span className="shrink-0 text-xs tabular-nums text-gray-300">{cur} / {d.target}</span>
                            </div>
                            {done && (
                              <span className={`mt-2 inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                d.kind === "daily" ? "border-amber-400/30 text-amber-200" : "border-purple-400/30 text-purple-200"}`}>
                                {d.kind === "daily" ? "Daily" : "Weekly"}
                              </span>
                            )}
                          </div>
                        );
                      })}
                      <p className="pt-1 text-center text-[11px] text-gray-500">Daily missions reset every midnight · Weekly missions reset every Monday</p>
                    </div>
                  )}

                  {/* History tab */}
                  {flameTab === "history" && (
                    <div className="px-4 pb-4 pt-3">
                      {recent.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-gray-400">
                          No sessions yet. Finish a stage, story, presentation or vocabulary quiz and it will show up here.
                        </p>
                      ) : (
                        <ul className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
                          {recent.slice(0, 10).map((r) => (
                            <li key={r.id} className="rounded-xl border border-white/10 bg-[#131722] p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${MODE_PILL[r.mode]}`}>{r.mode}</span>
                                <span className="shrink-0 text-xs text-gray-500">{formatRecent(r.at, flameNow)}</span>
                              </div>
                              <p className="mt-1.5 text-sm font-medium text-white">{r.title}</p>
                              {r.detail && <p className="mt-0.5 text-xs text-gray-400">{r.detail}</p>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <button onClick={() => { setFlameOpen(false); goCareer(); }}
                        className="mt-3 w-full text-center text-sm text-blue-300 transition hover:text-blue-200">
                        Open Full History in My Career →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            {authChecked && !user && (
              <button onClick={() => router.push("/login")} title="Sign in to save your progress"
                className="inline-flex items-center rounded-full border border-white/10 bg-[#131722] px-2.5 py-1 text-[11px] text-gray-400 transition hover:border-indigo-400/40 hover:text-white">
                Guest · Not Saved
              </button>
            )}
            <div ref={accountRef} className="relative">
              <button onClick={openProfile} aria-expanded={user ? accountOpen : undefined}
                aria-label={user ? "Open account menu" : "Sign in or create an account"}
                className={`relative grid h-8 w-8 cursor-pointer place-items-center rounded-full border bg-[#131722] text-sm font-semibold text-white transition hover:bg-white/5 ${
                  user ? "border-emerald-400/40" : "border-white/10"} ${accountOpen ? "ring-2 ring-indigo-400/40" : ""}`}>
                {user ? (user.email ?? "?").charAt(0).toUpperCase() : <UserRound size={16} />}
                {user && <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B0E14]" aria-label="Online" />}
              </button>

              {user && accountOpen && (
                <div role="dialog" aria-label="Account"
                  className="sp-anim absolute right-0 top-full z-50 mt-2 w-[min(300px,calc(100vw-2rem))] rounded-2xl border border-white/15 bg-[#0F131D]/95 p-4 shadow-2xl backdrop-blur-xl"
                  style={{ animation: "sp-fade .2s ease-out" }}>
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] font-semibold text-white">
                      {(user.email ?? "?").charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-gray-400">Signed in as</p>
                      <p className="truncate text-sm font-medium text-white" title={user.email ?? ""}>{user.email}</p>
                    </div>
                  </div>
                  <div className="mt-3">
                    {syncStatus === "error" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/10 px-2.5 py-1 text-xs text-red-300">Sync problem</span>
                    ) : syncStatus === "synced" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">
                        <Check size={12} strokeWidth={3} /> Synced with Cloud
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-gray-300">
                        <Loader2 size={12} className="animate-spin" /> Syncing…
                      </span>
                    )}
                    {syncStatus === "error" && syncError && <p className="mt-2 text-xs text-red-300/90">{syncError}</p>}
                  </div>
                  {/* Mission Rewards: stars earned from completed missions */}
                  <div className="mt-3 rounded-xl border border-white/10 bg-[#131722] p-3">
                    <p className="text-[11px] font-semibold tracking-wider text-gray-400">MISSION REWARDS</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/5 px-2.5 py-2">
                        <Star size={22} className="shrink-0 fill-amber-400 text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.55)]" />
                        <div className="min-w-0">
                          <p className="text-lg font-bold leading-none tabular-nums text-white">{stars.yellow}</p>
                          <p className="mt-0.5 text-[11px] text-gray-400">Daily Stars</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 rounded-lg border border-purple-400/20 bg-purple-400/5 px-2.5 py-2">
                        <Star size={22} className="shrink-0 fill-purple-400 text-purple-400 drop-shadow-[0_0_6px_rgba(192,132,252,0.55)]" />
                        <div className="min-w-0">
                          <p className="text-lg font-bold leading-none tabular-nums text-white">{stars.purple}</p>
                          <p className="mt-0.5 text-[11px] text-gray-400">Weekly Stars</p>
                        </div>
                      </div>
                    </div>
                  </div>
                  <button onClick={signOut}
                    className="mt-4 w-full rounded-xl border border-white/10 py-2 text-sm font-medium text-gray-200 transition hover:bg-white/5">
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* HOME */}
      {view === "home" && (
        <main>
          <section className="mx-auto flex max-w-4xl flex-col items-center px-5 pb-16 pt-24 text-center">
            <span className="mb-8 inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#131722] px-3 py-1 text-[11px] font-medium tracking-wide text-gray-300">
              <Sparkles size={13} className="text-blue-400" /> ✨ AI-POWERED SPEECH COACH V2.0 NOW LIVE
            </span>
            <h1 className="text-5xl font-extrabold leading-tight tracking-tight text-white md:text-7xl">
              The Pulse of <span className="bg-gradient-to-r from-blue-400 to-indigo-500 bg-clip-text text-transparent">AI-Driven Speaking</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-[#9CA3AF]">
              Practice real-world English conversations with instant AI semantic feedback. Speak naturally—no rigid script memorization required.
            </p>
            <div className="mt-10 flex flex-wrap justify-center gap-4">
              <button onClick={goStages}
                className="rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-7 py-3 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                Start Roleplay Stages
              </button>
              <button onClick={goVocab}
                className="rounded-xl border border-white/10 bg-white/5 px-7 py-3 font-semibold text-gray-200 transition hover:bg-white/10">
                Practice Vocabulary
              </button>
            </div>
          </section>

          {/* Learning modules */}
          <section className="mx-auto max-w-6xl px-5 pb-28">
            <h2 className="text-2xl font-bold text-white">Learning Modules</h2>
            <p className="mt-1 mb-6 text-sm text-[#9CA3AF]">Pick a module to start practicing.</p>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {modules.map((m) => (
                <button key={m.key} onClick={() => openModule(m.key)}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#131722] text-left transition-all hover:-translate-y-0.5 hover:border-indigo-500/50">
                  <div className="relative">
                    <div className="relative h-40 overflow-hidden bg-gradient-to-br from-[#12151E] to-[#1B1F2E]">
                      <m.Art />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#131722] to-transparent" />
                    </div>
                    <span className="absolute -bottom-3 left-6 z-10 rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-[10px] font-semibold tracking-wider text-blue-200">
                      {m.badge}
                    </span>
                  </div>
                  <div className="flex-1 px-6 pb-5 pt-8">
                    <h3 className="text-lg font-bold leading-snug text-white">{m.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#9CA3AF]">{m.desc}</p>
                  </div>
                  <div className="flex items-center gap-2 border-t border-white/10 px-6 py-3.5 text-xs text-gray-400">
                    <m.Icon size={14} className="shrink-0 text-blue-300" />
                    <span className="min-w-0 leading-snug">{m.stat}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </main>
      )}

      {/* STAGES */}
      {view === "stages" && (
        <main>
          {/* Winding roadmap */}
          <section id="stages" className="mx-auto max-w-6xl px-5 pb-28 pt-12">
            <div className="mb-12 text-center">
              <h2 className="text-2xl font-bold text-white">Your {STAGES.length} stages</h2>
              <p className="mt-2 text-sm text-[#9CA3AF]">Clear each stage to unlock the next one. Tap a stage to see its mission.</p>
            </div>

            {/* Chapter quick-jump tabs */}
            <div className="mx-auto mb-10 flex max-w-3xl flex-wrap justify-center gap-2">
              {Array.from({ length: CHAPTER_COUNT }, (_, c) => {
                const { a, b } = chapterRange(c);
                const total = b - a + 1;
                const cleared = STAGES.slice(a - 1, b).filter((st) => status[st.id] === "completed").length;
                const active = c === currentChapter;
                return (
                  <button key={c} onClick={() => goChapter(c)} aria-pressed={active}
                    className={`rounded-xl border px-4 py-2 text-left backdrop-blur-md transition ${
                      active
                        ? "border-indigo-500/60 bg-indigo-500/10 shadow-lg shadow-indigo-500/10"
                        : "border-white/10 bg-[#131722]/80 hover:border-indigo-500/30"}`}>
                    <span className="block text-sm font-semibold text-white">Stages {a}–{b}</span>
                    <span className={`block text-xs ${cleared === total ? "text-emerald-300" : "text-gray-400"}`}>{cleared}/{total} cleared</span>
                  </button>
                );
              })}
            </div>

            {/* Back to the previous chapter */}
            {currentChapter > 0 && (
              <div className="mx-auto mb-6 flex w-full max-w-[360px] justify-center">
                <button onClick={() => goChapter(currentChapter - 1)}
                  className="rounded-full border border-amber-400/30 bg-[#131722] px-4 py-2 text-sm font-medium text-amber-200 transition hover:border-amber-400/60 hover:bg-amber-400/10">
                  ← Back to Stages {chapterRange(currentChapter - 1).a}–{chapterRange(currentChapter - 1).b}
                </button>
              </div>
            )}

            <div className="mx-auto w-full max-w-[360px]">
              {chapterStages.map((s, i) => {
                const st = status[s.id];
                const locked = st === "locked";
                const done = st === "completed";
                const isSel = selected === s.id && !locked;
                const x = i % 2 === 0 ? X_LEFT : X_RIGHT;
                const nx = i % 2 === 0 ? X_RIGHT : X_LEFT;
                const nextStage = STAGES[currentChapter * CHAPTER_SIZE + i + 1]; // may be the first stage of the next chapter
                const last = !nextStage; // only the very last stage has no path below it
                const nextStatus = nextStage ? status[nextStage.id] : "locked";
                const seg =
                  done && nextStatus === "completed" ? { stroke: "rgba(52,211,153,.95)", glow: "drop-shadow(0 0 5px rgba(52,211,153,.8))", dash: undefined }
                  : done && nextStatus === "unlocked" ? { stroke: "rgba(99,102,241,.95)", glow: "drop-shadow(0 0 6px rgba(99,102,241,.9))", dash: undefined }
                  : { stroke: "rgba(255,255,255,.14)", glow: "none", dash: "6 8" };
                const nodeStyle = done
                  ? "border-2 border-emerald-400 bg-emerald-500/20 text-emerald-200 shadow-lg shadow-emerald-500/30"
                  : locked
                  ? "border border-white/10 bg-[#131722] text-gray-400 opacity-50"
                  : "border-2 border-white/20 bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40";
                const labelSide = i % 2 === 0
                  ? "left-full ml-3 text-left lg:left-auto lg:right-full lg:ml-0 lg:mr-3 lg:text-right"
                  : "right-full mr-3 text-right lg:right-auto lg:left-full lg:mr-0 lg:ml-3 lg:text-left";
                const cardSide = i % 2 === 0 ? "right-full mr-5" : "left-full ml-5";

                return (
                  <div key={s.id} className="relative">
                    {/* node column */}
                    <div className={`absolute top-0 ${isSel ? "z-20" : "z-10"}`} style={{ left: `${x}%`, transform: "translateX(-50%)" }}>
                      <div className="relative h-20 w-20">
                        {st === "unlocked" && (
                          <span className="sp-anim pointer-events-none absolute inset-0 rounded-full" style={{ animation: "sp-pulse 1.8s infinite" }} />
                        )}
                        <button
                          disabled={locked}
                          onClick={() => setSelected(isSel ? 0 : s.id)}
                          aria-pressed={isSel}
                          aria-label={`Stage ${s.id}: ${s.title}${locked ? " (locked)" : done ? " (completed)" : ""}`}
                          className={`relative grid h-20 w-20 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 ${nodeStyle} ${
                            isSel ? "ring-2 ring-indigo-400/70 ring-offset-2 ring-offset-[#0B0E14]" : ""} ${locked ? "cursor-not-allowed" : "hover:brightness-110"}`}>
                          <span className="flex flex-col items-center gap-0.5">
                            {done ? (
                              <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500 text-white"><Check size={14} strokeWidth={3} /></span>
                            ) : locked ? (
                              <Lock size={20} />
                            ) : (
                              <Sparkles size={22} />
                            )}
                            <span className="text-[11px] font-medium">Stage {s.id}</span>
                          </span>
                        </button>

                        {/* title label beside the node */}
                        <span className={`pointer-events-none absolute top-1/2 w-32 -translate-y-1/2 text-xs leading-snug lg:w-48 lg:text-sm ${labelSide} ${
                          locked ? "text-gray-500" : "text-gray-300"} ${isSel ? "lg:invisible" : ""}`}>
                          {s.title}
                        </span>

                        {/* desktop summary card, beside the node */}
                        {isSel && (
                          <div className={`absolute top-1/2 hidden w-72 -translate-y-1/2 lg:block ${cardSide}`}>
                            {summaryCard(s, st)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* in-flow space for the node */}
                    <div className="h-20" />

                    {/* mobile summary card, directly below the node */}
                    {isSel && <div className="relative z-20 mt-4 lg:hidden">{summaryCard(s, st)}</div>}

                    {/* gap + connector to the next node */}
                    {!last && (
                      <>
                        <div className="h-[72px]" />
                        <svg className="pointer-events-none absolute left-0 top-20 h-[calc(100%-5rem)] w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                          <path d={`M ${x} 0 C ${x} 50, ${nx} 50, ${nx} 100`} fill="none" stroke={seg.stroke} strokeWidth={3} strokeLinecap="round"
                            strokeDasharray={seg.dash} vectorEffect="non-scaling-stroke" style={{ filter: seg.glow }} />
                        </svg>
                      </>
                    )}
                  </div>
                );
              })}

              {/* Milestone: jump to the next 10-stage chapter */}
              {currentChapter < CHAPTER_COUNT - 1 && (() => {
                const jumpIdx = chapterStages.length; // continues the left/right zig-zag
                const jx = jumpIdx % 2 === 0 ? X_LEFT : X_RIGHT;
                const { a, b } = chapterRange(currentChapter + 1);
                const jumpLabelSide = jumpIdx % 2 === 0
                  ? "left-full ml-3 text-left lg:left-auto lg:right-full lg:ml-0 lg:mr-3 lg:text-right"
                  : "right-full mr-3 text-right lg:right-auto lg:left-full lg:mr-0 lg:ml-3 lg:text-left";
                return (
                  <div className="relative">
                    <div className="absolute top-0 z-10" style={{ left: `${jx}%`, transform: "translateX(-50%)" }}>
                      <div className="relative h-16 w-16">
                        <button onClick={() => goChapter(currentChapter + 1)} aria-label={`Next: Stages ${a}–${b}`}
                          className="grid h-16 w-16 cursor-pointer place-items-center rounded-full bg-gradient-to-br from-amber-400 to-yellow-500 text-sm font-extrabold text-slate-950 shadow-lg shadow-amber-500/30 ring-4 ring-amber-400/20 transition-transform hover:scale-105">
                          {a}-{b}
                        </button>
                        <span className={`pointer-events-none absolute top-1/2 w-32 -translate-y-1/2 text-xs font-semibold leading-snug text-amber-300 lg:w-48 lg:text-sm ${jumpLabelSide}`}>
                          Next: Stages {a}–{b} →
                        </span>
                      </div>
                    </div>
                    <div className="h-16" />
                  </div>
                );
              })()}
            </div>
          </section>
        </main>
      )}

      {/* STORY LIST */}
      {view === "story" && (
        <main className="mx-auto max-w-6xl px-5 py-10">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold text-white">Story Mode</h2>
              <p className="mt-1 text-sm text-[#9CA3AF]">ฟังเรื่องเล่าสนุกๆ แล้วคุยกับเพื่อน AI ว่าคุณรู้สึกอย่างไร ไม่มีถูกไม่มีผิด</p>
            </div>
            <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-sm text-emerald-300">
              <Check size={14} strokeWidth={3} />{completedStories.length}/{STORIES.length} discussed
            </span>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {STORIES.map((st) => {
              const done = completedStories.includes(st.id);
              return (
                <button key={st.id} onClick={() => enterStory(st)}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#131722] text-left transition-all hover:-translate-y-0.5 hover:border-indigo-500/50">
                  <div className="relative">
                    <SceneBanner key={st.coverImage} src={st.coverImage} alt={st.title} className="h-36 w-full" />
                    <span className="absolute -bottom-3 left-4 z-10 rounded-md border border-white/10 bg-[#0B0E14] px-2.5 py-1 text-[10px] font-semibold tracking-wider text-blue-200">
                      {st.category}
                    </span>
                    {done && (
                      <span className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300 backdrop-blur">
                        <Check size={13} strokeWidth={3} /> Discussed
                      </span>
                    )}
                  </div>
                  <div className="flex-1 px-5 pb-5 pt-7">
                    <p className="text-xs text-gray-400">Episode {st.id}</p>
                    <h3 className="mt-0.5 font-bold text-white">{st.title}</h3>
                    <p className="mt-1.5 line-clamp-2 text-sm text-[#9CA3AF]">{st.storySummaryTh}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </main>
      )}

      {/* STORY ARENA */}
      {view === "storyArena" && story && (
        <main className="mx-auto max-w-3xl px-5 py-6">
          {/* Banner */}
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#131722]">
            <SceneBanner key={story.coverImage} src={story.coverImage} alt={story.title} className="h-36 sm:h-44">
              <button aria-label="Back to stories" onClick={leaveStory}
                className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-lg bg-black/40 text-gray-100 backdrop-blur hover:bg-black/60">
                <ArrowLeft size={18} />
              </button>
              <div className="absolute inset-x-0 bottom-0 p-4">
                <span className="rounded-md border border-white/10 bg-[#0B0E14]/80 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-blue-200">{story.category}</span>
                <p className="mt-1.5 text-xs text-gray-300">Episode {story.id}</p>
                <p className="text-lg font-bold leading-tight text-white">{story.title}</p>
              </div>
            </SceneBanner>

            {/* Audio player controls */}
            <div className="flex flex-wrap items-center gap-2 p-4">
              <button onClick={() => playStory(story)}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-3 text-sm font-medium text-white shadow-lg shadow-indigo-500/30 hover:brightness-110">
                <RotateCcw size={14} /> Replay Story
              </button>
              <button onClick={() => setShowScript((v) => !v)} aria-pressed={showScript}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-[#131722] px-3 text-sm text-gray-200 hover:bg-white/5">
                {showScript ? <EyeOff size={14} /> : <Eye size={14} />}{showScript ? "Hide Script" : "Show Script"}
              </button>
              <button onClick={() => setShowSummary((v) => !v)} aria-pressed={showSummary}
                className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm transition ${
                  showSummary ? "border-amber-300/40 bg-amber-300/10 text-amber-100" : "border-white/10 bg-[#131722] text-amber-200 hover:bg-white/5"}`}>
                <Languages size={14} />แปลไทย
              </button>
              {voiceControls}
            </div>

            {showScript && (
              <div className="mx-4 mb-4 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-4 text-sm leading-relaxed text-gray-200">
                <p className="mb-1.5 text-[11px] font-semibold tracking-wider text-gray-400">STORY SCRIPT</p>
                <p>{story.storyText}</p>
                <p className="mt-3 font-medium text-blue-200">{story.openingQuestion}</p>
              </div>
            )}
            {showSummary && (
              <div className="mx-4 mb-4 rounded-xl border border-amber-300/20 bg-amber-300/5 p-4 text-sm leading-relaxed text-amber-100">
                <p className="mb-1.5 text-[11px] font-semibold tracking-wider text-amber-200">สรุปเรื่อง</p>
                <p>{story.storySummaryTh}</p>
              </div>
            )}
          </div>

          {/* Friend chat */}
          <div className="mt-5 space-y-4">
            {storyMsgs.map((m, i) => (
              <div key={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                {m.role === "user" ? (
                  <>
                    <div className="max-w-[85%] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-2.5 text-white">{m.text}</div>
                    {(m.natural || m.tip) && (
                      <div className="mt-2 w-full max-w-[85%] rounded-xl border border-white/10 bg-[#131722] p-3 text-sm">
                        {m.natural && (
                          <p className="flex items-start justify-between gap-3 text-blue-300">
                            <span>💬 Friend-style: “{m.natural}”</span>
                            <button aria-label="Listen" onClick={() => speak(m.natural ?? "")} className="shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                          </p>
                        )}
                        {m.tip && <p className={`text-gray-300 ${m.natural ? "mt-1.5 border-t border-white/10 pt-1.5" : ""}`}>{m.tip}</p>}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex max-w-[85%] items-end gap-2">
                      <div className="flex items-start gap-2 rounded-2xl border border-white/10 bg-[#131722] px-4 py-2.5">
                        <span>{m.text}</span>
                        <button aria-label="Replay" onClick={() => speak(m.text)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={16} /></button>
                      </div>
                      {m.th ? (
                        <button onClick={() => setThOpen((o) => ({ ...o, [i]: !o[i] }))}
                          className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-amber-200 hover:bg-white/5">
                          <Languages size={12} />{thOpen[i] ? "ซ่อนคำแปล" : "แปลไทย"}
                        </button>
                      ) : (
                        translateBtn(m.text)
                      )}
                    </div>
                    {m.th
                      ? thOpen[i] && <p className="mt-1.5 max-w-[85%] rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-sm text-amber-100">{m.th}</p>
                      : translationBox(m.text, "mt-1.5 max-w-[85%]")}
                  </>
                )}
              </div>
            ))}
            {storyBusy && <p className="text-sm text-gray-500">Your friend is typing…</p>}
            <div ref={storyEndRef} />
          </div>

          {/* Completion banner */}
          {storyDone && (
            <div className="mt-6 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-5 text-center">
              <p className="flex items-center justify-center gap-2 text-lg font-bold text-emerald-300"><Trophy size={20} /> Episode complete!</p>
              <p className="mt-1 text-sm text-emerald-100/80">คุยกันสนุกมาก ขอบคุณที่แชร์ความรู้สึกนะ</p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <button onClick={() => enterStory(story)}
                  className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm font-medium text-white hover:bg-black/50">
                  <RotateCcw size={14} /> Replay Episode
                </button>
                <button onClick={() => { const nxt = STORIES.find((st) => st.id === story.id + 1); if (nxt) enterStory(nxt); else leaveStory(); }}
                  className="rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/40 hover:brightness-110">
                  {story.id >= STORIES.length ? "Back to Stories" : "Next Story →"}
                </button>
              </div>
            </div>
          )}

          {/* Reaction ideas */}
          {!storyDone && (
            <div className="mt-5">
              <button onClick={() => setShowReactions((v) => !v)} className="flex items-center gap-1.5 text-sm text-amber-300 hover:text-amber-200">
                <Lightbulb size={15} /> Reaction ideas
              </button>
              {showReactions && (
                <div className="mt-2 rounded-xl border border-white/10 bg-[#131722] p-3 text-sm">
                  <p className="mb-2 text-xs text-gray-400">แตะวลีเพื่อดูคำแปลภาษาไทย หรือกดลำโพงเพื่อฟังเสียง</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-3">
                    {story.reactionHints.map((h, hi) => (
                      <div key={h.phrase} className="flex flex-col items-start gap-1">
                        <div className="flex items-center gap-1">
                          <button onClick={() => setRevealedReactionHints((r) => ({ ...r, [hi]: !r[hi] }))} aria-expanded={!!revealedReactionHints[hi]}
                            className={`rounded-md border px-2 py-0.5 transition ${
                              revealedReactionHints[hi] ? "border-amber-300/40 bg-amber-300/10 text-amber-100" : "border-transparent bg-white/5 text-blue-200 hover:bg-white/10"}`}>
                            {h.phrase}
                          </button>
                          <button aria-label={`Listen to ${h.phrase}`} onClick={() => speak(h.phrase)} className="text-gray-400 hover:text-white"><Volume2 size={13} /></button>
                        </div>
                        {revealedReactionHints[hi] && <span className="px-1 text-xs text-amber-200">{h.meaning_th}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {storyError && <p role="alert" className="mt-3 text-sm text-red-400">{storyError}</p>}

          {micStatus(storyMic, "Listening… stops after 3 s of silence, or tap the mic")}

          {/* Input: mic + text */}
          {!storyDone && (
            <div className="sticky bottom-0 mt-4 flex items-center gap-3 border-t border-white/10 bg-[#0B0E14]/95 py-3 backdrop-blur">
              <button onClick={toggleStoryMic} disabled={storyMic.isTranscribing}
                aria-label={storyMic.isTranscribing ? "Transcribing" : storyMic.isRecording ? "Stop listening" : "Tap to Speak"}
                className="sp-anim grid h-14 w-14 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
                style={storyMic.isRecording ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
                {storyMic.isTranscribing ? <Loader2 size={22} className="animate-spin" /> : <Mic size={22} />}
              </button>
              <input value={storyInput} onChange={(e) => setStoryInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendStory()}
                placeholder={storyMic.isRecording ? "Listening…" : storyMic.isTranscribing ? "Transcribing…" : "Tell your friend what you think…"}
                className="h-12 flex-1 rounded-xl border border-white/10 bg-[#131722] px-4 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
              <button onClick={sendStory} disabled={storyBusy || micBusy(storyMic) || !storyInput.trim()} aria-label="Send"
                className="grid h-12 w-12 place-items-center rounded-xl border border-white/10 bg-[#131722] text-blue-300 hover:bg-white/5 disabled:opacity-40"><Send size={18} /></button>
            </div>
          )}
        </main>
      )}

      {/* PRESENT: Presentation Studio */}
      {view === "present" && (
        <main className="mx-auto max-w-6xl px-5 py-8">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold text-white">Presentation Studio</h2>
              <p className="mt-1 text-sm text-[#9CA3AF]">วางโครงสร้าง จับเวลา พูดจริง ตอบคำถามกดดัน แล้วรับสคริปต์ระดับผู้บริหาร ทั้งหมดในหน้าเดียว</p>
            </div>
            {pBlueprint && (
              <button onClick={resetPresentationStudio} disabled={pUploading !== null || pLoading || pEvalLoading}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-500/10 px-3 text-sm font-medium text-red-200 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50">
                <RotateCcw size={14} /> Reset Studio
              </button>
            )}
          </div>

          {/* Setup + custom topic */}
          <div className="rounded-2xl border border-white/10 bg-[#131722]/80 p-4 backdrop-blur-md sm:p-5">
            <p className="text-[11px] font-semibold tracking-wider text-gray-400">PRESET SCENARIOS</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {PRESENT_PRESETS.map((pr) => (
                <button key={pr.id} onClick={() => loadPreset(pr)} aria-pressed={pPreset === pr.id}
                  className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
                    pPreset === pr.id
                      ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                      : "border-white/10 bg-[#0B0E14]/60 text-gray-300 hover:border-indigo-500/40 hover:text-white"}`}>
                  {pr.label}
                </button>
              ))}
            </div>

            <p className="mt-4 text-[11px] font-semibold tracking-wider text-gray-400">PRACTICE MY OWN TOPIC</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input value={pTopic} onChange={(e) => setPTopic(e.target.value)} onKeyDown={(e) => e.key === "Enter" && generateCueCards()}
                placeholder="Enter your presentation topic or project idea in English..."
                className="h-11 flex-1 rounded-xl border border-white/10 bg-[#0B0E14]/60 px-4 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
              <button onClick={generateCueCards} disabled={pLoading}
                className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110 disabled:opacity-60">
                {pLoading ? <><Loader2 size={16} className="animate-spin" /> Generating…</> : <><Sparkles size={16} /> Generate Cue Cards</>}
              </button>
            </div>
            {/* Upload a document or an existing slide deck */}
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {/* Feature A: document -> slides + pitch */}
              <div className="rounded-xl border border-white/10 bg-[#0B0E14]/40 p-3">
                <p className="text-[11px] font-semibold tracking-wider text-gray-400">DOCUMENT → SLIDES + PITCH</p>
                <input ref={docInputRef} type="file" className="hidden"
                  accept=".pdf,.docx,.txt,.md,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => { pickDocFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                {!pDocFile ? (
                  <button onClick={() => docInputRef.current?.click()} disabled={!!pUploading}
                    onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickDocFile(e.dataTransfer.files?.[0] ?? null); }}
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 px-3 py-4 text-sm text-gray-300 transition hover:border-indigo-400/60 hover:bg-indigo-500/5 hover:text-white disabled:opacity-60">
                    <Upload size={16} /> Upload Document (PDF, DOCX, TXT, MD)
                  </button>
                ) : (
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-indigo-400/30 bg-indigo-500/10 px-3 py-2.5">
                    <FileText size={16} className="shrink-0 text-blue-300" />
                    <span className="min-w-0 flex-1 truncate text-sm text-white" title={pDocFile.name}>{pDocFile.name}</span>
                    <span className="shrink-0 text-xs text-gray-400">{formatBytes(pDocFile.size)}</span>
                    <button aria-label="Remove the document" onClick={resetPresentationStudio} disabled={!!pUploading}
                      className="shrink-0 text-gray-400 hover:text-white disabled:opacity-50"><X size={15} /></button>
                  </div>
                )}
                <p className="mt-2 text-[11px] text-gray-500">Max 25.0 MB · for PDFs, the first 25 pages (about 18,000 characters) are read in your browser</p>
                <input value={pFocus} onChange={(e) => setPFocus(e.target.value)} placeholder="Optional focus, e.g. emphasize cost savings"
                  className="mt-2 h-10 w-full rounded-xl border border-white/10 bg-[#0B0E14]/60 px-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
                <button onClick={() => uploadPresentFile("document")} disabled={!pDocFile || !!pUploading || pLoading}
                  className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110 disabled:opacity-50">
                  {pUploading === "document" ? <><Loader2 size={16} className="animate-spin" /> {pUploadNote || "Analyzing document & building slides..."}</> : <><Sparkles size={16} /> Build Slides + Pitch</>}
                </button>
              </div>

              {/* Feature B: slide deck -> speaking guide */}
              <div className="rounded-xl border border-white/10 bg-[#0B0E14]/40 p-3">
                <p className="text-[11px] font-semibold tracking-wider text-gray-400">SLIDES → SPEAKING GUIDE</p>
                <input ref={deckInputRef} type="file" multiple className="hidden"
                  accept=".pdf,.pptx,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  onChange={(e) => { pickDeckFiles(e.target.files); e.target.value = ""; }} />
                {pDeckFiles.length === 0 ? (
                  <button onClick={() => deckInputRef.current?.click()} disabled={!!pUploading}
                    onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pickDeckFiles(e.dataTransfer.files); }}
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 px-3 py-4 text-sm text-gray-300 transition hover:border-indigo-400/60 hover:bg-indigo-500/5 hover:text-white disabled:opacity-60">
                    <Upload size={16} /> Upload Slides (PDF, PPTX, or Slide Images)
                  </button>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    {pDeckFiles.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-xl border border-indigo-400/30 bg-indigo-500/10 px-3 py-2">
                        <FileText size={15} className="shrink-0 text-blue-300" />
                        <span className="min-w-0 flex-1 truncate text-sm text-white" title={f.name}>{f.name}</span>
                        <span className="shrink-0 text-xs text-gray-400">{formatBytes(f.size)}</span>
                      </div>
                    ))}
                    <button onClick={resetPresentationStudio} disabled={!!pUploading}
                      className="text-xs text-gray-400 hover:text-white disabled:opacity-50">Remove {pDeckFiles.length > 1 ? "files" : "file"}</button>
                  </div>
                )}
                <p className="mt-2 text-[11px] text-gray-500">Max 25.0 MB for PDF / PPTX · up to 10 slide images</p>
                <button onClick={() => uploadPresentFile("slides")} disabled={pDeckFiles.length === 0 || !!pUploading || pLoading}
                  className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110 disabled:opacity-50">
                  {pUploading === "slides" ? <><Loader2 size={16} className="animate-spin" /> {pUploadNote || "Reading your slides & writing speaking guidelines..."}</> : <><Sparkles size={16} /> Build Speaking Guide</>}
                </button>
              </div>
            </div>

            {pError && <p role="alert" className="mt-3 text-sm text-red-400">{pError}</p>}
          </div>

          {/* Countdown timer bar */}
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#131722]/80 p-4 backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5">
                {PRESENT_DURATIONS.map((d) => (
                  <button key={d.s} onClick={() => changePresentDuration(d.s)} disabled={pRunning} aria-pressed={pDuration === d.s}
                    className={`rounded-full border px-3 py-1 text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      pDuration === d.s ? "border-indigo-400/60 bg-indigo-500/20 text-white" : "border-white/10 text-gray-300 hover:border-indigo-500/40"}`}>
                    {d.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button onClick={togglePresentTimer} disabled={pTimeLeft === 0} aria-label={pRunning ? "Pause timer" : "Start timer"}
                  className="flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-3 text-sm font-medium text-white shadow-lg shadow-indigo-500/30 hover:brightness-110 disabled:opacity-50">
                  {pRunning ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Play</>}
                </button>
                <button onClick={resetPresentTimer} aria-label="Reset timer"
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-sm text-gray-200 hover:bg-white/5">
                  <RotateCcw size={14} /> Reset
                </button>
              </div>
              <span className={`ml-auto font-mono text-3xl font-bold tabular-nums ${
                pTimeLeft <= 10 ? "text-red-400" : pTimeLeft <= 20 ? "text-amber-300" : "text-white"} ${pTimeLeft <= 10 && pRunning ? "animate-pulse" : ""}`}
                aria-live="off">
                {formatClock(pTimeLeft)}
              </span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={pDuration} aria-valuenow={pTimeLeft}>
              <div className={`h-full rounded-full transition-all duration-1000 ease-linear ${
                pTimeLeft <= 10 ? "animate-pulse bg-red-500" : pTimeLeft <= 20 ? "bg-amber-400" : "bg-gradient-to-r from-[#4F46E5] to-[#3B82F6]"}`}
                style={{ width: `${pDuration > 0 ? (pTimeLeft / pDuration) * 100 : 0}%` }} />
            </div>
          </div>

          {!pBlueprint ? (
            <div className="mt-6 rounded-2xl border border-dashed border-white/15 bg-[#131722]/60 p-10 text-center text-[#9CA3AF]">
              <Mic className="mx-auto mb-3 text-gray-500" size={32} />
              <p>เลือกสถานการณ์ด้านบน พิมพ์หัวข้อของคุณเอง หรืออัปโหลดเอกสาร/สไลด์ เพื่อสร้างสไลด์และ Cue Cards แล้วเริ่มซ้อมได้เลย</p>
            </div>
          ) : (
          <>
          {/* Active slide stage: always shown, synced 1-to-1 with the cue cards */}
          {(() => {
            const slides = deriveSlides(pBlueprint);
            const idx = Math.min(pActiveCard, slides.length - 1);
            const sl = slides[idx];
            const card = pBlueprint.cue_cards[idx];
            const go = (delta: number) => setPActiveCard(Math.max(0, Math.min(slides.length - 1, idx + delta)));
            const hasSide = sl.points.length > 0 && !!sl.callout;
            return (
              <section aria-label="Slide viewer" className="mt-6">
                <div tabIndex={0} aria-roledescription="slide viewer"
                  onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); go(1); } else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); } }}
                  className="mx-auto w-full max-w-4xl rounded-2xl border border-white/15 bg-[#0F131D]/80 p-2 shadow-2xl backdrop-blur-xl outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 sm:p-3">
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-gradient-to-br from-[#12151E] via-[#161A2B] to-[#1B1F3A]" style={{ containerType: "inline-size" }}>
                    {sl.image ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={sl.image} alt={`Slide ${idx + 1}: ${sl.headline}`} className="absolute inset-0 h-full w-full bg-black object-contain" />
                        <span className="absolute left-[2.5%] top-[4%] rounded-full bg-black/60 px-[1.6%] py-[0.5%] font-semibold text-white backdrop-blur" style={{ fontSize: "clamp(9px, 1.6cqw, 15px)" }}>
                          Slide {idx + 1}
                        </span>
                      </>
                    ) : (
                      <>
                        <div className="pointer-events-none absolute -right-[8%] -top-[35%] h-[85%] w-[55%] rounded-full bg-[#3B5BFF]/25 blur-3xl" />
                        <div className="pointer-events-none absolute -bottom-[40%] -left-[10%] h-[80%] w-[45%] rounded-full bg-[#7C3AED]/15 blur-3xl" />
                        <span className="absolute left-[3.5%] top-[6%] rounded-full bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-[1.8%] py-[0.6%] font-semibold text-white shadow-lg shadow-indigo-500/30"
                          style={{ fontSize: "clamp(9px, 1.7cqw, 16px)" }}>
                          Slide {idx + 1}
                        </span>
                        <span className="absolute right-[3.5%] top-[6.5%] max-w-[55%] truncate text-right uppercase tracking-wider text-gray-400" style={{ fontSize: "clamp(8px, 1.4cqw, 13px)" }}>
                          {card?.section_name}
                        </span>
                        <div className="absolute inset-x-[5%] bottom-[7%] top-[17%] flex flex-col justify-center gap-[3.5%]">
                          <h3 className="font-extrabold leading-tight text-white" style={{ fontSize: "clamp(16px, 5.4cqw, 58px)" }}>{sl.headline}</h3>
                          <div className={`flex gap-[3%] ${hasSide ? "items-stretch" : ""}`}>
                            {sl.points.length > 0 && (
                              <ul className="flex flex-1 flex-col gap-[3%]">
                                {sl.points.slice(0, 3).map((pt, k) => (
                                  <li key={k} className="flex items-center gap-[2%] rounded-xl border border-white/10 bg-white/5 px-[2.2%] py-[1.3%] text-gray-100" style={{ fontSize: "clamp(11px, 2.7cqw, 30px)" }}>
                                    <span className="h-[0.7em] w-[0.7em] shrink-0 rounded-full bg-gradient-to-br from-[#4F46E5] to-[#60A5FA]" />
                                    <span className="min-w-0">{pt}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {sl.callout && (
                              <div className={`flex flex-col justify-center rounded-xl border border-indigo-400/30 bg-indigo-500/10 px-[3%] py-[2%] ${sl.points.length > 0 ? "w-[34%] shrink-0" : "w-[60%]"}`}>
                                <span className="font-extrabold leading-none text-blue-300" style={{ fontSize: "clamp(20px, 7.2cqw, 76px)" }}>{sl.callout.value}</span>
                                <span className="mt-[4%] text-gray-300" style={{ fontSize: "clamp(10px, 2cqw, 22px)" }}>{sl.callout.label}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {/* controls */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 pb-1 sm:mt-3">
                    <button onClick={() => go(-1)} disabled={idx === 0} aria-label="Previous slide"
                      className="flex h-9 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-gray-200 transition hover:bg-white/5 disabled:opacity-40">
                      <ChevronLeft size={16} /> Prev
                    </button>
                    <div className="flex flex-col items-center gap-1.5">
                      <span className="text-xs font-medium tabular-nums text-gray-300">Slide {idx + 1} / {slides.length}</span>
                      <div className="flex flex-wrap justify-center gap-1.5" role="tablist" aria-label="Slides">
                        {slides.map((_, k) => (
                          <button key={k} role="tab" aria-selected={k === idx} aria-label={`Go to slide ${k + 1}`} onClick={() => setPActiveCard(k)}
                            className={`h-2.5 rounded-full transition-all ${k === idx ? "w-6 bg-gradient-to-r from-[#4F46E5] to-[#3B82F6]" : "w-2.5 bg-white/20 hover:bg-white/40"}`} />
                        ))}
                      </div>
                    </div>
                    <button onClick={() => go(1)} disabled={idx >= slides.length - 1} aria-label="Next slide"
                      className="flex h-9 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-gray-200 transition hover:bg-white/5 disabled:opacity-40">
                      Next <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </section>
            );
          })()}

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              {/* LEFT: smart cue cards */}
              <section aria-label="Cue cards">
                <div className="mb-3">
                  <h3 className="text-lg font-bold text-white">{pBlueprint.title}</h3>
                  {pBlueprint.audience_role && <p className="text-sm text-[#9CA3AF]">Audience: {pBlueprint.audience_role}</p>}
                </div>
                <div className="space-y-3">
                  {pBlueprint.cue_cards.map((c, i) => {
                    const active = pActiveCard === i;
                    return (
                      <div key={i} onClick={() => setPActiveCard(i)}
                        className={`cursor-pointer rounded-2xl border p-4 transition ${
                          active ? "border-indigo-500/60 bg-indigo-500/10 shadow-lg shadow-indigo-500/10" : "border-white/10 bg-[#131722] hover:border-indigo-500/30"}`}>
                        <p className={`text-sm font-semibold ${active ? "text-white" : "text-gray-200"}`}>{c.section_name}</p>
                        <p className="mt-2 flex items-start gap-2 text-sm italic text-blue-200">
                          <span className="flex-1">“{c.signpost_phrase}”</span>
                          <button aria-label="Listen to the signpost phrase" onClick={(e) => { e.stopPropagation(); speak(c.signpost_phrase); }}
                            className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={15} /></button>
                        </p>
                        <ul className="mt-2 space-y-1 text-sm text-gray-200">
                          {c.key_points.map((k) => (
                            <li key={k} className="flex items-start gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" />{k}</li>
                          ))}
                        </ul>
                        {c.transition_phrase && (
                          <p className="mt-2 flex items-start gap-2 text-xs text-gray-400">
                            <span className="flex-1"><span className="font-semibold text-gray-300">Transition: </span>“{c.transition_phrase}”</span>
                            <button aria-label="Listen to the transition line" onClick={(e) => { e.stopPropagation(); speak(c.transition_phrase ?? ""); }}
                              className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={13} /></button>
                          </p>
                        )}
                        {c.stuck_starter && (
                          <div className="mt-3">
                            <button onClick={(e) => { e.stopPropagation(); setPStuckOpen((o) => ({ ...o, [i]: !o[i] })); }} aria-expanded={!!pStuckOpen[i]}
                              className="flex items-center gap-1.5 rounded-lg border border-amber-300/30 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-300/10">
                              <Lightbulb size={13} /> I&apos;m Stuck
                            </button>
                            {pStuckOpen[i] && (
                              <div className="mt-2 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm">
                                <p className="flex items-start gap-2 text-amber-100">
                                  <span className="flex-1">{c.stuck_starter}</span>
                                  <button aria-label="Listen to the starter sentence" onClick={(e) => { e.stopPropagation(); speak(c.stuck_starter); }}
                                    className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                                </p>
                                {c.stuck_starter_th && (
                                  <div className="mt-2">
                                    <button onClick={(e) => { e.stopPropagation(); setPStuckThOpen((o) => ({ ...o, [i]: !o[i] })); }}
                                      className="flex items-center gap-1 text-xs text-amber-200 hover:text-amber-100">
                                      <Languages size={12} />{pStuckThOpen[i] ? "ซ่อนคำแปล" : "แปลไทย"}
                                    </button>
                                    {pStuckThOpen[i] && <p className="mt-1.5 text-sm text-amber-100">{c.stuck_starter_th}</p>}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* RIGHT: live stage, Q&A, executive polish */}
              <section aria-label="Live stage" className="space-y-5">
                {/* Step A */}
                <div className="rounded-2xl border border-white/10 bg-[#131722] p-5">
                  <p className="text-[11px] font-semibold tracking-wider text-blue-300">STEP A · DELIVER YOUR PRESENTATION</p>
                  <p className="mt-1 text-sm text-[#9CA3AF]">
                    {pBlueprint.cue_cards[pActiveCard] ? `ตอนนี้: ${pBlueprint.cue_cards[pActiveCard].section_name}` : ""} · กดไมค์แล้วพูดได้เลย ตัวจับเวลาจะเริ่มเอง
                  </p>
                  <div className="mt-4 flex items-center gap-4">
                    <button onClick={togglePresentMic} disabled={pStep !== "deliver" || presentMic.isTranscribing}
                      aria-label={presentMic.isTranscribing ? "Transcribing" : presentMic.isRecording ? "Stop recording" : "Start speaking"}
                      className="sp-anim grid h-16 w-16 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 hover:brightness-110 disabled:opacity-40"
                      style={presentMic.isRecording ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
                      {presentMic.isTranscribing ? <Loader2 size={26} className="animate-spin" /> : <Mic size={26} />}
                    </button>
                    <p role="status" className="text-sm text-gray-300">
                      {presentMic.isRecording ? "Recording… พูดต่อได้เลย กดไมค์อีกครั้งเมื่อพูดจบ"
                        : presentMic.isTranscribing ? "Transcribing your speech… กำลังถอดเสียง"
                        : "Tap the mic to start speaking"}
                    </p>
                  </div>
                  <textarea value={pTranscript} onChange={(e) => setPTranscript(e.target.value)} disabled={pStep !== "deliver"} rows={6}
                    placeholder="Your transcript appears here after you stop the mic. You can also type or edit it."
                    className="mt-4 w-full resize-y rounded-xl border border-white/10 bg-[#0B0E14]/60 p-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500 disabled:opacity-70" />
                  {pStep === "deliver" && presentMic.canRetry && (
                    <button onClick={() => { setPError(""); void presentMic.retryTranscription(); }}
                      className="mt-3 flex items-center gap-1.5 rounded-lg border border-amber-300/30 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-300/10">
                      <RotateCcw size={12} /> Retry transcription (your recording is still here)
                    </button>
                  )}
                  {pStep === "deliver" && (
                    <button onClick={finishPresentation} disabled={micBusy(presentMic)}
                      className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110 disabled:opacity-60">
                      {presentMic.isRecording ? "Stop the mic to finish"
                        : presentMic.isTranscribing ? <><Loader2 size={18} className="animate-spin" /> Transcribing…</>
                        : "Finish Presentation →"}
                    </button>
                  )}
                </div>

                {/* Step B: sequential Q&A pressure test */}
                {pStep !== "deliver" && (() => {
                  const qs = pBlueprint.qa_questions;
                  const cur = qs[Math.min(pQaIndex, qs.length - 1)];
                  const isLast = pQaIndex >= qs.length - 1;
                  const answered = pStep === "done" ? qs.length : pQaIndex;
                  return (
                    <div id="present-step-b" className="scroll-mt-24 rounded-2xl border border-indigo-500/30 bg-[#131722] p-5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold tracking-wider text-blue-300">STEP B · Q&amp;A PRESSURE TEST</p>
                        <span className="text-xs text-gray-400">{pStep === "done" ? `${qs.length} questions answered` : `Question ${pQaIndex + 1} of ${qs.length}`}</span>
                      </div>
                      <div className="mt-2 flex gap-1.5" aria-hidden="true">
                        {qs.map((_, i) => (
                          <span key={i} className={`h-1.5 flex-1 rounded-full ${i < answered ? "bg-emerald-400" : i === pQaIndex ? "bg-indigo-400" : "bg-white/10"}`} />
                        ))}
                      </div>

                      {/* questions already answered */}
                      {qs.slice(0, answered).map((q, i) => (
                        <div key={i} className="mt-3 rounded-xl border border-white/10 bg-[#0B0E14]/40 p-3 text-sm">
                          <p className="text-gray-400">Q{i + 1}. {q.question}</p>
                          <p className="mt-1 text-gray-100">{pQaAnswers[i]}</p>
                        </div>
                      ))}

                      {/* current question */}
                      {pStep === "qa" && cur && (
                        <>
                          <div className="mt-3 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-4">
                            <p className="flex items-start gap-2 text-white">
                              <MessageSquare size={16} className="mt-1 shrink-0 text-blue-300" />
                              <span className="flex-1 font-medium">{cur.question}</span>
                              <button aria-label="Replay the question" onClick={() => speak(cur.question)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={16} /></button>
                            </p>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              {cur.question_th && (
                                <button onClick={() => setPQaThOpen((v) => !v)}
                                  className="flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-xs text-amber-200 hover:bg-white/5">
                                  <Languages size={12} />{pQaThOpen ? "ซ่อนคำแปล" : "แปลไทย"}
                                </button>
                              )}
                              {cur.framework_th && (
                                <button onClick={() => setPHintOpen((v) => !v)} aria-expanded={pHintOpen}
                                  className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition ${
                                    pHintOpen ? "border-amber-300/50 bg-amber-300/10 text-amber-100" : "border-amber-300/30 text-amber-200 hover:bg-amber-300/10"}`}>
                                  <Lightbulb size={12} /> Hint
                                </button>
                              )}
                            </div>
                            {pQaThOpen && cur.question_th && <p className="mt-2 text-sm text-amber-100">{cur.question_th}</p>}
                            {pHintOpen && cur.framework_th && (
                              <p className="mt-2 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-sm text-amber-100">
                                <span className="font-semibold">สูตรตอบ: </span>{cur.framework_th}
                              </p>
                            )}
                          </div>
                          <div className="mt-4 flex items-start gap-3">
                            <button onClick={togglePresentQaMic} disabled={presentQaMic.isTranscribing}
                              aria-label={presentQaMic.isTranscribing ? "Transcribing" : presentQaMic.isRecording ? "Stop listening" : "Speak your answer"}
                              className="sp-anim grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
                              style={presentQaMic.isRecording ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
                              {presentQaMic.isTranscribing ? <Loader2 size={20} className="animate-spin" /> : <Mic size={20} />}
                            </button>
                            <textarea value={pQaAnswer} onChange={(e) => setPQaAnswer(e.target.value)} rows={3}
                              placeholder={presentQaMic.isRecording ? "Listening…" : presentQaMic.isTranscribing ? "Transcribing…" : "Speak or type your answer in English"}
                              className="flex-1 resize-y rounded-xl border border-white/10 bg-[#0B0E14]/60 p-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
                          </div>
                          {micStatus(presentQaMic, "Listening… stops after 3 s of silence, or tap the mic")}
                          {presentQaMic.canRetry && (
                            <button onClick={() => { setPError(""); void presentQaMic.retryTranscription(); }}
                              className="mt-3 flex items-center gap-1.5 rounded-lg border border-amber-300/30 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-300/10">
                              <RotateCcw size={12} /> Retry transcription
                            </button>
                          )}
                          {isLast ? (
                            <button onClick={getExecutiveFeedback} disabled={pEvalLoading || micBusy(presentQaMic)}
                              className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110 disabled:opacity-60">
                              {pEvalLoading ? <><Loader2 size={18} className="animate-spin" /> AI กำลังวิเคราะห์…</> : "Get Executive Feedback"}
                            </button>
                          ) : (
                            <button onClick={nextQaQuestion} disabled={micBusy(presentQaMic)}
                              className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110 disabled:opacity-60">
                              Next Question →
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })()}

                {/* Step C */}
                {pStep === "done" && pEval && (
                  <div id="present-step-c" className="scroll-mt-24 rounded-2xl border border-emerald-400/30 bg-[#131722] p-5">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-emerald-300"><Trophy size={13} /> STEP C · EXECUTIVE POLISH (saved to My Career)</p>

                    <div className="mt-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-white">Executive Rewrite</p>
                        <div className="flex items-center gap-2">
                          <button aria-label="Listen to the executive rewrite" onClick={() => speak(pEval.executive_rewrite)}
                            className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 text-gray-300 hover:bg-white/5 hover:text-white"><Volume2 size={15} /></button>
                          <button onClick={() => copyScript(pEval.executive_rewrite)}
                            className="flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-xs text-gray-200 hover:bg-white/5">
                            {pCopied ? <><Check size={13} className="text-emerald-300" /> Copied</> : <><Copy size={13} /> Copy Script</>}
                          </button>
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-gray-100">{pEval.executive_rewrite}</p>
                    </div>

                    <div className="mt-4">
                      <p className="text-sm font-semibold text-white">Structure &amp; Pacing Check</p>
                      <p className="mt-1 text-xs text-gray-400">ใช้เวลา {formatClock(pTimeUsed)} จากเป้าหมาย {formatClock(pDuration)}</p>
                      <p className="mt-2 text-sm text-gray-200">{pEval.structure_feedback_th}</p>
                      {pEval.missed_points_th.length > 0 ? (
                        <ul className="mt-2 space-y-1 text-sm text-amber-100">
                          <li className="text-xs font-semibold text-amber-200">ประเด็นที่ยังไม่ได้พูดถึง</li>
                          {pEval.missed_points_th.map((m) => <li key={m} className="flex items-start gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />{m}</li>)}
                        </ul>
                      ) : (
                        <p className="mt-2 text-sm text-emerald-300">พูดครบทุกประเด็นใน Cue Cards แล้ว เยี่ยมมาก!</p>
                      )}
                    </div>

                    <div className="mt-4">
                      <p className="text-sm font-semibold text-white">Q&amp;A Feedback</p>
                      <p className="mt-1 whitespace-pre-line text-sm text-gray-200">{pEval.qa_feedback_th}</p>
                    </div>

                    {pEval.upgraded_phrases.length > 0 && (
                      <div className="mt-4">
                        <p className="text-sm font-semibold text-white">Upgraded Business Phrases</p>
                        <div className="mt-2 space-y-2">
                          {pEval.upgraded_phrases.map((u, i) => (
                            <div key={i} className="rounded-xl border border-white/10 bg-[#0B0E14]/60 p-3 text-sm">
                              <p className="text-gray-400 line-through decoration-gray-600">{u.original}</p>
                              <p className="mt-1 flex items-start gap-2 text-blue-200">
                                <span className="flex-1">→ {u.upgraded}</span>
                                <button aria-label="Listen" onClick={() => speak(u.upgraded)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                              </p>
                              {u.note_th && <p className="mt-1 text-xs text-amber-200">{u.note_th}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <button onClick={practiceAnotherPitch}
                      className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110">
                      Practice Another Pitch
                    </button>
                  </div>
                )}

                {pError && <p role="alert" className="text-sm text-red-400">{pError}</p>}
              </section>
            </div>
          </>
          )}
        </main>
      )}

      {/* FREE TALK */}
      {view === "freetalk" && (
        <main className="mx-auto flex min-h-[calc(100dvh-58px)] max-w-3xl flex-col px-5 pt-6">
          <div className="rounded-2xl border border-white/10 bg-[#131722]/80 p-4 backdrop-blur-md sm:p-5">
            <div className="flex flex-wrap items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/30"><MessageCircle size={22} /></span>
              <div className="min-w-0 flex-1 basis-48">
                <h2 className="text-2xl font-bold text-white">Free Talk</h2>
                <p className="mt-0.5 text-sm text-[#9CA3AF]">Chat casually with your AI buddy about anything. No grading, no pressure.</p>
              </div>
              <button onClick={clearFreeTalk} aria-label="Clear Chat"
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 text-sm font-semibold text-red-200 transition hover:bg-red-500/20">
                <RotateCcw size={15} /> Clear Chat
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button onClick={() => setFtAutoSpeak((v) => !v)} aria-pressed={ftAutoSpeak}
                className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs transition ${
                  ftAutoSpeak ? "border-indigo-500/40 bg-indigo-500/15 text-blue-200" : "border-white/10 bg-[#131722] text-gray-400 hover:bg-white/5"}`}>
                <Volume2 size={14} /> Auto-speak replies: {ftAutoSpeak ? "On" : "Off"}
              </button>
              {voiceControls}
            </div>
          </div>

          <div className="mb-4">
            <FreeTalkLiveCall onActiveChange={onCallActiveChange} />
          </div>

          <div className="flex-1 space-y-4 py-5">
            {ftMsgs.length === 0 && (
              <div className="rounded-2xl border border-white/10 bg-[#131722] p-5">
                <p className="text-white">Hey! I&apos;m Buddy 👋 Talk to me about anything: your day, hobbies, movies, or whatever&apos;s on your mind.</p>
                <p className="mt-1 text-sm text-[#9CA3AF]">พิมพ์หรือกดไมค์พูดได้เลย หรือเลือกหัวข้อชวนคุยด้านล่าง</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {FT_STARTERS.map((c) => (
                    <button key={c.id} onClick={() => askBuddy({ starter: c.id })} disabled={ftBusy}
                      className="rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-sm text-gray-200 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-white disabled:opacity-60">
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {ftMsgs.map((m, i) => (
              <div key={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                {m.role === "user" ? (
                  <div className="max-w-[85%] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-2.5 text-white">{m.text}</div>
                ) : (
                  <>
                    <div className="flex max-w-[85%] items-end gap-2">
                      <div className="flex items-start gap-2 rounded-2xl border border-white/10 bg-[#131722] px-4 py-2.5">
                        <span>{m.text}</span>
                        <button aria-label="Replay" onClick={() => speak(m.text)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={16} /></button>
                      </div>
                      {translateBtn(m.text)}
                    </div>
                    {translationBox(m.text, "mt-1.5 max-w-[85%]")}
                  </>
                )}
              </div>
            ))}
            {ftBusy && <p className="text-sm text-gray-500">Buddy is typing…</p>}
            {ftError && <p role="alert" className="text-sm text-red-400">{ftError}</p>}
            {micStatus(ftMic, "Listening… stops after 3 s of silence, or tap the mic", "")}
            <div ref={ftEndRef} className="scroll-mb-28" />
          </div>

          <div className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-white/10 bg-[#0B0E17]/95 py-3 backdrop-blur-md">
            <button onClick={toggleFtMic} disabled={ftMic.isTranscribing || ftCallActive}
              aria-label={ftMic.isTranscribing ? "Transcribing" : ftMic.isRecording ? "Stop listening" : "Tap to speak"}
              className="sp-anim grid h-14 w-14 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 hover:brightness-110 disabled:opacity-50"
              style={ftMic.isRecording ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
              {ftMic.isTranscribing ? <Loader2 size={22} className="animate-spin" /> : <Mic size={22} />}
            </button>
            <input value={ftInput} onChange={(e) => setFtInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && askBuddy({ message: ftInput })}
              placeholder={ftMic.isRecording ? "Listening…" : ftMic.isTranscribing ? "Transcribing…" : "Say anything to your buddy…"}
              className="h-12 min-w-0 flex-1 rounded-xl border border-white/10 bg-[#131722] px-4 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
            <button onClick={() => askBuddy({ message: ftInput })} disabled={ftBusy || micBusy(ftMic) || !ftInput.trim()} aria-label="Send"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-white/10 bg-[#131722] text-blue-300 hover:bg-white/5 disabled:opacity-40"><Send size={18} /></button>
          </div>
        </main>
      )}

      {/* VOCABULARY */}
      {view === "vocab" && (
        <main className="mx-auto max-w-3xl px-5 py-10">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold text-white">Smart Vocabulary &amp; Pronunciation</h2>
              <p className="mt-1 text-sm text-[#9CA3AF]">เลือกคำตอบที่เหมาะกับประโยค แล้วฝึกออกเสียงตาม</p>
            </div>
            <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-sm text-emerald-300">
              <Trophy size={14} />{vocabMastered.length} words mastered
            </span>
          </div>

          {/* Topic filter pills */}
          <div className="mt-5 flex flex-wrap gap-2">
            {VOCAB_TOPICS.map((t) => (
              <button key={t.id} onClick={() => changeVocabTopic(t.id)} aria-pressed={vocabTopic === t.id}
                className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
                  vocabTopic === t.id
                    ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                    : "border-white/10 bg-[#131722] text-gray-300 hover:border-indigo-500/40 hover:text-white"}`}>
                {t.label}
              </button>
            ))}
          </div>

          {/* Voice & speed (same settings as the roleplay arena) */}
          <div className="mt-4 flex items-center gap-2">
            <span className="text-xs text-gray-400">Voice</span>
            {voiceControls}
          </div>

          {/* Question card */}
          <div className="mt-6 rounded-2xl border border-white/10 bg-[#131722] p-5 sm:p-6">
            {quizLoading && (
              <div className="flex items-center justify-center gap-3 py-12 text-gray-400">
                <Loader2 size={20} className="animate-spin" /> AI กำลังเตรียมคำศัพท์ใหม่…
              </div>
            )}

            {!quizLoading && quizError && (
              <div className="py-6 text-center">
                <p role="alert" className="text-sm text-red-400">{quizError}</p>
                <button onClick={() => loadQuiz()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-4 py-2 text-sm text-gray-200 hover:bg-white/5">
                  <RotateCcw size={14} /> Try again
                </button>
              </div>
            )}

            {!quizLoading && quiz && (
              <>
                <p className="text-[11px] font-semibold tracking-wider text-blue-300">FILL IN THE BLANK</p>
                <p className="mt-2 text-sm text-gray-400">{quiz.scenario_context_th}</p>

                <div className="mt-4 flex items-start gap-3">
                <p className="flex-1 text-xl font-semibold leading-relaxed text-white">
                  {vocabParts.map((part, i) => (
                    <span key={i}>
                      {part}
                      {i < vocabParts.length - 1 && (
                        picked ? (
                          <span className={`mx-1 rounded-md px-2 py-0.5 ${vocabCorrect ? "bg-emerald-500/20 text-emerald-300" : "bg-indigo-500/20 text-blue-200"}`}>
                            {quiz.target_word}
                          </span>
                        ) : (
                          <span className="mx-1 inline-block w-24 border-b-2 border-indigo-400 align-baseline">&nbsp;</span>
                        )
                      )}
                    </span>
                  ))}
                </p>
                <button aria-label="Replay sentence" title="Replay sentence" onClick={() => speakVocab(quiz, picked !== null)}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-[#0B0E14]/60 text-gray-300 transition hover:border-indigo-500/60 hover:text-white">
                  <Volume2 size={18} />
                </button>
                </div>

                {/* Choices */}
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {quiz.choices.map((c) => {
                    const isTarget = c.trim().toLowerCase() === quiz.target_word.trim().toLowerCase();
                    const isPicked = picked === c;
                    const cls = !picked
                      ? "border-white/10 bg-[#0B0E14]/60 text-gray-100 hover:border-indigo-500/60 hover:bg-white/5"
                      : isTarget
                      ? "border-emerald-400 bg-emerald-500/15 text-emerald-200"
                      : isPicked
                      ? "border-red-400 bg-red-500/15 text-red-200"
                      : "border-white/5 text-gray-500 opacity-60";
                    return (
                      <button key={c} disabled={!!picked} onClick={() => chooseAnswer(c)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-left transition ${cls}`}>
                        <span>{c}</span>
                        {picked && isTarget && <Check size={18} className="shrink-0" />}
                        {picked && isPicked && !isTarget && <X size={18} className="shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {/* Result + AI breakdown */}
                {picked && (
                  <div className="mt-6 space-y-5">
                    <p className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
                      vocabCorrect ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-300" : "border-red-400/30 bg-red-500/10 text-red-300"}`}>
                      {vocabCorrect ? "ถูกต้อง! 🎉 Correct!" : `ยังไม่ใช่ — คำตอบที่ถูกคือ “${quiz.target_word}”`}
                    </p>

                    <div className="rounded-2xl border border-indigo-500/30 bg-[#0B0E14]/60 p-5">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-white"><Sparkles size={15} className="text-blue-400" /> AI Breakdown</p>

                      {/* 1. Meaning & context */}
                      <div className="mt-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-2xl font-bold text-white">{quiz.target_word}</span>
                          {quiz.phonetic && <span className="text-sm text-gray-400">{quiz.phonetic}</span>}
                          <button aria-label="Listen to the word" onClick={() => speak(quiz.target_word)} className="rounded-lg p-1.5 text-gray-400 hover:bg-white/5 hover:text-white"><Volume2 size={16} /></button>
                        </div>
                        <p className="mt-1 text-sm text-blue-200">{quiz.meaning_th}</p>
                        <p className="mt-3 text-xs font-semibold tracking-wide text-gray-400">MEANING &amp; CONTEXT</p>
                        <p className="mt-1 text-sm text-gray-200">{quiz.explanation_th}</p>
                      </div>

                      {/* 2. Synonyms */}
                      {quiz.synonyms.length > 0 && (
                        <div className="mt-5">
                          <p className="text-xs font-semibold tracking-wide text-gray-400">SYNONYMS &amp; INTERCHANGEABLE WORDS</p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            {quiz.synonyms.map((sy) => (
                              <div key={sy.word} className="rounded-xl border border-white/10 bg-[#131722] p-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="rounded-full border border-indigo-400/20 bg-indigo-500/10 px-2.5 py-0.5 text-sm text-blue-200">{sy.word}</span>
                                  <button aria-label={`Listen to ${sy.word}`} onClick={() => speak(sy.word)} className="rounded-lg p-1.5 text-gray-400 hover:bg-white/5 hover:text-white"><Volume2 size={15} /></button>
                                </div>
                                {sy.note_th && <p className="mt-1.5 text-xs text-gray-400">{sy.note_th}</p>}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 3. Pronunciation practice */}
                      <div className="mt-5">
                        <p className="text-xs font-semibold tracking-wide text-gray-400">PRONUNCIATION PRACTICE (ฝึกออกเสียงตาม)</p>
                        <div className="mt-2 space-y-2">
                          {([["word", "Word", quiz.target_word], ["sentence", "Sentence", quiz.full_sentence]] as const).map(([k, label, text]) => {
                            const active = pronMic.isRecording && pronTarget === k;
                            const working = pronMic.isTranscribing && pronTarget === k;
                            return (
                              <div key={k} className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#131722] p-3">
                                <div className="min-w-0 flex-1">
                                  <p className="text-[11px] text-gray-400">{label}</p>
                                  <p className="text-sm text-white">{text}</p>
                                </div>
                                <button aria-label={`Listen to the ${label.toLowerCase()}`} onClick={() => speak(text)}
                                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/10 text-gray-300 hover:bg-white/5 hover:text-white">
                                  <Volume2 size={16} />
                                </button>
                                <button aria-label={working ? "Transcribing" : active ? "Stop listening" : `Speak the ${label.toLowerCase()}`}
                                  onClick={() => practicePron(k)} disabled={pronMic.isTranscribing || (pronMic.isRecording && pronTarget !== k)}
                                  className="sp-anim grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 disabled:opacity-40"
                                  style={active ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
                                  {working ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} />}
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        {pronTarget && (
                          <div className="mt-3 rounded-xl border border-white/10 bg-[#131722] p-3">
                            <p role="status" className="text-xs text-gray-400">{pronMic.isRecording ? "กำลังฟัง…" : pronMic.isTranscribing ? "กำลังถอดเสียง…" : "คุณพูดว่า"}</p>
                            <p className="mt-0.5 min-h-[1.25rem] text-sm text-white">{heard || "…"}</p>
                            {pronOk && (
                              <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                                <Check size={13} /> Great pronunciation!
                              </span>
                            )}
                            {!pronOk && !micBusy(pronMic) && heard && (
                              <p className="mt-2 text-xs text-amber-300">ลองอีกครั้ง — พูดให้ชัดและตรงกับ “{pronTargetText}”</p>
                            )}
                          </div>
                        )}
                        {pronError && <p role="alert" className="mt-2 text-sm text-red-400">{pronError}</p>}
                      </div>
                    </div>

                    <button onClick={() => loadQuiz()}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110">
                      Next Word →
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      )}

      {/* MY CAREER */}
      {view === "career" && (
        <main className="mx-auto max-w-3xl px-5 py-12">
          {presentDetail ? (
            <>
              <div className="mb-6 flex items-start gap-3 rounded-2xl border border-white/10 bg-[#131722] p-4">
                <button aria-label="Back to My Career" onClick={() => setCareerPresentOpen(null)} className="mt-0.5 rounded-lg p-1.5 text-gray-400 hover:bg-white/5 hover:text-white"><ArrowLeft size={18} /></button>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300">Completed</span>
                    {formatDate(presentDetail.completedAt)} · {formatClock(presentDetail.timeUsedSeconds)} / {formatClock(presentDetail.durationSeconds)}
                  </p>
                  <p className="font-semibold text-white">{presentDetail.title}</p>
                  <p className="text-sm text-[#9CA3AF]">Topic: {presentDetail.topic}{presentDetail.audience_role ? ` · Audience: ${presentDetail.audience_role}` : ""}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-white">Executive Script</p>
                  <div className="flex items-center gap-2">
                    <button aria-label="Listen to the executive script" onClick={() => speak(presentDetail.evaluation.executive_rewrite)}
                      className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 text-gray-300 hover:bg-white/5 hover:text-white"><Volume2 size={15} /></button>
                    <button onClick={() => copyScript(presentDetail.evaluation.executive_rewrite)}
                      className="flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-xs text-gray-200 hover:bg-white/5">
                      {pCopied ? <><Check size={13} className="text-emerald-300" /> Copied</> : <><Copy size={13} /> Copy Script</>}
                    </button>
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-gray-100">{presentDetail.evaluation.executive_rewrite}</p>
              </div>

              <div className="mt-4 rounded-2xl border border-white/10 bg-[#131722] p-5">
                <p className="font-semibold text-white">Structure &amp; Pacing</p>
                <p className="mt-2 text-sm text-gray-200">{presentDetail.evaluation.structure_feedback_th}</p>
                {presentDetail.evaluation.missed_points_th.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm text-amber-100">
                    <li className="text-xs font-semibold text-amber-200">ประเด็นที่ยังไม่ได้พูดถึง</li>
                    {presentDetail.evaluation.missed_points_th.map((m) => <li key={m} className="flex items-start gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />{m}</li>)}
                  </ul>
                )}
              </div>

              <div className="mt-4 rounded-2xl border border-white/10 bg-[#131722] p-5">
                <p className="font-semibold text-white">Q&amp;A</p>
                <div className="mt-2 space-y-4">
                  {presentDetail.qa.map((q, i) => (
                    <div key={i}>
                      <p className="flex items-start gap-2 text-sm text-blue-200">
                        <span className="flex-1">Q{i + 1}. {q.question}</span>
                        <button aria-label="Listen to the question" onClick={() => speak(q.question)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                      </p>
                      {q.question_th && <p className="mt-1 text-xs text-amber-200">{q.question_th}</p>}
                      <p className="mt-2 text-xs font-semibold tracking-wider text-gray-400">YOUR ANSWER</p>
                      <p className="mt-1 text-sm text-gray-100">{q.answer}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-4 whitespace-pre-line border-t border-white/10 pt-3 text-sm text-gray-200">{presentDetail.evaluation.qa_feedback_th}</p>
              </div>

              {presentDetail.evaluation.upgraded_phrases.length > 0 && (
                <div className="mt-4 rounded-2xl border border-white/10 bg-[#131722] p-5">
                  <p className="font-semibold text-white">Upgraded Business Phrases</p>
                  <div className="mt-3 space-y-2">
                    {presentDetail.evaluation.upgraded_phrases.map((u, i) => (
                      <div key={i} className="rounded-xl border border-white/10 bg-[#0B0E14]/60 p-3 text-sm">
                        <p className="text-gray-400 line-through decoration-gray-600">{u.original}</p>
                        <p className="mt-1 flex items-start gap-2 text-blue-200">
                          <span className="flex-1">→ {u.upgraded}</span>
                          <button aria-label="Listen" onClick={() => speak(u.upgraded)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                        </p>
                        {u.note_th && <p className="mt-1 text-xs text-amber-200">{u.note_th}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-4 rounded-2xl border border-white/10 bg-[#131722] p-5">
                <p className="font-semibold text-white">Your Original Delivery</p>
                <p className="mt-2 whitespace-pre-line text-sm text-gray-300">{presentDetail.transcript}</p>
                <p className="mt-4 text-xs font-semibold tracking-wider text-gray-400">CUE CARDS</p>
                <ul className="mt-2 space-y-1.5 text-sm text-gray-300">
                  {presentDetail.cueCards.map((c) => (
                    <li key={c.step}><span className="font-medium text-gray-100">{c.section_name}:</span> {c.key_points.join(" · ")}</li>
                  ))}
                </ul>
              </div>

              <button onClick={goPresent}
                className="mt-8 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                Practice Another Pitch <ChevronRight size={16} />
              </button>
            </>
          ) : storyDetail ? (
            <>
              <div className="mb-6 overflow-hidden rounded-2xl border border-white/10 bg-[#131722]">
                <SceneBanner key={storyDetail.coverImage} src={storyDetail.coverImage} alt={storyDetail.title} className="h-24" />
                <div className="flex items-start gap-3 p-4">
                  <button aria-label="Back to My Career" onClick={() => setCareerStoryOpen(null)} className="mt-0.5 rounded-lg p-1.5 text-gray-400 hover:bg-white/5 hover:text-white"><ArrowLeft size={18} /></button>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300">Discussed</span>
                      {storyDetail.category} · {formatDate(storyDetail.completedAt)}
                    </p>
                    <p className="font-semibold text-white">{storyDetail.title}</p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                {storyDetail.messages.map((m, i) => (
                  <div key={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                    {m.role === "user" ? (
                      <>
                        <div className="max-w-[85%] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-2.5 text-white">{m.text}</div>
                        {(m.natural || m.tip) && (
                          <div className="mt-2 w-full max-w-[85%] rounded-xl border border-white/10 bg-[#131722] p-3 text-sm">
                            {m.natural && (
                              <p className="flex items-start justify-between gap-3 text-blue-300">
                                <span>💬 Friend-style: “{m.natural}”</span>
                                <button aria-label="Listen" onClick={() => speak(m.natural ?? "")} className="shrink-0 text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                              </p>
                            )}
                            {m.tip && <p className={`text-gray-300 ${m.natural ? "mt-1.5 border-t border-white/10 pt-1.5" : ""}`}>{m.tip}</p>}
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="flex max-w-[85%] items-end gap-2">
                          <div className="flex items-start gap-2 rounded-2xl border border-white/10 bg-[#131722] px-4 py-2.5">
                            <span>{m.text}</span>
                            <button aria-label="Replay" onClick={() => speak(m.text)} className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={16} /></button>
                          </div>
                          {m.th && (
                            <button onClick={() => setCareerThOpen((o) => ({ ...o, [i]: !o[i] }))}
                              className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[11px] text-amber-200 hover:bg-white/5">
                              <Languages size={12} />{careerThOpen[i] ? "ซ่อนคำแปล" : "แปลไทย"}
                            </button>
                          )}
                        </div>
                        {m.th && careerThOpen[i] && (
                          <p className="mt-1.5 max-w-[85%] rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-1.5 text-sm text-amber-100">{m.th}</p>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>

              <button onClick={() => { const st = STORIES.find((x) => x.id === storyDetail.storyId); if (st) enterStory(st); }}
                className="mt-8 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                Replay Episode <ChevronRight size={16} />
              </button>
            </>
          ) : !detail || !detailStage ? (
            <>
              <h2 className="text-2xl font-bold text-white">My Career</h2>
              <p className="mt-1 text-sm text-[#9CA3AF]">Review your roleplay conversations and the vocabulary you have practiced.</p>

              {/* Mode switcher */}
              <div className="mb-8 mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {([
                  { id: "stages", Icon: MessageSquare, title: "Roleplay Stages", badge: `${completedCount} / ${STAGES.length} Completed` },
                  { id: "story", Icon: Sparkles, title: "Story Mode", badge: `${storyDiscussedCount} / ${STORIES.length} Discussed` },
                  { id: "present", Icon: Mic, title: "Present", badge: `${presentHistory.length} Saved` },
                  { id: "vocab", Icon: BookOpen, title: "Vocabulary", badge: `${vocabHistory.length} Words` },
                ] as const).map((m) => {
                  const active = careerMode === m.id;
                  return (
                    <button key={m.id} onClick={() => setCareerMode(m.id)} aria-pressed={active}
                      className={`flex cursor-pointer items-center gap-3.5 rounded-2xl border p-5 text-left transition-all ${
                        active
                          ? "border-indigo-500/60 bg-indigo-500/10 shadow-lg shadow-indigo-500/20"
                          : "border-white/10 bg-[#131722] hover:border-indigo-500/30"}`}>
                      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                        active ? "bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white" : "bg-white/5 text-gray-300"}`}>
                        <m.Icon size={20} />
                      </span>
                      <span className="flex min-w-0 flex-col items-start gap-1.5">
                        <span className="text-base font-semibold leading-tight text-white">{m.title}</span>
                        <span className="whitespace-nowrap rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-medium text-gray-300">
                          {m.badge}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {careerMode === "stages" ? (
              <>
              <p className="mb-4 text-sm text-[#9CA3AF]">Every stage you clear is saved here. Open a completed stage to read your conversation again.</p>

              <ul className="space-y-3">
                {STAGES.map((s) => {
                  const r = career.find((x) => x.stage === s.id);
                  const completed = (r?.completed ?? false) || status[s.id] === "completed";
                  const turns = r ? r.msgs.filter((m) => m.role === "user").length : 0;
                  const phrases = r ? new Set(r.msgs.filter((m) => m.feedback?.better_alternative).map((m) => m.feedback!.better_alternative)).size : 0;
                  const body = (
                    <>
                      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 ${
                        completed ? "border-emerald-400 bg-emerald-500/20 text-emerald-200" : "border-white/10 bg-[#0B0E14] text-gray-500"}`}>
                        {completed ? <Check size={20} strokeWidth={3} /> : <span className="text-sm font-semibold">{s.id}</span>}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-gray-400">Stage {s.id}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            completed ? "bg-emerald-500/15 text-emerald-300" : "bg-white/5 text-gray-400"}`}>
                            {completed ? "Completed" : "ยังไม่สำเร็จ"}
                          </span>
                        </span>
                        <span className="block truncate font-semibold text-white">{s.title}</span>
                        <span className="block truncate text-sm text-[#9CA3AF]">{s.mission}</span>
                        {r ? (
                          <span className="mt-1 block text-xs text-gray-500">{formatDate(r.clearedAt)} · {turns} replies · {phrases} phrases</span>
                        ) : completed ? (
                          <span className="mt-1 block text-xs text-gray-500">No chat history saved for this stage. Play it again to record one.</span>
                        ) : null}
                      </span>
                      {r && <ChevronRight size={18} className="shrink-0 text-gray-500" />}
                    </>
                  );
                  return (
                    <li key={s.id}>
                      {r ? (
                        <button onClick={() => setCareerOpen(s.id)}
                          className="flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-[#131722] p-4 text-left transition hover:border-indigo-500/50">
                          {body}
                        </button>
                      ) : (
                        <div className={`flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-[#131722] p-4 text-left ${completed ? "" : "opacity-60"}`}>
                          {body}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              <h3 className="mb-4 mt-12 text-lg font-bold text-white">Saved phrases</h3>
              {saved.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-[#131722] p-6 text-[#9CA3AF]">Nothing saved yet. Tap “Save Phrase” on a suggestion during a roleplay.</p>
              ) : (
                <ul className="space-y-3">
                  {saved.map((p) => (
                    <li key={p.phrase} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#131722] p-4">
                      <div><p className="text-white">{p.phrase}</p><p className="text-xs text-gray-500">Stage {p.stage}</p></div>
                      <button aria-label="Play phrase" onClick={() => speak(p.phrase)} className="rounded-lg p-2 text-gray-400 hover:bg-white/5 hover:text-white"><Volume2 size={18} /></button>
                    </li>
                  ))}
                </ul>
              )}
              </>
              ) : careerMode === "present" ? (
              <>
              <p className="mb-4 text-sm text-[#9CA3AF]">Every completed presentation is saved here with its AI-polished executive script, so you can review it before a real meeting.</p>
              {presentHistory.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-[#131722]/60 p-8 text-center">
                  <Mic className="mx-auto mb-3 text-gray-500" size={32} />
                  <p className="text-[#9CA3AF]">You haven&apos;t finished a presentation yet. Complete the Q&amp;A and your executive script will appear here.</p>
                  <button onClick={goPresent}
                    className="mt-5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                    Start a Presentation
                  </button>
                </div>
              ) : (
                <ul className="space-y-3">
                  {presentHistory.map((r) => (
                    <li key={r.id}>
                      <button onClick={() => { setCareerPresentOpen(r.id); window.scrollTo({ top: 0 }); }}
                        className="flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-[#131722] p-4 text-left transition hover:border-indigo-500/50">
                        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 border-emerald-400 bg-emerald-500/20 text-emerald-200"><Check size={20} strokeWidth={3} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs text-emerald-300">Completed · {r.topic}</span>
                          <span className="block truncate font-semibold text-white">{r.title}</span>
                          <span className="mt-1 block text-xs text-gray-500">
                            {formatDate(r.completedAt)} · {formatClock(r.timeUsedSeconds)} / {formatClock(r.durationSeconds)} · {r.evaluation.upgraded_phrases.length} phrases
                          </span>
                        </span>
                        <ChevronRight size={18} className="shrink-0 text-gray-500" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              </>
              ) : careerMode === "story" ? (
              <>
              <p className="mb-4 text-sm text-[#9CA3AF]">Every story you finish is saved here. Open a discussed story to read your chat with your AI friend again.</p>
              <ul className="space-y-3">
                {STORIES.map((st) => {
                  const rec = storyHistory.find((r) => r.storyId === st.id);
                  const discussed = (rec?.completed ?? false) || completedStories.includes(st.id);
                  const replies = rec ? rec.messages.filter((m) => m.role === "user").length : 0;
                  const body = (
                    <>
                      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full border-2 ${
                        discussed ? "border-emerald-400 bg-emerald-500/20 text-emerald-200" : "border-white/10 bg-[#0B0E14] text-gray-500"}`}>
                        {discussed ? <Check size={20} strokeWidth={3} /> : <span className="text-sm font-semibold">{st.id}</span>}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-gray-400">Episode {st.id} · {st.category}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            discussed ? "bg-emerald-500/15 text-emerald-300" : "bg-white/5 text-gray-400"}`}>
                            {discussed ? "Discussed" : "Not started"}
                          </span>
                        </span>
                        <span className="block truncate font-semibold text-white">{st.title}</span>
                        {rec ? (
                          <span className="mt-1 block text-xs text-gray-500">{formatDate(rec.completedAt)} · {rec.messages.length} messages · {replies} replies</span>
                        ) : discussed ? (
                          <span className="mt-1 block text-xs text-gray-500">No chat history saved for this episode. Play it again to record one.</span>
                        ) : (
                          <span className="mt-1 block text-xs text-gray-500">You haven&apos;t listened to this story yet.</span>
                        )}
                      </span>
                      {rec && <ChevronRight size={18} className="shrink-0 text-gray-500" />}
                    </>
                  );
                  return (
                    <li key={st.id}>
                      {rec ? (
                        <button onClick={() => { setCareerStoryOpen(st.id); setCareerThOpen({}); window.scrollTo({ top: 0 }); }}
                          className="flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-[#131722] p-4 text-left transition hover:border-indigo-500/50">
                          {body}
                        </button>
                      ) : (
                        <div className={`flex w-full flex-wrap items-center gap-4 rounded-2xl border border-white/10 bg-[#131722] p-4 text-left ${discussed ? "" : "opacity-80"}`}>
                          {body}
                          {!discussed && (
                            <button onClick={() => enterStory(st)}
                              className="rounded-lg bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-3 py-1.5 text-xs font-semibold text-white shadow-lg shadow-indigo-500/30 hover:brightness-110">
                              Start this story
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              </>
              ) : vocabHistory.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-[#131722]/60 p-8 text-center">
                  <BookOpen className="mx-auto mb-3 text-gray-500" size={32} />
                  <p className="text-[#9CA3AF]">You haven&apos;t practiced any vocabulary yet. Answer a question and the word will appear here for quick review.</p>
                  <button onClick={goVocab}
                    className="mt-5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                    Start Practicing Vocabulary
                  </button>
                </div>
              ) : (
                <>
                  <h3 className="mb-4 text-lg font-bold text-white">Vocabulary Study Summary</h3>
                  <ul className="space-y-4">
                    {vocabHistory.map((v) => (
                      <li key={v.target_word.toLowerCase()} className="rounded-2xl border border-white/10 bg-[#131722] p-5">
                        {/* Word & meaning */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                              <span className="text-2xl font-bold text-white">{v.target_word}</span>
                              {v.phonetic && <span className="text-sm text-gray-400">{v.phonetic}</span>}
                            </div>
                            <p className="mt-1 text-blue-200">{v.meaning_th}</p>
                          </div>
                          <button aria-label={`Listen to ${v.target_word}`} onClick={() => speak(v.target_word)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/10 text-gray-300 hover:bg-white/5 hover:text-white">
                            <Volume2 size={16} />
                          </button>
                        </div>

                        {/* Synonyms */}
                        {v.synonyms.length > 0 && (
                          <div className="mt-4">
                            <p className="text-[11px] font-semibold tracking-wider text-gray-400">SYNONYMS</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {v.synonyms.map((sy) => (
                                <div key={sy.word} className="rounded-xl border border-indigo-400/20 bg-indigo-500/10 px-3 py-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-sm text-blue-200">{sy.word}</span>
                                    <button aria-label={`Listen to ${sy.word}`} onClick={() => speak(sy.word)} className="text-gray-400 hover:text-white"><Volume2 size={13} /></button>
                                  </div>
                                  {sy.note_th && <p className="text-xs text-gray-400">{sy.note_th}</p>}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Example usage */}
                        <div className="mt-4 flex items-start gap-3 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-semibold tracking-wider text-gray-400">EXAMPLE</p>
                            <p className="mt-1 text-sm text-gray-100">{v.full_sentence}</p>
                          </div>
                          <button aria-label="Listen to the example sentence" onClick={() => speak(v.full_sentence)}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-white/10 text-gray-300 hover:bg-white/5 hover:text-white">
                            <Volume2 size={16} />
                          </button>
                        </div>

                        <p className="mt-3 text-xs text-gray-500">Practiced {formatDate(v.practicedAt)}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <>
              <div className="mb-6 overflow-hidden rounded-2xl border border-white/10 bg-[#131722]">
                <SceneBanner key={detailStage.sceneImage} src={detailStage.sceneImage} alt={detailStage.title} className="h-24" />
                <div className="flex items-start gap-3 p-4">
                  <button aria-label="Back to My Career" onClick={() => setCareerOpen(null)} className="mt-0.5 rounded-lg p-1.5 text-gray-400 hover:bg-white/5 hover:text-white"><ArrowLeft size={18} /></button>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300">Completed</span>
                      Stage {detailStage.id} · {formatDate(detail.clearedAt)}
                    </p>
                    <p className="font-semibold text-white">{detailStage.title}</p>
                    <p className="text-sm text-[#9CA3AF]">Mission: {detailStage.mission}</p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">{detail.msgs.map((m, i) => renderMsg(m, i, detail.stage))}</div>

              <button onClick={() => enter(detailStage)}
                className="mt-8 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110">
                Practice Again <ChevronRight size={16} />
              </button>
            </>
          )}
        </main>
      )}

      {/* ARENA */}
      {view === "arena" && stage && (
        <main className="mx-auto flex min-h-[calc(100dvh-58px)] max-w-3xl flex-col px-5 pt-4">
          <div className="mb-4 overflow-hidden rounded-2xl border border-white/10 bg-[#131722]">
            {/* Scenario banner */}
            <SceneBanner key={stage.sceneImage} src={stage.sceneImage} alt={stage.title} className="h-28 sm:h-36">
              <button aria-label="Back" onClick={leave}
                className="absolute left-3 top-3 grid h-9 w-9 place-items-center rounded-lg bg-black/40 text-gray-100 backdrop-blur hover:bg-black/60">
                <ArrowLeft size={18} />
              </button>
              <div className={`absolute inset-x-0 bottom-0 p-4 ${stageCleared ? "pr-44 sm:pr-64" : ""}`}>
                <p className="text-xs text-gray-300">Stage {stage.id}</p>
                <p className="text-lg font-bold leading-tight text-white">{stage.title}</p>
              </div>
              {stageCleared && (
                <div className="absolute bottom-4 right-4 z-10 flex items-center gap-2">
                  <button onClick={() => enter(stage)}
                    className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/60 px-3 py-1.5 text-xs text-white backdrop-blur-md hover:bg-black/80 sm:text-sm">
                    <RotateCcw size={14} />Play Again
                  </button>
                  <button onClick={goNext}
                    className="rounded-lg bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-3.5 py-1.5 text-xs font-medium text-white shadow-lg shadow-indigo-500/30 hover:brightness-110 sm:text-sm">
                    {isLastStage ? "Back to Roadmap" : "Next Stage →"}
                  </button>
                </div>
              )}
            </SceneBanner>

            <div className="flex flex-wrap items-start gap-3 p-4">
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-xs text-gray-400">You&apos;re talking to: {stage.role}</p>
                <p className="font-semibold text-white">Mission: {stage.mission}</p>
              </div>

              {voiceControls}
            </div>
          </div>

          <div className="flex-1 space-y-4 pb-4">
            {msgs.map((m, i) => renderMsg(m, i, stage.id))}
            {busy && <p className="text-sm text-gray-500">Coach is thinking…</p>}
            <div ref={endRef} />
          </div>

          {/* Bottom controls: hint + mic / text input stay reachable while the chat scrolls */}
          <div className="sticky bottom-0 z-20 bg-[#0B0E17]/95 pb-4 pt-3 backdrop-blur-md">
          {/* Hint drawer */}
          <div className="mt-3">
            <button onClick={() => { setHintOpen((o) => !o); setHintNew(false); }} className="flex items-center gap-1.5 text-sm text-amber-300 hover:text-amber-200">
              <Lightbulb size={15} /> Need a Hint?
              {hintNew && !hintOpen && (
                <span className="rounded-full bg-amber-300/20 px-2 py-0.5 text-[10px] font-medium text-amber-200">New hint for this question</span>
              )}
            </button>
            {hintOpen && (
              <div key={hintVersion} className="sp-anim mt-2 rounded-xl border border-white/10 bg-[#131722] p-3 text-sm" style={{ animation: "sp-fade .35s ease-out" }}>
                {hint === 0 ? (
                  <button onClick={() => setHint(1)} className="text-blue-300 hover:underline">Show key vocabulary</button>
                ) : (
                  <>
                    <p className="mb-1 text-xs text-gray-400">Keywords (tap a word to see the Thai meaning)</p>
                    <div className="flex flex-wrap items-start gap-x-2 gap-y-2">
                      {hintKeywords.map((k) => {
                        const open = !!kwOpen[k.en];
                        return (
                          <div key={k.en} className="flex flex-col items-start gap-1">
                            <button onClick={() => setKwOpen((o) => ({ ...o, [k.en]: !o[k.en] }))} aria-expanded={open}
                              className={`rounded-md border px-2 py-0.5 transition ${open ? "border-amber-300/40 bg-amber-300/10 text-amber-100" : "border-transparent bg-white/5 text-blue-200 hover:bg-white/10"}`}>
                              {k.en}
                            </button>
                            {open && <span className="px-1 text-xs text-amber-200">{k.th}</span>}
                          </div>
                        );
                      })}
                    </div>
                    {hint === 1 ? (
                      <button onClick={() => setHint(2)} className="mt-3 text-blue-300 hover:underline">Show a full example sentence</button>
                    ) : (
                      <div className="mt-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-gray-200">Try: “{hintExample}”</p>
                          <button aria-label="Play example" onClick={() => speak(hintExample)} className="text-gray-400 hover:text-white"><Volume2 size={14} /></button>
                          {translateBtn(hintExample)}
                        </div>
                        {translationBox(hintExample, "mt-2")}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
          {micStatus(arenaMic, "Listening… stops after 3 s of silence, or tap the mic")}

          <div className="mt-3 flex items-center gap-3 border-t border-white/10 pt-3">
            <button onClick={toggleMic} disabled={arenaMic.isTranscribing}
              aria-label={arenaMic.isTranscribing ? "Transcribing" : arenaMic.isRecording ? "Stop listening" : "Tap to Speak"}
              className={`sp-anim grid h-14 w-14 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/40 disabled:cursor-wait disabled:opacity-70 ${arenaMic.isRecording ? "" : "hover:brightness-110"}`}
              style={arenaMic.isRecording ? { animation: "sp-pulse 1.2s infinite" } : undefined}>
              {arenaMic.isTranscribing ? <Loader2 size={22} className="animate-spin" /> : <Mic size={22} />}
            </button>
            <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()}
              placeholder={arenaMic.isRecording ? "Listening…" : arenaMic.isTranscribing ? "Transcribing…" : "Tap to Speak, or type your reply"}
              className="h-12 flex-1 rounded-xl border border-white/10 bg-[#131722] px-4 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
            <button onClick={send} disabled={busy || micBusy(arenaMic) || !input.trim()} aria-label="Send"
              className="grid h-12 w-12 place-items-center rounded-xl bg-[#131722] border border-white/10 text-blue-300 hover:bg-white/5 disabled:opacity-40"><Send size={18} /></button>
          </div>
          </div>
        </main>
      )}

      {/* Stage Summary & Takeaways modal */}
      {showVictoryModal && stage && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/70 p-5" onClick={() => setShowVictoryModal(false)}>
          <div role="dialog" aria-modal="true" aria-label="Stage summary" onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-2xl border border-indigo-500/40 bg-[#131722]/95 p-7 shadow-2xl shadow-indigo-500/30 backdrop-blur-md">
            <button aria-label="Close" title="Close" onClick={() => setShowVictoryModal(false)}
              className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-gray-400 hover:bg-white/10 hover:text-white">
              <X size={18} />
            </button>
            <div className="text-center">
              <Trophy className="mx-auto mb-3 text-amber-300" size={44} />
              <h3 className="text-2xl font-bold text-white">Stage Cleared!</h3>
              <p className="mt-1 text-sm text-[#9CA3AF]">Stage {stage.id} · {stage.title}</p>
              <div className="mt-4 flex items-center justify-center gap-2">
                <span className="flex items-center gap-1 rounded-full border border-indigo-400/30 bg-indigo-500/15 px-3 py-1 text-sm text-blue-200"><Zap size={14} />+{XP_PER_STAGE} XP</span>
                <span className="flex items-center gap-1 rounded-full border border-orange-400/30 bg-orange-500/10 px-3 py-1 text-sm text-orange-300"><Flame size={14} />{streak}-day streak</span>
              </div>
            </div>

            <div className="mt-6 rounded-xl border border-white/10 bg-[#0B0E14]/60 p-4">
              <p className="text-sm font-semibold text-white">What You Mastered</p>
              <ul className="mt-3 space-y-2.5 text-sm">
                <li className="flex items-start gap-2 text-gray-200">
                  <Check size={16} className="mt-0.5 shrink-0 text-emerald-400" />
                  <span>Goal achieved: {stage.mission}</span>
                </li>
                {masteredList.map((p) => (
                  <li key={p} className="flex items-start gap-2 text-blue-200">
                    <Sparkles size={16} className="mt-0.5 shrink-0 text-blue-400" />
                    <span className="flex-1">“{p}”</span>
                    <button aria-label="Play phrase" onClick={() => speak(p)} className="shrink-0 text-gray-400 hover:text-white"><Volume2 size={15} /></button>
                  </li>
                ))}
              </ul>
              <button onClick={() => saveAllPhrases(masteredList, stage.id)} disabled={allMasteredSaved}
                className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 py-2 text-sm text-gray-200 hover:bg-white/5 disabled:text-emerald-300">
                <Bookmark size={15} />{allMasteredSaved ? "All phrases saved" : "Save All Phrases"}
              </button>
            </div>

            {/* Primary: next stage (or back to roadmap on the last stage) */}
            <button onClick={goNext}
              className="mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] py-3 font-semibold text-white shadow-lg shadow-indigo-500/40 transition hover:brightness-110">
              {isLastStage ? "Back to Roadmap" : "Next Stage →"}
            </button>
            {/* Secondary: replay the same stage with a fresh chat */}
            <button onClick={() => enter(stage)}
              className="mt-3 w-full rounded-xl border border-white/10 py-3 text-sm font-semibold text-gray-200 transition hover:bg-white/5">
              Play Again (เล่นซ้ำ)
            </button>
          </div>
        </div>
      )}

      {/* Star earned toast */}
      {starToast && (
        <div role="status" aria-live="polite" className="sp-anim pointer-events-none fixed left-1/2 top-16 z-[70] -translate-x-1/2" style={{ animation: "sp-fade .25s ease-out" }}>
          <div className={`flex items-center gap-2.5 rounded-full border bg-[#0F131D]/95 px-4 py-2.5 shadow-2xl backdrop-blur-xl ${
            starToast.kind === "yellow" ? "border-amber-400/40 shadow-amber-500/20" : starToast.kind === "purple" ? "border-purple-400/40 shadow-purple-500/20" : "border-indigo-400/40"}`}>
            {starToast.kind !== "purple" && <Star size={20} className="fill-amber-400 text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.6)]" />}
            {starToast.kind !== "yellow" && <Star size={20} className="fill-purple-400 text-purple-400 drop-shadow-[0_0_6px_rgba(192,132,252,0.6)]" />}
            <span className="text-sm font-semibold text-white">{starToast.text}</span>
          </div>
        </div>
      )}

      {/* SHADOWING */}
      {view === "shadowing" && <ShadowingMode />}

      {/* Ask AI Tutor: global, persistent assistant (stays mounted on every tab and stage) */}
      {(() => {
        const ctx = getCurrentScreenContext();
        // On chat screens the input bar sits at the bottom edge, so lift the widget clear of the send button on small screens.
        const pos = view === "arena" || view === "storyArena" || view === "freetalk" ? "bottom-24 right-4 lg:bottom-6 lg:right-6" : "bottom-6 right-6";
        if (!tutorOpen) {
          return (
            <button onClick={() => setTutorOpen(true)} aria-label="Open Ask AI Tutor"
              className={`sp-anim fixed ${pos} z-50 flex items-center gap-2 rounded-full bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-4 py-3 text-white shadow-lg shadow-indigo-500/30 transition hover:brightness-110`}
              style={{ animation: "sp-fade .2s ease-out" }}>
              <Sparkles size={18} /> Ask AI Tutor
            </button>
          );
        }
        return (
          <div role="dialog" aria-label="Ask AI Tutor"
            className={`sp-anim fixed ${pos} z-50 flex w-[min(340px,calc(100vw-2rem))] flex-col rounded-2xl border border-white/15 bg-[#0F131D]/95 shadow-2xl backdrop-blur-xl sm:w-[380px]`}
            style={{ animation: "sp-fade .2s ease-out" }}>
            {/* Header */}
            <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
              <Sparkles size={16} className="shrink-0 text-blue-400" />
              <p className="font-semibold text-white">Ask AI Tutor</p>
              <span className="truncate rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] text-blue-200" title={ctx.text}>{ctx.label}</span>
              <div className="ml-auto flex items-center gap-1">
                {tutorMsgs.length > 0 && (
                  <button onClick={() => { setTutorMsgs([]); setTutorError(""); }}
                    className="rounded-lg px-2 py-1 text-xs text-gray-400 hover:bg-white/5 hover:text-white">Clear</button>
                )}
                <button onClick={() => setTutorOpen(false)} aria-label="Minimize Ask AI Tutor"
                  className="grid h-7 w-7 place-items-center rounded-lg text-gray-400 hover:bg-white/5 hover:text-white"><Minus size={16} /></button>
              </div>
            </div>

            {/* Q&A feed */}
            <div ref={tutorFeedRef} className="max-h-[320px] space-y-3 overflow-y-auto px-4 py-3">
              {tutorMsgs.length === 0 && (
                <div>
                  <p className="text-sm text-gray-400">Ask anything about what you’re watching</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {["คำศัพท์นี้แปลว่าอะไร?", "ขอคำพูดที่ดูเป็นธรรมชาติขึ้น", "ใช้คำอื่นแทนได้มั้ย?"].map((q) => (
                      <button key={q} onClick={() => askTutor(q)}
                        className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-gray-200 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-white">
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {tutorMsgs.map((m, i) => (
                <div key={i} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] px-3.5 py-2 text-sm text-white">{m.text}</div>
                  ) : (
                    <div className="w-full max-w-[95%]">
                      <div className="whitespace-pre-line rounded-2xl border border-white/10 bg-[#131722] px-3.5 py-2.5 text-sm leading-relaxed text-gray-100">{m.text}</div>
                      {m.alternatives && m.alternatives.length > 0 && (
                        <div className="mt-2 space-y-1.5">
                          {m.alternatives.map((alt, j) => (
                            <div key={j} className="flex items-start gap-2 rounded-xl border border-indigo-400/20 bg-indigo-500/10 px-3 py-2">
                              <div className="min-w-0 flex-1">
                                <p className="text-sm text-blue-100">{alt.en}</p>
                                {alt.th && <p className="mt-0.5 text-xs text-amber-200">{alt.th}</p>}
                              </div>
                              <button aria-label={`Listen to: ${alt.en}`} onClick={() => speak(alt.en)}
                                className="mt-0.5 shrink-0 text-gray-400 hover:text-white"><Volume2 size={15} /></button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {tutorBusy && <p className="text-sm text-gray-500">AI Tutor Thinking…</p>}
              {tutorError && <p role="alert" className="text-sm text-red-400">{tutorError}</p>}
            </div>

            {/* Input bar */}
            <div className="flex items-center gap-2 border-t border-white/10 p-3">
              <input ref={tutorInputRef} value={tutorInput} onChange={(e) => setTutorInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && askTutor()}
                placeholder="Chat here..."
                className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0B0E14]/60 px-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-indigo-500" />
              <button onClick={() => askTutor()} disabled={tutorBusy || !tutorInput.trim()} aria-label="Send question"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] text-white shadow-lg shadow-indigo-500/30 hover:brightness-110 disabled:opacity-40">
                <Send size={17} />
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}