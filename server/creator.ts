// Creator review: clips of an AI-generated creator, made with a Gemini video model. The creator's phone never faces
// the camera, so no app UI is ever generated; the real screens are placed by the locked layer. What the creator says
// is checked by transcription: their own voice is used only when it says the approved line.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { H, W, pauseOf, planSchema, type Plan } from "../src/plan";
import { speakable } from "../src/sound";
import { scenes } from "../src/timeline";
import { genai } from "./audio";
import { abs, once } from "./media";
import { geminiKey, PhotoFailed } from "./photos";

const run = promisify(execFile);
const ENDPOINT = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
const VIDEO = process.env.GEMINI_VIDEO_MODEL?.trim() || "gemini-omni-1.2-flash";
const HEAR = process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-flash";
export class CreatorFailed extends PhotoFailed {}
const hash = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 20);

const PERSON = "a woman in her late twenties with shoulder-length dark hair and a relaxed oversized cream sweater, in her bright, lived-in bedroom";
const RULES = "Vertical 9:16 selfie video filmed on a phone's front camera, natural window light, realistic skin, handheld, authentic TikTok creator style. "
  + "Sound: only her own voice in a quiet room. No music, no singing, no narrator, no other voices or sound effects. "
  + "If she holds a phone, its screen faces away from the camera and is never visible. No text, captions, logos, watermarks or on-screen graphics. No other people.";

/** A Gemini video clip, optionally starting from an image, kept at 720 × 1280 (as made) and 30 fps: smaller to decode when rendering. */
async function film(name: string, prompt: string, seconds: number, image: Buffer | null, sound: boolean, signal: AbortSignal) {
  const file = `photos/creator-${name}-${hash("c2", VIDEO, prompt, String(seconds), image ? hash(image.toString("base64")) : "")}.mp4`;
  await once(file, async (tmp) => {
    const input = image ? [{ type: "image", mime_type: "image/jpeg", data: image.toString("base64") }, { type: "text", text: prompt }] : prompt;
    let r: any;
    try {
      r = await (genai().interactions as any).create({
        model: VIDEO, input, store: false, background: false, stream: false,
        response_format: { type: "video", aspect_ratio: "9:16", duration: `${Math.max(3, Math.min(15, Math.ceil(seconds)))}s`, resolution: "720p" },
      }, { timeout: 300_000, signal });
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      const msg = String(e?.message ?? e);
      throw new CreatorFailed(/API key|PERMISSION|UNAUTHENTICATED/i.test(msg) ? "The Gemini API key was rejected. Check GEMINI_API_KEY." : `The video model refused the request (${String(e?.status ?? msg).slice(0, 160)}).`);
    }
    const v = r?.output_video;
    let data: Buffer;
    if (v?.data) data = Buffer.from(v.data, "base64");
    else if (v?.uri) {
      // The key is sent only back to the Gemini API itself.
      const u = new URL(v.uri);
      if (u.origin !== new URL(ENDPOINT).origin) throw new CreatorFailed("The video came from an unexpected address.");
      const got = await fetch(u, { signal, headers: { "x-goog-api-key": geminiKey() } });
      if (!got.ok) throw new CreatorFailed(`The video couldn't be downloaded (${got.status}).`);
      data = Buffer.from(await got.arrayBuffer());
    } else throw new CreatorFailed("The video model returned no video.");
    const src = `${tmp}.in.mp4`; await writeFile(src, data);
    await run("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-t", String(seconds + 0.4),
      "-vf", `scale=${(W * 2) / 3}:${(H * 2) / 3}:force_original_aspect_ratio=increase,crop=${(W * 2) / 3}:${(H * 2) / 3},fps=30,format=yuv420p`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", ...(sound ? ["-c:a", "aac", "-b:a", "160k", "-ar", "48000"] : ["-an"]), "-movflags", "+faststart", "-f", "mp4", tmp])
      .finally(() => rm(src, { force: true }));
  });
  return file;
}

/**
 * What the creator says in a clip, as a listening model hears it, and whether her voice is the only sound in it.
 * A clip with music, singing or a second voice is never played with its own sound. "" when it can't tell.
 */
async function heard(file: string, signal: AbortSignal): Promise<{ said: string; clean: boolean }> {
  const wav = `${abs(file)}.heard.wav`;
  try { await run("ffmpeg", ["-y", "-loglevel", "error", "-i", abs(file), "-vn", "-ac", "1", "-ar", "16000", wav]); } catch { return { said: "", clean: false }; }
  const audio = (await readFile(wav)).toString("base64"); await rm(wav, { force: true });
  const r = await fetch(`${ENDPOINT}/v1beta/models/${HEAR}:generateContent`, {
    method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ contents: [{ role: "user", parts: [
      { text: "Transcribe the speech in this audio exactly, word for word. Write numbers as digits and prices with their currency symbol. On the first line write CLEAN if the only sound is one person speaking (quiet room tone is fine), or MIXED if there is any music, singing, a second voice, narration or other sounds. On the second line write the words only, or nothing if no one speaks." },
      { inlineData: { mimeType: "audio/wav", data: audio } },
    ] }] }),
  }).catch(() => null);
  if (!r?.ok) return { said: "", clean: false };
  const j: any = await r.json().catch(() => null);
  const [first = "", ...rest] = String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "").trim().split("\n");
  return { said: rest.join(" ").trim(), clean: /^\W*CLEAN\b/i.test(first) };
}

/** The same words in the same order, ignoring case and punctuation; at most two filler words around them. */
export function saysLine(said: string, line: string) {
  const words = (s: string) => s.toLowerCase().replace(/[$€£]/g, " ").match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];
  const want = words(line), got = words(said);
  if (!want.length || got.length > want.length + 2) return false;
  let i = 0;
  for (const w of got) if (w === want[i]) i++;
  return i === want.length;
}

/** Films a spoken clip, checks what was said, and tries once more if it doesn't match. */
async function speaking(name: string, line: string, action: string, seconds: number, image: Buffer | null, signal: AbortSignal) {
  for (const attempt of [0, 1]) {
    const say = `She ${action} and says, clearly and naturally in English, exactly these words and nothing else: "${line}"`;
    const file = await film(name, `${image ? "The same woman from the image, same room and clothes. " : `${PERSON}. `}${say}. ${RULES}${attempt ? " Say only the quoted words." : ""}`, seconds, image, true, signal);
    const h = await heard(file, signal);
    if (h.clean && saysLine(h.said, line)) return { file, says: line };
    if (attempt) return { file, says: "" };
  }
  throw new Error("unreachable");
}

/** The plan with its creator clips: hook, verdict and b-roll, and a still for the picture-in-picture. Throws CreatorFailed. */
export async function creatorFor(plan: Plan, onStep: (text: string) => void = () => {}): Promise<Plan> {
  if (plan.template !== "in-use") return plan;
  if (!geminiKey()) throw new CreatorFailed("No Gemini key on the server, so this review has no creator.");
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 480_000);
  try {
    const all = scenes(plan), secs = (type: string) => all.filter((s) => s.type === type).reduce((n, s) => n + s.frames, 0) / 30;
    const hookLine = speakable(plan.hook.text), verdictLine = speakable(plan.reward.text);
    // Millennial pause: she holds a silent, slightly awkward beat to camera before she speaks, as the trend does.
    const opening = pauseOf(plan)
      ? "first looks silently into the camera for about one second with a slightly awkward, knowing smile, saying nothing, then starts with curious energy, like starting a story for her followers,"
      : "looks straight into the camera with curious energy, like starting a story for her followers,";
    const hook = await speaking("hook", hookLine, opening, secs("hook"), null, ctrl.signal);
    onStep("Creator hook filmed");
    const face = `photos/creator-face-${hash(hook.file)}.jpg`;
    await once(face, (tmp) => run("ffmpeg", ["-y", "-loglevel", "error", "-ss", "0.8", "-i", abs(hook.file), "-frames:v", "1", "-q:v", "3", tmp]));
    const still = await readFile(abs(face));
    const [verdict, broll] = await Promise.all([
      speaking("verdict", verdictLine, "lights up, genuinely surprised and happy, then", secs("reward"), still, ctrl.signal).then((x) => (onStep("Creator verdict filmed"), x)),
      film("broll", `The same room from the image, with the woman out of frame: a slow handheld pan across her clothes rail and bed in soft daylight. No people. ${RULES}`, Math.min(15, secs("step")), still, false, ctrl.signal).then((x) => (onStep("B-roll filmed"), x)),
    ]);
    return planSchema.parse({ ...plan, creator: { hook: hook.file, verdict: verdict.file, broll, face, hookSays: hook.says, verdictSays: verdict.says } });
  } catch (e) {
    ctrl.abort();
    if (e instanceof CreatorFailed) throw e;
    if ((e as Error).name === "AbortError") throw new CreatorFailed("Filming the creator took too long.");
    if (e instanceof PhotoFailed) throw new CreatorFailed(e.message);
    console.error(e);
    throw new CreatorFailed("The creator clips couldn't be made.");
  } finally { clearTimeout(timer); }
}
