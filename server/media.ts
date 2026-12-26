import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { createScheduler, createWorker, type Scheduler } from "tesseract.js";
import type { Asset, Word } from "../src/plan";

export const run = promisify(execFile);
const require = createRequire(import.meta.url);
export const DATA = path.resolve(process.env.DATA_DIR ?? "data");
export const abs = (rel: string) => path.join(DATA, rel);

let pool: Promise<Scheduler> | null = null;
const ocrPool = () => (pool ??= (async () => {
  const s = createScheduler();
  const langPath = path.join(path.dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
  const workers = await Promise.all(Array.from({ length: Number(process.env.OCR_WORKERS ?? 3) }, () => createWorker("eng", 1, { langPath, cacheMethod: "none" })));
  workers.forEach((w) => s.addWorker(w));
  return s;
})());
export const closeOcr = async () => { if (pool) await (await pool).terminate(); pool = null; };

/** Words with boxes in 0..1 coordinates of the given image. */
export async function ocr(png: Buffer): Promise<Word[]> {
  const { width = 1, height = 1 } = await sharp(png).metadata();
  const s = await ocrPool();
  const { data } = await s.addJob("recognize", png, {}, { blocks: true, text: false });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
    .filter((w) => w.confidence > 35 && /[\p{L}\p{N}]/u.test(w.text))
    .map((w) => ({
      text: w.text, conf: Math.round(w.confidence),
      x: w.bbox.x0 / width, y: w.bbox.y0 / height, w: (w.bbox.x1 - w.bbox.x0) / width, h: (w.bbox.y1 - w.bbox.y0) / height,
    }));
}

/** One frame of a recording, as displayed (rotation applied). */
export async function frameAt(file: string, seconds: number): Promise<Buffer> {
  const { stdout } = await run("ffmpeg", ["-loglevel", "error", "-ss", Math.max(0, seconds).toFixed(4), "-i", file, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], { encoding: "buffer", maxBuffer: 1 << 28 });
  if (!stdout.length) throw new Error("The recording has no frame at " + seconds.toFixed(2) + "s");
  return stdout;
}

/** Lowest wide block of saturated colour: usually the primary button. A starting point the user can move. */
async function suggestTap(png: Buffer) {
  const w = 54;
  const { data, info } = await sharp(png).removeAlpha().resize({ width: w }).raw().toBuffer({ resolveWithObject: true });
  const h = info.height, seen = new Uint8Array(w * h);
  const px = (i: number) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  let best: { x: number; y: number; colour: string } | null = null, bestScore = 0;
  for (let i = 0; i < w * h; i++) {
    const c = px(i);
    if (seen[i] || Math.max(...c) - Math.min(...c) < 90) continue;
    const q = [i]; seen[i] = 1;
    let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
    while (q.length) {
      const j = q.pop()!, x = j % w, y = (j / w) | 0; n++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) {
        if (k < 0 || k >= w * h || seen[k]) continue;
        const d = px(k);
        if (Math.abs(d[0] - c[0]) + Math.abs(d[1] - c[1]) + Math.abs(d[2] - c[2]) < 50) { seen[k] = 1; q.push(k); }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < w * 0.25 || bh < 3 || bh > h * 0.14 || n < bw * bh * 0.55) continue;
    const score = bw * (0.5 + y0 / h);
    if (score > bestScore) { bestScore = score; best = { x: (x0 + bw / 2) / w, y: (y0 + bh / 2) / h, colour: "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("") }; }
  }
  return best;
}

const PRIVATE: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+\.\w{2,}/, "an email address"],
  [/(?:\+?\d[\s().-]?){10,14}/, "a phone or card number"],
];

/** Files are named by content hash: write once, atomically, and never touch one a render may be reading. */
export async function once(rel: string, write: (tmp: string) => Promise<unknown>) {
  if (await stat(abs(rel)).catch(() => null)) return;
  await mkdir(path.dirname(abs(rel)), { recursive: true });
  const ext = path.extname(rel), tmp = abs(rel.slice(0, -ext.length) + `.${process.pid}-${Date.now()}.tmp${ext}`);
  await write(tmp);
  await rename(tmp, abs(rel));
}

export const hashFile = async (file: string) => createHash("sha256").update(await readFile(file)).digest("hex");

export class Tampered extends Error {}
/** Refuses to continue if an upload, or the copy the renderer shows, changed since it was ingested. */
export async function verifyAssets(list: Asset[]) {
  for (const a of list) {
    if ((await hashFile(abs(a.original))) !== a.sha256 || (await hashFile(abs(a.master))) !== a.masterSha)
      throw new Tampered(`${a.name} changed on disk after it was uploaded. Upload it again.`);
  }
}

export class BadInput extends Error {}
/** A video that isn't on this server (any more). */
export class Gone extends BadInput {}

export async function ingest(tmp: string, name: string, mime: string): Promise<Asset> {
  const buf = await readFile(tmp);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const id = "a" + sha256.slice(0, 10);
  await mkdir(abs("assets"), { recursive: true });
  const kind = mime.startsWith("video/") ? "video" : "image";
  const ext = (path.extname(name).toLowerCase().match(/^\.[a-z0-9]{1,5}$/) ?? [kind === "video" ? ".mp4" : ".png"])[0];
  const original = `assets/${id}-original${ext}`;
  await once(original, (t) => copyFile(tmp, t));
  const warnings: string[] = [];
  let master: string, still: Buffer, duration: number | null = null;

  if (kind === "image") {
    try {
      still = await sharp(buf).rotate().flatten({ background: "#fff" }).png().toBuffer();
    } catch {
      throw new BadInput(`${name}: this image format can't be read. Upload PNG, JPG or WebP.`);
    }
    master = `assets/${id}.png`;
    await once(master, (t) => sharp(still).toFile(t));
  } else {
    let probe: any;
    try {
      const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=color_transfer:format=duration", "-of", "json", abs(original)]);
      probe = JSON.parse(stdout);
    } catch { throw new BadInput(`${name}: this recording can't be read. Upload MP4, MOV or WebM.`); }
    if (!probe.streams?.length) throw new BadInput(`${name}: there is no video in this file.`);
    if (/smpte2084|arib/.test(probe.streams[0].color_transfer ?? "")) warnings.push("HDR recording: colours can shift. Record in SDR for an exact match.");
    master = `assets/${id}.mp4`;
    // Phone recordings have a variable frame rate; a constant one keeps render and QA on the same frame.
    await once(master, (t) => run("ffmpeg", ["-y", "-loglevel", "error", "-t", "60", "-i", abs(original), "-an", "-vf", "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-g", "15", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", t]));
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", abs(master)]);
    duration = Number(stdout);
    still = await frameAt(abs(master), 0);
  }
  const { width = 0, height = 0 } = await sharp(still).metadata();
  if (Math.min(width, height) < 200) throw new BadInput(`${name}: ${width}×${height} is too small to stay legible in the ad.`);
  if (width < 700) warnings.push(`Only ${width}px wide. Small text may look soft in the close-up.`);
  if (width > height) warnings.push("Landscape screen: it will look small in a vertical ad.");
  const thumb = `assets/${id}-thumb.jpg`;
  await once(thumb, (t) => sharp(still).resize({ width: 420 }).jpeg({ quality: 84 }).toFile(t));
  const words = await ocr(still);
  const text = words.map((w) => w.text).join(" ");
  for (const [re, what] of PRIVATE) if (re.test(text)) warnings.push(`The screen may show ${what}. Check it before publishing.`);
  const button = await suggestTap(still);
  const masterSha = await hashFile(abs(master));
  return { id, name, kind, original, sha256, masterSha, accent: button?.colour ?? null, master, thumb, width, height, duration, bytes: buf.length, words, suggestedTap: button && { x: button.x, y: button.y }, warnings };
}
