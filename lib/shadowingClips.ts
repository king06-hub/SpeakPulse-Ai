export type ClipSource = "Movie" | "Series" | "Interview" | "Speech";
export type ClipCategory = "Movies" | "Interviews" | "TED & Speeches" | "Daily Life";

export interface ShadowingClip {
  id: string;
  title: string;
  source: ClipSource;
  category: ClipCategory;
  /** 11-character YouTube video ID. */
  youtubeId: string;
  /** Seconds from the start of the video. */
  startTime: number;
  endTime: number;
  /** The exact English sentence spoken in the clip. */
  transcript: string;
  thaiTranslation: string;
  /** Linking sounds, reductions and word stress to listen for. */
  pronunciationTips: string[];
  /**
   * `true` (default): startTime was read from a published, time-stamped transcript.
   * `false`: startTime/endTime are estimated, so the UI tells the learner to trim them with the ± buttons.
   * endTime is always a short buffer after the sentence; trim it with the ± buttons if the last word is cut off.
   */
  timingVerified?: boolean;
}

export const CLIP_CATEGORIES: ClipCategory[] = ["Movies", "Interviews", "TED & Speeches", "Daily Life"];

const JOBS = "UF8uR6Z6KLc"; // Steve Jobs, 2005 Stanford Commencement Address

/**
 * Start times come from the Rev time-stamped transcript of the Stanford upload (the start of each paragraph,
 * to the second). End times are the sentence length at Jobs' speaking pace plus a small buffer.
 *
 * To add more clips: open the "Custom YouTube Link" tab, pick the line you want, press "Copy as clip code"
 * and paste the result here. Movie/series clips from studio channels often block embedding, so check
 * that a clip actually plays in the player before adding it.
 */
export const SHADOWING_CLIPS: ShadowingClip[] = [
  {
    id: "jobs-second-story",
    title: "Steve Jobs: My second story",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 338,
    endTime: 342.5,
    transcript: "My second story is about love and loss.",
    thaiTranslation: "เรื่องที่สองของผมเกี่ยวกับความรักและการสูญเสีย",
    pronunciationTips: [
      "“story is” เชื่อมเสียง: stor-y-iz (ไม่เว้นระหว่างคำ)",
      "“about love” เสียง t ท้าย about เบามาก เกือบเป็น a-bou(t)-love",
      "“love and loss” คำว่า and ลดเสียงเป็น /ən/ หรือ ’n’ → love-n-loss",
    ],
  },
  {
    id: "jobs-fired",
    title: "Steve Jobs: Out at thirty",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 388.7,
    endTime: 393.8,
    transcript: "So at 30, I was out and very publicly out.",
    thaiTranslation: "ตอนอายุ 30 ผมถูกให้ออก และออกแบบที่ทั้งโลกเห็น",
    pronunciationTips: [
      "“at thirty” เชื่อมเสียง t เข้ากับ th: a-t-thirty ลิ้นแตะฟันบนค้างไว้",
      "“was out” เชื่อมเป็น wa-zout และ “out and” เป็น ou-tand",
      "“publicly” ลงน้ำหนักพยางค์แรก PUB-lik-ly (ไม่ใช่ pub-lick-ly)",
    ],
  },
  {
    id: "jobs-change-agent",
    title: "Steve Jobs: Life’s change agent",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 734.3,
    endTime: 741.8,
    transcript: "It's life's change agent. It clears out the old to make way for the new.",
    thaiTranslation: "มันคือตัวขับเคลื่อนการเปลี่ยนแปลงของชีวิต มันกวาดของเก่าออกไปเพื่อเปิดทางให้ของใหม่",
    pronunciationTips: [
      "“change agent” เชื่อมเป็น chane-jay-jent (เสียง j ของ change ไหลไปหา agent)",
      "“clears out” เชื่อมเป็น clear-zout",
      "“out the” เสียง t เบาแล้วต่อ th: ou(t)-the, “to” ลดเป็น /tə/",
      "น้ำหนักเสียงหนักที่ CHANGE, OLD และ NEW",
    ],
  },
  {
    id: "jobs-mid-seventies",
    title: "Steve Jobs: The Whole Earth Catalog",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 832.5,
    endTime: 838,
    transcript: "It was the mid 1970s, and I was your age.",
    thaiTranslation: "ตอนนั้นเป็นช่วงกลางทศวรรษ 1970 และผมอายุเท่ากับพวกคุณ",
    pronunciationTips: [
      "“It was” ออกเสียงเร็วเป็น it-wuz",
      "“mid 1970s” อ่านว่า mid nineteen-seventies",
      "“and I” เชื่อมเป็น an-dai และ “your age” เชื่อมเป็น yur-rage",
    ],
  },
  {
    id: "jobs-diagnosed",
    title: "Steve Jobs: The diagnosis",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 611.9,
    endTime: 617.3,
    transcript: "About a year ago, I was diagnosed with cancer.",
    thaiTranslation: "เมื่อประมาณหนึ่งปีก่อน ผมได้รับการวินิจฉัยว่าเป็นมะเร็ง",
    pronunciationTips: [
      "“About a” เชื่อมเป็น a-bou-ta",
      "“diagnosed” ลงน้ำหนักที่พยางค์สาม dy-ag-NOZED (ลงท้ายเสียง z + d)",
      "“with cancer” เสียง th ท้าย with แตะลิ้นเบา ๆ แล้วต่อ k",
    ],
  },
  {
    id: "jobs-stay-hungry",
    title: "Steve Jobs: Stay hungry, stay foolish",
    source: "Speech",
    category: "TED & Speeches",
    youtubeId: JOBS,
    startTime: 857.5,
    endTime: 865,
    transcript: "Stay hungry, stay foolish. I've always wished that for myself.",
    thaiTranslation: "จงหิวกระหายอยู่เสมอ จงโง่เขลาอยู่เสมอ ผมปรารถนาแบบนั้นให้ตัวเองมาตลอด",
    timingVerified: false,
    pronunciationTips: [
      "ลงน้ำหนัก HUN-gry และ FOOL-ish ทั้งสองคำ จังหวะเท่ากันเหมือนท่องบทสวด",
      "“I've always” เชื่อมเป็น ai-vahl-wayz",
      "“wished that” เสียง sh+t ต่อเนื่อง wisht-that และ “for myself” ลดเป็น fər-my-SELF",
    ],
  },
];