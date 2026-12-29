import path from "node:path";
/**
 * Realistic hands for the everyday template, made with a Gemini image model.
 * The model is asked for hands holding a phone whose screen is plain green. It never sees or draws the app:
 * code finds the green screen and the locked layer puts the real UI there. A photo whose green screen can't be
 * found as a clean, upright rectangle is thrown away, so a tilted or covered phone never reaches a video.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import { H, W, type Plan, type Skin } from "../src/plan";
import { abs, once } from "./media";
import { spendImage, spendVideo } from "./costs";

export const geminiKey = () => {
  const g = process.env.GEMINI_API_KEY?.trim() ?? "";
  const k = process.env.GOOGLE_API_KEY?.trim() ?? "";
  if (k.length >= 25) return k;
  if (g.length >= 25) return g;
  return k || g || "";
};
const MODELS = process.env.GEMINI_IMAGE_MODEL ? [process.env.GEMINI_IMAGE_MODEL] : ["gemini-3.1-flash-image-preview", "gemini-2.5-flash-image"];
const ENDPOINT = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
export class PhotoFailed extends Error {}

let omniClient: GoogleGenAI | null = null;
let omniKeyUsed = "";
function getMediaBetaAi(): GoogleGenAI {
  const key = geminiKey();
  if (!key) throw new PhotoFailed("No Gemini API key configured on the server.");
  if (!omniClient || omniKeyUsed !== key) {
    omniKeyUsed = key;
    omniClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: { timeout: 300_000, headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return omniClient;
}

/** Generate a real live-action vertical video clip via gemini-omni-1.2-flash (optionally animating a start image). */
export async function generateOmniVideo(opts: {
  prompt: string;
  image?: { data: Buffer; mimeType: string };
  durationSeconds?: number;
  aspectRatio?: "9:16" | "16:9";
  resolution?: "360p" | "720p" | "1080p";
}): Promise<Buffer> {
  const ai = getMediaBetaAi();
  const dur = Math.max(3, Math.min(15, Math.round(opts.durationSeconds ?? 4)));
  const input = opts.image
    ? [
        { type: "image" as const, mime_type: opts.image.mimeType, data: opts.image.data.toString("base64") },
        { type: "text" as const, text: opts.prompt },
      ]
    : opts.prompt;
  const interaction = await ai.interactions.create(
    {
      model: "gemini-omni-1.2-flash",
      input,
      background: false,
      store: false,
      stream: false,
      response_format: {
        type: "video",
        aspect_ratio: opts.aspectRatio ?? "9:16",
        duration: `${dur}s` as any,
        resolution: opts.resolution ?? "720p",
      },
    },
    { timeout: 300_000 },
  );
  const videoPart = interaction.output_video;
  if (videoPart?.data || videoPart?.uri) spendVideo("Story clip", "gemini-omni-1.2-flash", dur);
  if (videoPart?.data) return Buffer.from(videoPart.data, "base64");
  if (videoPart?.uri) {
    const parsedUri = new URL(videoPart.uri);
    if (parsedUri.protocol !== "https:" || parsedUri.hostname !== "generativelanguage.googleapis.com") {
      throw new PhotoFailed(`Unexpected video output host: ${parsedUri.origin}`);
    }
    const upstream = await fetch(parsedUri, { headers: { "x-goog-api-key": geminiKey() } });
    if (!upstream.ok) throw new PhotoFailed(`Video download failed: HTTP ${upstream.status}`);
    return Buffer.from(await upstream.arrayBuffer());
  }
  throw new PhotoFailed(`No video output returned (status: ${interaction.status ?? "unknown"})`);
}

/** Generate natural single-speaker voiceover WAV via gemini-3.8-flash-tts (24kHz mono 16-bit WAV). */
export async function generateSpeech(opts: {
  text: string;
  voice: "Puck" | "Kore" | "Zephyr" | "Fenrir" | "Charon" | "Aoede";
  style: string;
  language?: string;
}): Promise<Buffer> {
  const ai = getMediaBetaAi();
  const interaction = await ai.interactions.create(
    {
      model: "gemini-3.8-flash-tts",
      input: [
        {
          type: "text",
          text: opts.text,
          annotations: [
            {
              type: "speech_metadata",
              style: opts.style,
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [
          {
            language: opts.language ?? "en-US",
            voice: opts.voice,
          },
        ],
      },
      store: false,
    } as any,
    { timeout: 120_000 },
  );
  const audio = interaction.output_audio;
  if (!audio?.data) throw new PhotoFailed(`No TTS audio returned (status: ${interaction.status ?? "unknown"})`);
  return Buffer.from(audio.data, "base64");
}

/** Generate instrumental background music via lyria-4 (MP3 or WAV). */
export async function generateMusic(opts: {
  prompt: string;
  mimeType?: "audio/mp3" | "audio/wav";
}): Promise<{ data: Buffer; mimeType: string }> {
  const ai = getMediaBetaAi();
  const interaction = await ai.interactions.create(
    {
      model: "lyria-4",
      input: opts.prompt,
      ...(opts.mimeType ? { response_format: { type: "audio", mime_type: opts.mimeType } } : {}),
      store: false,
    } as any,
    { timeout: 300_000 },
  );
  const audio = interaction.output_audio;
  if (!audio?.data) throw new PhotoFailed(`No music audio returned (status: ${interaction.status ?? "unknown"})`);
  return { data: Buffer.from(audio.data, "base64"), mimeType: audio.mime_type || opts.mimeType || "audio/mp3" };
}

const SKIN_WORDS: Record<Skin, string> = { light: "light", medium: "medium", tan: "tan, olive", deep: "deep brown" };
export const SETTINGS = [
  "on a city bus by the window, soft morning light",
  "at a café table next to a cup of coffee, warm daylight",
  "on a living-room couch in the evening, warm lamp light",
  "on a sunny street, walking, shallow depth of field",
  "at a kitchen counter, bright natural light",
  "in bed at night, cozy, light from a bedside lamp",
];

/** Where the story's photos are taken: the place the agent described for this app, in changing light; generic places only without one. */
const LIGHTS = ["soft daylight", "bright working light", "warm late-afternoon light", "cool morning light", "light from a nearby window", "evening light"];
export const settingsFor = (plan: Plan) => (plan.cast ? LIGHTS.map((l) => `in ${plan.cast!.place}, ${l}`) : SETTINGS);

/**
 * The only hands and phones the story uses: four fixed photos, one per skin tone, the same person in every scene.
 * Gemini changes only their background, to the app's world; the screen check then proves the green screen survived.
 */
export const HANDS: Record<Skin, string> = { deep: "hands-train.jpg", medium: "hands-park.jpg", tan: "hands-street.jpg", light: "hands-cafe.jpg" };
const HANDS_DIR = path.resolve("demo/hands");
/** A hands photo framed 9:16 with its phone stood upright, as JPEG for Gemini to edit. */
export async function handsBase(skin: Skin): Promise<Buffer> {
  const src = path.join(HANDS_DIR, HANDS[skin]);
  let data: Buffer = (await sharp(src).rotate().resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true })).data;
  const tilt = findScreen(data, W, H) ? 0 : tiltOf(data, W, H);
  if (tilt && Math.abs(tilt) >= 0.5) data = await upright(await sharp(data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), tilt);
  return sharp(data, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}
export function editPrompt(setting: string, caption: string) {
  return [
    `Edit this photo. Replace only the background behind the hands and the phone with a new, real place: ${setting}.`,
    caption ? `The moment: ${caption}.` : "",
    "Keep the hands, fingers, skin, nails, sleeves, jewellery and the phone exactly as they are: same position, size, angle and colours.",
    "Keep the phone's screen solid flat chroma-key green #00FF00, untouched, with nothing on it.",
    "Nothing else in the photo is bright green. No faces, no logos, no text anywhere.",
    "Photorealistic, the background slightly out of focus as a phone camera shows it, light that matches the hands.",
  ].filter(Boolean).join(" ");
}

export function prompt(skin: Skin, setting: string, caption: string) {
  return [
    `Photorealistic vertical smartphone photo, shot from the person's point of view: a person's hands with ${SKIN_WORDS[skin]} skin hold a modern smartphone upright in front of them, ${setting}.`,
    caption ? `The moment: ${caption}.` : "",
    "The phone faces the camera straight on, not tilted, filling about half the height of the frame, centred.",
    "The phone's screen is completely blank, solid pure chroma-key green #00FF00, evenly lit, no reflections, no glare, no icons, no text, no notch content.",
    "Nothing else in the photo is bright green.",
    "Fingers wrap around the sides and back of the phone only; no finger or thumb covers any part of the green screen.",
    "No faces, no logos, no text anywhere in the image. Natural skin texture, realistic lighting, 9:16.",
  ].filter(Boolean).join(" ");
}

/** Any 400/401/403/429/other answer from Google, in words a person can act on. */
export async function refusal(r: Response, what: string): Promise<never> {
  const body = await r.text().catch(() => "");
  if (/API key|PERMISSION|UNAUTHENTICATED/i.test(body)) throw new PhotoFailed("The Gemini API key was rejected. Check GEMINI_API_KEY.");
  // Google's own words (no key in them) say which quota: a "limit: 0" means the key has no free quota for this model.
  const why = (() => { try { return String(JSON.parse(body).error?.message ?? "").split("\n")[0].slice(0, 300); } catch { return ""; } })();
  // Google's spending cap answers with a link to its billing page, so it is named before the billing check below.
  if (/spend(ing)? cap/i.test(body)) throw new PhotoFailed(`${what} stopped: the Google project's monthly spending cap is reached. Raise it at aistudio.google.com/spend. (${why})`);
  if (r.status === 402) throw new PhotoFailed(`${what} stopped: Google says payment is required (402). Check billing and the spending cap for the key's project at aistudio.google.com/spend.`);
  if (r.status === 429) throw new PhotoFailed(/limit: 0|free_tier/i.test(body) ? `${what} has no free quota for this model: turn on billing for the key's Google project in Google AI Studio. (${why})` : `The ${what} rate limit or quota was reached. ${why}`);
  if (/billing|paid|FAILED_PRECONDITION/i.test(body)) throw new PhotoFailed(`${what} needs billing turned on for this Google AI key.${why ? ` (${why})` : ""}`);
  throw new PhotoFailed(`${what} refused the request (${r.status}).`);
}

export async function callGemini(text: string, signal: AbortSignal, aspectRatio = "9:16", image?: Buffer): Promise<Buffer> {
  let last = "";
  for (const model of MODELS) {
    const r = await fetch(`${ENDPOINT}/v1beta/models/${model}:generateContent`, {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify({ contents: [{ role: "user", parts: [...(image ? [{ inlineData: { mimeType: "image/jpeg", data: image.toString("base64") } }] : []), { text }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio } } }),
    });
    if (r.status === 404) { last = `Model ${model} isn't available`; continue; }
    // Quotas are per model: when one is used up, try the next before giving up.
    if (r.status === 429 && model !== MODELS[MODELS.length - 1]) { last = await refusal(r, "Gemini").catch((e: Error) => e.message); continue; }
    if (!r.ok) await refusal(r, "Gemini");
    const body: any = await r.json();
    const part = body.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
    if (!part) throw new PhotoFailed("Gemini returned no image.");
    spendImage("Photo", model);
    return Buffer.from(part.inlineData.data, "base64");
  }
  throw new PhotoFailed(`${last}. Set GEMINI_IMAGE_MODEL to an image model your key can use.`);
}

/**
 * Finds the green screen: the largest connected patch of chroma green, which must be one clean, upright, phone-shaped
 * rectangle that it fills. Other green things in the scene (a tool cabinet, a plant) are ignored unless they touch it.
 */
function greenPatch(px: Buffer, w: number, h: number) {
  const green = (i: number) => { const r = px[i], g = px[i + 1], b = px[i + 2]; return g > 120 && g > r * 1.5 && g > b * 1.5; };
  // A coarse grid of 8 px cells, each green when most of its pixels are.
  const C = 8, gw = Math.floor(w / C), gh = Math.floor(h / C), cell = new Uint8Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    let n = 0;
    for (let y = cy * C; y < cy * C + C; y += 2) for (let x = cx * C; x < cx * C + C; x += 2) if (green((y * w + x) * 3)) n++;
    if (n >= 10) cell[cy * gw + cx] = 1;
  }
  // The largest connected patch of green cells.
  const seen = new Int32Array(gw * gh).fill(-1);
  let best = { size: 0, x0: 0, y0: 0, x1: 0, y1: 0 };
  const stack: number[] = [];
  for (let start = 0; start < cell.length; start++) {
    if (!cell[start] || seen[start] >= 0) continue;
    const cur = { size: 0, x0: gw, y0: gh, x1: 0, y1: 0 };
    stack.push(start); seen[start] = start;
    while (stack.length) {
      const k = stack.pop()!, cx = k % gw, cy = (k - cx) / gw;
      cur.size++; cur.x0 = Math.min(cur.x0, cx); cur.x1 = Math.max(cur.x1, cx); cur.y0 = Math.min(cur.y0, cy); cur.y1 = Math.max(cur.y1, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, nk = ny * gw + nx;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && cell[nk] && seen[nk] < 0) { seen[nk] = start; stack.push(nk); }
      }
    }
    if (cur.size > best.size) best = cur;
  }
  if (!best.size) return null;
  const near = { x0: Math.max(0, (best.x0 - 1) * C), y0: Math.max(0, (best.y0 - 1) * C), x1: Math.min(w - 1, (best.x1 + 2) * C - 1), y1: Math.min(h - 1, (best.y1 + 2) * C - 1) };
  return near;
}

/** How far the phone leans, in degrees (positive: clockwise), from the shape of the largest green patch. */
export function tiltOf(px: Buffer, w: number, h: number): number | null {
  const near = greenPatch(px, w, h);
  if (!near) return null;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let y = near.y0; y <= near.y1; y += 2) for (let x = near.x0; x <= near.x1; x += 2) {
    const i = (y * w + x) * 3, r = px[i], g = px[i + 1], b = px[i + 2];
    if (!(g > 120 && g > r * 1.5 && g > b * 1.5)) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (n < 1000) return null;
  const mx = sx / n, my = sy / n, cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
  // The long axis of the patch, measured from vertical.
  const axis = 0.5 * Math.atan2(2 * cxy, cxx - cyy) * 180 / Math.PI;
  return axis > 0 ? axis - 90 : axis + 90;
}

/** The photo turned so its phone stands upright, zoomed just enough to leave no empty corners. Only the photo turns: the app's screen is placed after, untouched. */
export async function upright(raw: Buffer, deg: number): Promise<Buffer> {
  const t = (Math.abs(deg) * Math.PI) / 180, k = Math.max((W * Math.cos(t) + H * Math.sin(t)) / W, (W * Math.sin(t) + H * Math.cos(t)) / H);
  const turned = await sharp(raw).rotate(-deg, { background: "#000000" }).toBuffer({ resolveWithObject: true });
  // The largest upright W:H rectangle left inside the turned photo.
  const inner = { width: Math.floor(W / k), height: Math.floor(H / k) };
  return sharp(turned.data).extract({ left: Math.floor((turned.info.width - inner.width) / 2), top: Math.floor((turned.info.height - inner.height) / 2), width: inner.width, height: inner.height }).resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer();
}

export function findScreen(px: Buffer, w: number, h: number) {
  const green = (i: number) => { const r = px[i], g = px[i + 1], b = px[i + 2]; return g > 120 && g > r * 1.5 && g > b * 1.5; };
  const near = greenPatch(px, w, h);
  if (!near) return null;
  // The exact edges, from the pixels around the patch.
  const rows = new Array(h).fill(0), cols = new Array(w).fill(0);
  for (let y = near.y0; y <= near.y1; y++) for (let x = near.x0; x <= near.x1; x++) if (green((y * w + x) * 3)) { rows[y]++; cols[x]++; }
  const span = (a: number[], min: number) => { const i = a.findIndex((n) => n >= min), j = a.length - 1 - [...a].reverse().findIndex((n) => n >= min); return i < 0 ? null : [i, j] as const; };
  const ys = span(rows, 40), xs = span(cols, 60);
  if (!ys || !xs) return null;
  const box = { x: xs[0], y: ys[0], w: xs[1] - xs[0] + 1, h: ys[1] - ys[0] + 1 };
  let inside = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) if (green((y * w + x) * 3)) inside++;
  const fill = inside / (box.w * box.h), ratio = box.h / box.w;
  const ok = fill > 0.86 && box.w >= 300 && box.h >= 640 && ratio > 1.5 && ratio < 2.4 && box.x > 8 && box.y > 8 && box.x + box.w < w - 8 && box.y + box.h < h - 8;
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

/* ---------- Veo: short video clips for the story's opening. Never of the app, never with faces. ---------- */

const VEO = process.env.VEO_MODEL ? [process.env.VEO_MODEL] : ["veo-3.1-fast-generate-preview", "veo-3.1-generate-preview", "veo-3.0-fast-generate-001", "veo-3.0-generate-001"];
/** STORY_VIDEO=0 turns the clips off; the story then uses still photos. */
export const veoOn = () => process.env.STORY_VIDEO !== "0";
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  const t = setTimeout(ok, ms); signal.addEventListener("abort", () => { clearTimeout(t); no(Object.assign(new Error("aborted"), { name: "AbortError" })); }, { once: true });
});

/** The video models this key can use, newest first, when none of the known names is offered. */
let found: string[] | null = null;
async function veoModels(signal: AbortSignal): Promise<string[]> {
  if (found) return found;
  const names: string[] = [];
  let page = "";
  do {
    const r = await fetch(`${ENDPOINT}/v1beta/models?pageSize=1000${page ? `&pageToken=${page}` : ""}`, { signal, headers: { "x-goog-api-key": geminiKey() } });
    if (!r.ok) break;
    const body: any = await r.json();
    for (const m of body.models ?? []) if (/veo/i.test(m.name) && (m.supportedGenerationMethods ?? []).includes("predictLongRunning")) names.push(String(m.name).replace(/^models\//, ""));
    page = body.nextPageToken ?? "";
  } while (page);
  const rank = (n: string) => (/fast/.test(n) ? 0 : 1) - parseFloat(n.match(/veo-(\d+(?:\.\d+)?)/)?.[1] ?? "0") * 10;
  return (found = names.sort((a, b) => rank(a) - rank(b)));
}

export async function callVeo(text: string, signal: AbortSignal): Promise<Buffer> {
  const headers = { "content-type": "application/json", "x-goog-api-key": geminiKey() };
  let last = "";
  const tried = new Set<string>();
  for (let list = VEO, round = 0; round < 2; round++, list = (await veoModels(signal)).filter((m) => !tried.has(m))) for (const model of list) {
    tried.add(model);
    // Four seconds is plenty for a beat of the hook; if a model doesn't take that setting, ask for its default.
    let op: any = null;
    for (const parameters of [{ aspectRatio: "9:16", durationSeconds: 4, negativePrompt: NEGATIVE }, { aspectRatio: "9:16", negativePrompt: NEGATIVE }]) {
      const r = await fetch(`${ENDPOINT}/v1beta/models/${model}:predictLongRunning`, { method: "POST", signal, headers, body: JSON.stringify({ instances: [{ prompt: text }], parameters }) });
      if (r.status === 404) { last = `Model ${model} isn't available`; break; }
      if (r.status === 400 && parameters.durationSeconds) { const b = await r.clone().text(); if (/duration/i.test(b)) continue; }
      if (!r.ok) await refusal(r, "Veo");
      op = await r.json(); op.seconds = parameters.durationSeconds ?? 8; break;
    }
    if (!op) continue;
    if (!op.name && !op.done) throw new PhotoFailed("Veo didn't start the clip.");
    for (let polls = 0; !op.done; polls++) {
      if (polls > 45) throw new PhotoFailed("Veo took too long.");
      await sleep(8000, signal);
      const r = await fetch(`${ENDPOINT}/v1beta/${op.name}`, { signal, headers });
      if (!r.ok) await refusal(r, "Veo");
      op = await r.json();
    }
    if (op.error) throw new PhotoFailed(`Veo couldn't make the clip: ${op.error.message ?? "unknown error"}`);
    const res = op.response?.generateVideoResponse;
    const uri = res?.generatedSamples?.[0]?.video?.uri;
    if (!uri) throw new PhotoFailed(res?.raiMediaFilteredReasons?.length ? "Veo filtered the clip out." : "Veo returned no clip.");
    const v = await fetch(uri, { signal, headers: { "x-goog-api-key": geminiKey() } });
    if (!v.ok) await refusal(v, "Veo");
    spendVideo("Story clip", model, op.seconds ?? 8);
    return Buffer.from(await v.arrayBuffer());
  }
  throw new PhotoFailed(`${last || "No Veo model is offered to this key"}. Set VEO_MODEL to a video model your key can use.`);
}
const NEGATIVE = "faces, recognisable people, text, captions, subtitles, logos, brand names, phone screens, watermarks";

/** A clip, cut to four seconds of 1080 × 1920 with no sound, so every story clip plays the same way. */
async function makeClip(text: string, signal: AbortSignal): Promise<{ file: string }> {
  const id = createHash("sha256").update(VEO[0] + text).digest("hex").slice(0, 20);
  const file = `photos/${id}.mp4`;
  try { await readFile(abs(file)); return { file }; } catch { /* not made yet */ }
  const raw = await callVeo(text, signal);
  const src = abs(`photos/${id}.veo.mp4`);
  await writeFile(src, raw);
  await once(file, (tmp) => promisify(execFile)("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-t", "4", "-an",
    "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", "-f", "mp4", tmp]));
  return { file };
}

export type ScenePhoto = Plan["photos"][number];

/** A clip of the problem the app solves: no phone, no faces. */
export function clipPrompt(scene: string) {
  return [
    `Vertical 9:16 handheld smartphone video, candid point of view, realistic: ${scene}.`,
    "Show hands, arms or the space, never a face or a recognisable person. No phone screen, no text, no logos.",
    "Natural light, real textures, gentle handheld camera movement, like a creator's TikTok clip. No music, no speech.",
  ].join(" ");
}

/** A photo of the problem the app solves: no phone, no faces. */
export function storyPrompt(scene: string) {
  return [
    `Photorealistic vertical smartphone photo, candid point-of-view shot: ${scene}.`,
    "Show hands, arms or the space, never a face or a recognisable person. No phone screen, no text, no logos, no brand names.",
    "Natural light, real textures, slightly imperfect handheld framing like a TikTok video still, 9:16.",
  ].join(" ");
}

/** Two beats for the story's opening, from the hook. The sample app passes its own. */
const world = (plan: Plan) => (plan.cast ? ` The place: ${plan.cast.place}. The person: ${plan.cast.person}.` : "");
export const storyScenes = (plan: Plan) => [
  `the everyday problem behind this line, shown as a real moment: "${plan.hook.text}". Context: ${plan.brief.slice(0, 300) || plan.brand.name}.${world(plan)}`,
  `the same moment a second later, from a different angle, the problem is obvious and a little frustrating: "${plan.hook.text}".${world(plan)}`,
];

async function makeStory(scene: string, signal: AbortSignal): Promise<{ file: string }> {
  if (veoOn()) {
    try {
      const prompt = clipPrompt(scene);
      const id = createHash("sha256").update("omni-1.2-flash:" + prompt).digest("hex").slice(0, 20);
      const file = `photos/${id}.mp4`;
      try { await readFile(abs(file)); return { file }; } catch { /* not made yet */ }
      const raw = await generateOmniVideo({ prompt, durationSeconds: 4, aspectRatio: "9:16", resolution: "720p" });
      const src = abs(`photos/${id}.omni.mp4`);
      await writeFile(src, raw);
      await once(file, (tmp) => promisify(execFile)("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-t", "4", "-an",
        "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", "-f", "mp4", tmp]));
      return { file };
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      console.error("Omni story clip failed, trying Veo:", e instanceof Error ? e.message : e);
      try { return await makeClip(clipPrompt(scene), signal); }
      catch (e2) {
        if (e2 instanceof PhotoFailed && /rejected/.test(e2.message)) throw e2;
        if ((e2 as Error).name === "AbortError") throw e2;
        console.error("Story clip, using a photo instead:", e2 instanceof Error ? e2.message : e2);
      }
    }
  }
  const text = storyPrompt(scene);
  const id = createHash("sha256").update(MODELS[0] + text).digest("hex").slice(0, 20);
  const file = `photos/${id}.jpg`;
  try { await readFile(abs(file)); return { file }; } catch { /* not made yet */ }
  const raw = await callGemini(text, signal);
  await once(file, (tmp) => sharp(raw).rotate().resize(W, H, { fit: "cover" }).removeAlpha().jpeg({ quality: 86 }).toFile(tmp));
  return { file };
}

/** One photo. Same prompt, same photo: results are kept, so asking again costs nothing. */
export async function makePhoto(skin: Skin, setting: string, caption: string, signal: AbortSignal): Promise<ScenePhoto> {
  const text = editPrompt(setting, caption), base = await handsBase(skin);
  const id = createHash("sha256").update(MODELS[0] + HANDS[skin] + text).digest("hex").slice(0, 20);
  const file = `photos/${id}.jpg`, meta = `photos/${id}.json`;
  try { return JSON.parse(await readFile(abs(meta), "utf8")); } catch { /* not made yet */ }
  for (let attempt = 0; attempt < 4; attempt++) {
    const raw = await callGemini(text + (attempt ? " Change nothing but the background: the hands, the phone and its green screen stay exactly as in the photo." : ""), signal, "9:16", base);
    // Whatever size comes back, it is cropped to fill 1080 × 1920.
    let data: Buffer = (await sharp(raw).rotate().resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer({ resolveWithObject: true })).data;
    let box = findScreen(data, W, H);
    // A phone held at a slight angle: the photo is turned upright and looked at again.
    const tilt = box ? 0 : tiltOf(data, W, H);
    if (!box && tilt != null && Math.abs(tilt) >= 0.5 && Math.abs(tilt) <= 15) {
      const png = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
      data = await upright(png, tilt);
      box = findScreen(data, W, H);
    }
    if (!box) console.log(`Photo ${attempt + 1} refused: ${tilt == null ? "no green screen found" : `the screen leans ${tilt.toFixed(1)}° or isn't a clean rectangle`}`);
    // PHOTO_REJECTS=<folder> keeps each photo that was thrown away, to see why.
    if (!box) { if (process.env.PHOTO_REJECTS) await sharp(raw).jpeg({ quality: 70 }).toFile(`${process.env.PHOTO_REJECTS}/${id}-${attempt}.jpg`).catch(() => {}); continue; }
    despill(data, W, H, box);
    const screen = { x: box.x, y: box.y, w: box.w, h: box.h };
    await once(file, (tmp) => sharp(data, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 88 }).toFile(tmp));
    await writeFile(abs(meta), JSON.stringify({ file, screen }));
    return { file, screen };
  }
  throw new PhotoFailed("Gemini's photos didn't show a clean, upright phone screen.");
}

/** The story's opening photos, then a phone photo for each step and one for the reward, made side by side. */
export async function photosFor(plan: Plan, onDone: (n: number, of: number) => void, scenes = storyScenes(plan)): Promise<{ photos: ScenePhoto[]; story: { file: string }[] }> {
  // Veo clips take one to three minutes each; they are made side by side with the photos.
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), veoOn() ? 420_000 : 180_000);
  const jobs = [...plan.steps.map((s) => s.caption), plan.reward.text];
  const of = jobs.length + scenes.length;
  let done = 0;
  const tick = <T,>(x: T) => { onDone(++done, of); return x; };
  try {
    const [story, photos] = await Promise.all([
      Promise.all(scenes.map((scene) => makeStory(scene, ctrl.signal).then(tick))),
      Promise.all(jobs.map((caption, i) => { const s = settingsFor(plan); return makePhoto(plan.skin, s[i % s.length], caption, ctrl.signal).then(tick); })),
    ]);
    return { photos, story };
  } catch (e) {
    ctrl.abort();
    if (e instanceof PhotoFailed) throw e;
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw new PhotoFailed("Gemini took too long.");
    throw new PhotoFailed("Gemini couldn't be reached. Check the server's network access.");
  } finally { clearTimeout(timer); }
}
