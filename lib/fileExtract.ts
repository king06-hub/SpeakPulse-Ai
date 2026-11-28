/**
 * Browser-side file processing for Presentation Studio uploads.
 *
 * Everything heavy happens in the user's browser, so `/api/chat` only receives small JSON
 * (extracted text + a few compressed JPEG slide thumbnails) and never a raw 25 MB file.
 * That keeps every request well below the ~4.5 MB body limit of Next.js / Vercel serverless functions.
 *
 * IMPORTANT: this module must stay free of top-level browser-only imports.
 * `pdfjs-dist` is loaded with a dynamic `await import("pdfjs-dist")` inside the functions below, which only run in
 * event handlers, so `next build` / server rendering never evaluates it (no "DOMMatrix is not defined" errors).
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export type SlideText = { n: number; text: string };
export type ProgressFn = (done: number, total: number) => void;

/** Longest PDF / PPTX / DOCX / TXT / MD file we accept (it is processed in the browser, not uploaded). */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/* ============================== PDF (pdfjs-dist) ============================== */

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

/** Loads pdfjs-dist lazily, in the browser only, and points it at the matching worker on the unpkg CDN. */
async function loadPdfJs(): Promise<PdfJs> {
  if (typeof window === "undefined") throw new Error("PDF processing only runs in the browser");
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import("pdfjs-dist");
      const major = parseInt(String(pdfjs.version).split(".")[0], 10);
      // pdf.js 4+ ships an ES-module worker (.mjs); older versions ship .js
      pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.${major >= 4 ? "mjs" : "js"}`;
      return pdfjs;
    })();
    pdfjsPromise.catch(() => { pdfjsPromise = null; }); // allow a retry after a failed load
  }
  return pdfjsPromise;
}

/** Friendly Thai message for the errors pdf.js can throw. */
function pdfError(e: unknown): Error {
  const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
  if (name === "PasswordException") return new Error("ไฟล์ PDF นี้มีรหัสผ่านป้องกัน กรุณาเอารหัสผ่านออกก่อนอัปโหลด");
  if (name === "InvalidPDFException" || name === "FormatError") return new Error("ไฟล์ PDF เสียหายหรืออ่านไม่ได้ ลองบันทึกหรือส่งออกใหม่แล้วอัปโหลดอีกครั้ง");
  if (e instanceof Error && /fetch|network|worker|import/i.test(e.message)) {
    return new Error("โหลดตัวอ่าน PDF ไม่สำเร็จ (ต้องต่อเน็ตเพื่อโหลดจาก unpkg.com) กรุณาลองใหม่อีกครั้ง");
  }
  return new Error("อ่านไฟล์ PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
}

async function openPdf(file: File): Promise<{ pdf: PDFDocumentProxy; close: () => void }> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  const pdf = await task.promise;
  // Destroying the loading task frees the document and its worker memory.
  return { pdf, close: () => { void task.destroy().catch(() => undefined); } };
}

/** Clean text of one PDF page. */
async function pdfPageText(page: PDFPageProxy): Promise<string> {
  const content = await page.getTextContent();
  let out = "";
  for (const item of content.items) {
    if ("str" in item) out += item.str + (item.hasEOL ? "\n" : " ");
  }
  return out.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Document -> Slides + Pitch: page-by-page text of the first pages of a PDF
 * (at most `maxPages` pages and `maxChars` characters), so only light text is sent to the API.
 */
export async function extractPdfText(
  file: File,
  opts: { maxPages?: number; maxChars?: number; onProgress?: ProgressFn } = {}
): Promise<{ text: string; pagesRead: number; totalPages: number }> {
  const { maxPages = 25, maxChars = 18000, onProgress } = opts;
  // Open first, so the `try` below always has a real document and `finally` can always close it.
  let doc: { pdf: PDFDocumentProxy; close: () => void };
  try {
    doc = await openPdf(file);
  } catch (e) {
    throw pdfError(e);
  }
  const pdf = doc.pdf;
  try {
    const totalPages = pdf.numPages;
    const limit = Math.min(totalPages, maxPages);
    let text = "";
    let pagesRead = 0;
    for (let i = 1; i <= limit; i++) {
      const page = await pdf.getPage(i);
      const t = await pdfPageText(page);
      page.cleanup();
      pagesRead = i;
      onProgress?.(i, limit);
      if (t) text += `${text ? "\n\n" : ""}--- Page ${i} ---\n${t}`;
      if (text.length >= maxChars) break;
    }
    return { text: text.slice(0, maxChars), pagesRead, totalPages };
  } catch (e) {
    throw pdfError(e);
  } finally {
    doc.close();
  }
}

/** Renders one page to a compressed JPEG data URL on an offscreen canvas. */
async function renderPdfPageJpeg(page: PDFPageProxy, maxSide: number, quality: number): Promise<string> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(1, maxSide / Math.max(base.width, base.height)); // scale 1.0 at most
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas } as Parameters<PDFPageProxy["render"]>[0]).promise;
  const url = canvas.toDataURL("image/jpeg", quality);
  canvas.width = 0; canvas.height = 0; // free the bitmap right away
  return url;
}

/**
 * Slides -> Speaking Guide: each page's text AND a small JPEG thumbnail (at most `maxSlides` pages).
 * The thumbnails are shrunk step by step until their combined size fits `budgetChars` (base64 characters),
 * so the request stays far below the API body limit even for a 25 MB PDF.
 */
export async function extractPdfSlides(
  file: File,
  opts: { maxSlides?: number; budgetChars?: number; onProgress?: ProgressFn } = {}
): Promise<{ slides: SlideText[]; images: string[]; pagesRead: number; totalPages: number }> {
  const { maxSlides = 12, budgetChars = 2_800_000, onProgress } = opts;
  const levels = [
    { maxSide: 1100, quality: 0.65 },
    { maxSide: 900, quality: 0.55 },
    { maxSide: 720, quality: 0.5 },
  ];
  // Open first, so the `try` below always has a real document and `finally` can always close it.
  let doc: { pdf: PDFDocumentProxy; close: () => void };
  try {
    doc = await openPdf(file);
  } catch (e) {
    throw pdfError(e);
  }
  const pdf = doc.pdf;
  try {
    const totalPages = pdf.numPages;
    const count = Math.min(totalPages, maxSlides);

    const slides: SlideText[] = [];
    for (let i = 1; i <= count; i++) {
      const page = await pdf.getPage(i);
      slides.push({ n: i, text: (await pdfPageText(page)).slice(0, 1500) });
      page.cleanup();
    }

    let images: string[] = [];
    for (let l = 0; l < levels.length; l++) {
      images = [];
      let total = 0;
      for (let i = 1; i <= count; i++) {
        const page = await pdf.getPage(i);
        const url = await renderPdfPageJpeg(page, levels[l].maxSide, levels[l].quality);
        page.cleanup();
        images.push(url);
        total += url.length;
        onProgress?.(i, count);
      }
      if (total <= budgetChars || l === levels.length - 1) break;
    }
    return { slides, images, pagesRead: count, totalPages };
  } catch (e) {
    throw pdfError(e);
  } finally {
    doc.close();
  }
}

/* ======================== DOCX / PPTX (browser ZIP reader) ======================== */
// A .docx / .pptx is a ZIP of XML files. We read the ZIP directory ourselves and inflate only the entries we need
// with the browser's built-in DecompressionStream (no extra libraries).

const MAX_ENTRY_BYTES = 40 * 1024 * 1024; // guard against zip bombs

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("เบราว์เซอร์นี้อ่านไฟล์ DOCX / PPTX ไม่ได้ กรุณาอัปเดตเบราว์เซอร์ หรืออัปโหลดเป็น PDF แทน");
  }
  const copy = data.slice(); // standalone ArrayBuffer for the Blob
  const stream = new Blob([copy.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  if (out.length > MAX_ENTRY_BYTES) throw new Error("ไฟล์ใหญ่ผิดปกติ");
  return out;
}

/** name -> lazy reader for every entry of a ZIP file. */
function readZip(buf: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder("utf-8");
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("ไฟล์นี้ไม่ใช่ไฟล์ Office ที่ถูกต้อง");

  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = new Map<string, () => Promise<Uint8Array>>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || localOffset + 30 > buf.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, async () => {
      if (method === 0) return raw.slice();
      if (method === 8) return inflateRaw(raw);
      throw new Error("รูปแบบการบีบอัดของไฟล์ไม่รองรับ");
    });
  }
  return entries;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m: string, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m: string, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

/** Plain text of a Word (.docx) document, one paragraph per line. */
export async function extractDocxText(file: File): Promise<string> {
  const zip = readZip(new Uint8Array(await file.arrayBuffer()));
  const entry = zip.get("word/document.xml");
  if (!entry) throw new Error("ไฟล์นี้ไม่ใช่ .docx ที่ถูกต้อง");
  const xml = new TextDecoder("utf-8").decode(await entry());
  const text = decodeXml(
    xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, "")
  );
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Slide-by-slide text of a PowerPoint (.pptx): the first line of each slide is its title. */
export async function extractPptxSlides(file: File): Promise<SlideText[]> {
  const zip = readZip(new Uint8Array(await file.arrayBuffer()));
  const names = Array.from(zip.keys())
    .map((name) => ({ name, m: /^ppt\/slides\/slide(\d+)\.xml$/.exec(name) }))
    .filter((x): x is { name: string; m: RegExpExecArray } => x.m !== null)
    .map((x) => ({ name: x.name, n: parseInt(x.m[1], 10) }))
    .sort((a, b) => a.n - b.n);
  if (names.length === 0) throw new Error("ไม่พบสไลด์ในไฟล์ .pptx นี้");

  const dec = new TextDecoder("utf-8");
  const out: SlideText[] = [];
  for (let i = 0; i < names.length; i++) {
    const xml = dec.decode(await zip.get(names[i].name)!());
    const paragraphs = xml
      .split("</a:p>")
      .map((para: string) => {
        const runs = Array.from(para.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m: RegExpMatchArray) => decodeXml(m[1]));
        return runs.join("").replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    out.push({ n: i + 1, text: paragraphs.join("\n").slice(0, 1500) });
  }
  return out;
}

/* ============================== Slide images ============================== */

function loadImage(file: File): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(url) });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`เปิดรูป “${file.name}” ไม่ได้ ไฟล์อาจเสียหาย`)); };
    img.src = url;
  });
}

/**
 * Re-encodes slide images as JPEG data URLs, shrinking them step by step until the total fits `budgetChars`.
 * The same data URLs are shown in the Slide Viewer and sent to Gemini.
 */
export async function compressSlideImages(files: File[], budgetChars = 2_800_000): Promise<string[]> {
  const levels = [
    { maxSide: 1280, quality: 0.8 },
    { maxSide: 1000, quality: 0.65 },
    { maxSide: 800, quality: 0.5 },
  ];
  const loaded = await Promise.all(files.map(loadImage));
  try {
    for (let l = 0; l < levels.length; l++) {
      const urls = loaded.map(({ img }) => {
        const scale = Math.min(1, levels[l].maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas unavailable");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", levels[l].quality);
      });
      if (urls.reduce((n, u) => n + u.length, 0) <= budgetChars || l === levels.length - 1) {
        if (urls.reduce((n, u) => n + u.length, 0) > budgetChars) throw new Error("รูปสไลด์รวมกันใหญ่เกินไป ลองลดจำนวนรูป");
        return urls;
      }
    }
    return [];
  } finally {
    loaded.forEach((x) => x.revoke());
  }
}