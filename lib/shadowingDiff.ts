/** Word-by-word comparison between a target sentence and what the speech-to-text heard. Shared by the UI and the coach API. */

export type DiffStatus = "match" | "close" | "missed" | "extra";

export interface DiffToken {
  /** Target word as displayed (or the extra spoken word when status is "extra"). */
  text: string;
  status: DiffStatus;
  /** What was heard instead, for "close" and "missed" words. */
  heard?: string;
}

export interface DiffResult {
  tokens: DiffToken[];
  /** 0..100 */
  score: number;
  total: number;
  /** Target words that were not matched exactly (missed or mispronounced). */
  missedWords: string[];
}

interface Word { display: string; key: string }

const CLOSE_RATIO = 0.6;

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const below100 = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : ""));
const below1000 = (n: number) =>
  n < 100 ? below100(n) : ONES[Math.floor(n / 100)] + "hundred" + (n % 100 ? below100(n % 100) : "");

/** "30" and "thirty", "1970s" and "nineteenseventies" count as the same word (Whisper may write either). */
function numberKey(w: string): string | null {
  const m = /^(\d{1,4})(s?)$/.exec(w);
  if (!m) return null;
  const n = Number(m[1]);
  let words: string;
  if (m[1].length === 4 && n >= 1100 && n <= 2099) {
    const lo = n % 100;
    words = below100(Math.floor(n / 100)) + (lo === 0 ? "hundred" : lo < 10 ? "oh" + ONES[lo] : below100(lo));
  } else if (n < 1000) {
    words = below1000(n);
  } else {
    return null;
  }
  if (m[2]) words = words.endsWith("y") ? words.slice(0, -1) + "ies" : words + "s";
  return words;
}

const clean = (w: string) => {
  const c = w.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9']/g, "").replace(/^'+|'+$/g, "");
  return numberKey(c) ?? c;
};

function toWords(text: string): Word[] {
  return text
    .replace(/[-–—]/g, " ")
    .split(/\s+/)
    .map((display) => ({ display, key: clean(display) }))
    .filter((w) => w.key.length > 0);
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

type Op = "match" | "close" | "sub" | "del" | "ins";

export function diffWords(target: string, spoken: string): DiffResult {
  const t = toWords(target);
  const s = toWords(spoken);
  const n = t.length;
  const m = s.length;

  // cost[i][j] = cheapest alignment of the first i target words with the first j spoken words
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const op: Op[][] = Array.from({ length: n + 1 }, () => new Array<Op>(m + 1).fill("match"));
  for (let i = 1; i <= n; i++) { cost[i][0] = i; op[i][0] = "del"; }
  for (let j = 1; j <= m; j++) { cost[0][j] = j; op[0][j] = "ins"; }

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = similarity(t[i - 1].key, s[j - 1].key);
      const diagOp: Op = sim === 1 ? "match" : sim >= CLOSE_RATIO ? "close" : "sub";
      const diagCost = cost[i - 1][j - 1] + (diagOp === "match" ? 0 : diagOp === "close" ? 0.4 : 1);
      const delCost = cost[i - 1][j] + 1;
      const insCost = cost[i][j - 1] + 1;
      if (diagCost <= delCost && diagCost <= insCost) { cost[i][j] = diagCost; op[i][j] = diagOp; }
      else if (delCost <= insCost) { cost[i][j] = delCost; op[i][j] = "del"; }
      else { cost[i][j] = insCost; op[i][j] = "ins"; }
    }
  }

  const tokens: DiffToken[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const o = op[i][j];
    if (o === "match") { tokens.push({ text: t[i - 1].display, status: "match" }); i--; j--; }
    else if (o === "close") { tokens.push({ text: t[i - 1].display, status: "close", heard: s[j - 1].display }); i--; j--; }
    else if (o === "sub") { tokens.push({ text: t[i - 1].display, status: "missed", heard: s[j - 1].display }); i--; j--; }
    else if (o === "del") { tokens.push({ text: t[i - 1].display, status: "missed" }); i--; }
    else { tokens.push({ text: s[j - 1].display, status: "extra" }); j--; }
  }
  tokens.reverse();

  const matched = tokens.filter((x) => x.status === "match").length;
  const close = tokens.filter((x) => x.status === "close").length;
  const extra = tokens.filter((x) => x.status === "extra").length;
  const score = n === 0 ? 0 : Math.max(0, Math.min(100, Math.round(((matched + 0.5 * close - 0.25 * extra) / n) * 100)));
  const missedWords = tokens.filter((x) => x.status === "missed" || x.status === "close").map((x) => x.text.replace(/^[^\w']+|[^\w']+$/g, ""));

  return { tokens, score, total: n, missedWords };
}