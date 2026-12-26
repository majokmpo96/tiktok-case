/**
 * Realistic hands for the everyday template, made with a Gemini image model.
 * The model is asked for hands holding a phone whose screen is plain green. It never sees or draws the app:
 * code finds the green screen and the locked layer puts the real UI there. A photo whose green screen can't be
 * found as a clean, upright rectangle is thrown away, so a tilted or covered phone never reaches a video.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { H, W, type Plan, type Skin } from "../src/plan";
import { abs, once } from "./media";

export const geminiKey = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const MODELS = process.env.GEMINI_IMAGE_MODEL ? [process.env.GEMINI_IMAGE_MODEL] : ["gemini-3.1-flash-image-preview", "gemini-2.5-flash-image"];
const ENDPOINT = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
export class PhotoFailed extends Error {}

const SKIN_WORDS: Record<Skin, string> = { light: "light", medium: "medium", tan: "tan, olive", deep: "deep brown" };
export const SETTINGS = [
  "on a city bus by the window, soft morning light",
  "at a café table next to a cup of coffee, warm daylight",
  "on a living-room couch in the evening, warm lamp light",
  "on a sunny street, walking, shallow depth of field",
  "at a kitchen counter, bright natural light",
  "in bed at night, cozy, light from a bedside lamp",
];

export function prompt(skin: Skin, setting: string, caption: string) {
  return [
    `Photorealistic vertical smartphone photo, shot from the person's point of view: a person's hands with ${SKIN_WORDS[skin]} skin hold a modern smartphone upright in front of them, ${setting}.`,
    caption ? `The moment: ${caption}.` : "",
    "The phone faces the camera straight on, not tilted, filling about half the height of the frame, centred.",
    "The phone's screen is completely blank, solid pure chroma-key green #00FF00, evenly lit, no reflections, no glare, no icons, no text, no notch content.",
    "Fingers wrap around the sides and back of the phone only; no finger or thumb covers any part of the green screen.",
    "No faces, no logos, no text anywhere in the image. Natural skin texture, realistic lighting, 9:16.",
  ].filter(Boolean).join(" ");
}

async function callGemini(text: string, signal: AbortSignal): Promise<Buffer> {
  let last = "";
  for (const model of MODELS) {
    const r = await fetch(`${ENDPOINT}/v1beta/models/${model}:generateContent`, {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } } }),
    });
    if (r.status === 404) { last = `Model ${model} isn't available`; continue; }
    if (r.status === 400 || r.status === 401 || r.status === 403) {
      const body = await r.text();
      if (/API key|PERMISSION|UNAUTHENTICATED/i.test(body)) throw new PhotoFailed("The Gemini API key was rejected. Check GEMINI_API_KEY.");
      throw new PhotoFailed("Gemini refused the request.");
    }
    if (r.status === 429) throw new PhotoFailed("The Gemini rate limit or quota was reached.");
    if (!r.ok) throw new PhotoFailed(`Gemini answered ${r.status}.`);
    const body: any = await r.json();
    const part = body.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
    if (!part) throw new PhotoFailed("Gemini returned no image.");
    return Buffer.from(part.inlineData.data, "base64");
  }
  throw new PhotoFailed(`${last}. Set GEMINI_IMAGE_MODEL to an image model your key can use.`);
}

/** Finds the green screen. Returns null unless it is one clean, upright, phone-shaped rectangle. */
export function findScreen(px: Buffer, w: number, h: number) {
  const green = (i: number) => { const r = px[i], g = px[i + 1], b = px[i + 2]; return g > 120 && g > r * 1.5 && g > b * 1.5; };
  const rows = new Array(h).fill(0), cols = new Array(w).fill(0);
  let total = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (green((y * w + x) * 3)) { rows[y]++; cols[x]++; total++; }
  const span = (a: number[], min: number) => { const i = a.findIndex((n) => n >= min), j = a.length - 1 - [...a].reverse().findIndex((n) => n >= min); return i < 0 ? null : [i, j] as const; };
  const ys = span(rows, 40), xs = span(cols, 60);
  if (!ys || !xs) return null;
  const box = { x: xs[0], y: ys[0], w: xs[1] - xs[0] + 1, h: ys[1] - ys[0] + 1 };
  let inside = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) if (green((y * w + x) * 3)) inside++;
  const fill = inside / (box.w * box.h), ratio = box.h / box.w;
  const ok = fill > 0.86 && inside / total > 0.9 && box.w >= 360 && box.h >= 640 && ratio > 1.5 && ratio < 2.4 && box.x > 8 && box.y > 8 && box.x + box.w < w - 8 && box.y + box.h < h - 8;
  return ok ? { ...box, fill } : null;
}

/** Green light spilling onto fingers next to the screen is turned grey. */
function despill(px: Buffer, w: number, h: number, box: { x: number; y: number; w: number; h: number }) {
  const m = 30;
  for (let y = Math.max(0, box.y - m); y < Math.min(h, box.y + box.h + m); y++)
    for (let x = Math.max(0, box.x - m); x < Math.min(w, box.x + box.w + m); x++) {
      const i = (y * w + x) * 3, top = Math.max(px[i], px[i + 2]);
      if (px[i + 1] > top) px[i + 1] = top;
    }
}

export type ScenePhoto = Plan["photos"][number];

/** One photo. Same prompt, same photo: results are kept, so asking again costs nothing. */
export async function makePhoto(skin: Skin, setting: string, caption: string, signal: AbortSignal): Promise<ScenePhoto> {
  const text = prompt(skin, setting, caption);
  const id = createHash("sha256").update(MODELS[0] + text).digest("hex").slice(0, 20);
  const file = `photos/${id}.jpg`, meta = `photos/${id}.json`;
  try { return JSON.parse(await readFile(abs(meta), "utf8")); } catch { /* not made yet */ }
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callGemini(text + (attempt ? " The phone must be perfectly upright and facing the camera." : ""), signal);
    // Whatever size comes back, it is cropped to fill 1080 × 1920.
    const { data } = await sharp(raw).rotate().resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const box = findScreen(data, W, H);
    if (!box) continue;
    despill(data, W, H, box);
    const screen = { x: box.x, y: box.y, w: box.w, h: box.h };
    await once(file, (tmp) => sharp(data, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 88 }).toFile(tmp));
    await writeFile(abs(meta), JSON.stringify({ file, screen }));
    return { file, screen };
  }
  throw new PhotoFailed("Gemini's photos didn't show a clean, upright phone screen.");
}

/** A photo for each step and one for the reward, made side by side. */
export async function photosFor(plan: Plan, onDone: (n: number, of: number) => void): Promise<ScenePhoto[]> {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 180_000);
  const jobs = [...plan.steps.map((s) => s.caption), plan.reward.text];
  let done = 0;
  try {
    return await Promise.all(jobs.map(async (caption, i) => {
      const p = await makePhoto(plan.skin, SETTINGS[i % SETTINGS.length], caption, ctrl.signal);
      onDone(++done, jobs.length);
      return p;
    }));
  } catch (e) {
    ctrl.abort();
    if (e instanceof PhotoFailed) throw e;
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw new PhotoFailed("Gemini took too long.");
    throw new PhotoFailed("Gemini couldn't be reached. Check the server's network access.");
  } finally { clearTimeout(timer); }
}
