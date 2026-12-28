// Music (a Lyria music model) and voiceover (a Gemini speech model) for a plan. Files are cached by what they were
// made from. The model only ever sees the plan's own copy: it can't add words, and it never touches the frames.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { GoogleGenAI } from "@google/genai";
import { promisify } from "node:util";
import { planSchema, type Plan } from "../src/plan";
import { hasTake, musicOf, ttsVoiceOf, ttsWanted } from "../src/sound";
import { FPS, pauseOf, totalSeconds } from "../src/plan";
import { abs, once } from "./media";
import { geminiKey, PhotoFailed, refusal } from "./photos";
import { spendListen, spendMusic, spendSpeech } from "./costs";

const run = promisify(execFile);
const ENDPOINT = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
const list = (env: string | undefined, fallback: string[]) => (env?.trim() ? [env.trim()] : fallback);
const TTS = list(process.env.GEMINI_TTS_MODEL, ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"]);
const LYRIA = list(process.env.GEMINI_MUSIC_MODEL, ["lyria-3-clip-preview", "lyria-4"]);
export class AudioFailed extends PhotoFailed {}

/** Gemini's prebuilt voices, and how each one is asked to read. */
const VOICE: Record<string, { name: string; style: string }> = {
  upbeat: { name: "Puck", style: "Excited creator talking to camera, casual and quick." },
  friendly: { name: "Achird", style: "Friendly creator explaining a quick tip, clear and relaxed." },
  warm: { name: "Sulafat", style: "Warm and personal, like telling a short story." },
};
const MOOD: Record<string, string> = {
  upbeat: "Upbeat modern pop beat, 118 bpm, bright plucks, punchy drums, confident and fun",
  chill: "Chill lo-fi hip hop groove, 90 bpm, soft keys, warm bass, relaxed and focused",
  cinematic: "Emotional cinematic build with piano, strings and drums only, starts quiet and thoughtful, lifts into a hopeful uplifting beat",
};
const hash = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 20);

async function generate(models: string[], text: string, config: object, signal: AbortSignal, what: string): Promise<{ data: Buffer; mime: string; model: string }> {
  let last = "";
  for (const model of models) {
    const r = await fetch(`${ENDPOINT}/v1beta/models/${model}:generateContent`, {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }] }], generationConfig: { responseModalities: ["AUDIO"], ...config } }),
    });
    if (r.status === 404) { last = `Model ${model} isn't available`; continue; }
    if ((r.status === 429 || r.status === 400) && model !== models[models.length - 1]) { last = await refusal(r, what).catch((e: Error) => e.message); continue; }
    if (!r.ok) await refusal(r, what);
    const body: any = await r.json();
    const part = body.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
    if (!part) { last = `${what} returned no audio`; continue; }
    return { data: Buffer.from(part.inlineData.data, "base64"), mime: String(part.inlineData.mimeType ?? ""), model };
  }
  throw new AudioFailed(`${last}.`);
}

let client: { key: string; ai: GoogleGenAI } | null = null;
export const genai = () => {
  const key = geminiKey();
  if (client?.key !== key) client = { key, ai: new GoogleGenAI({ apiKey: key, apiVersion: "v1beta", httpOptions: { timeout: 90_000, ...(process.env.GEMINI_BASE_URL ? { baseUrl: process.env.GEMINI_BASE_URL } : {}) } }) };
  return client.ai;
};

/** Speech through the interactions API: the tone goes in speech_metadata, so the model reads only the line itself. */
async function speak(text: string, voice: string, style: string, signal: AbortSignal): Promise<{ data: Buffer; mime: string; model: string }> {
  let last = "";
  for (const model of TTS) {
    if (signal.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    try {
      const r: any = await (genai().interactions as any).create({
        model, store: false,
        input: [{ type: "text", text, annotations: [{ type: "speech_metadata", style }] }],
        generation_config: { speech_config: [{ voice, language: "en-US" }] },
        response_format: { type: "audio" },
      }, { timeout: 90_000, signal });
      const a = r.output_audio;
      if (a?.data) return { data: Buffer.from(a.data, "base64"), mime: String(a.mime_type ?? ""), model };
      last = "Gemini speech returned no audio";
    } catch (e: any) {
      const status = Number(e?.status ?? e?.code ?? 0), msg = String(e?.message ?? e);
      if (e?.name === "AbortError") throw e;
      if (/API key|PERMISSION|UNAUTHENTICATED/i.test(msg)) throw new AudioFailed("The Gemini API key was rejected. Check GEMINI_API_KEY.");
      last = status === 404 ? `Model ${model} isn't available` : status === 402 ? "Gemini speech stopped: Google says payment is required (402). Check billing and the spending cap for the key's project at aistudio.google.com/spend" : status === 429 ? `Gemini speech quota reached (${msg.split("\n")[0].slice(0, 200)})` : `Gemini speech refused the request (${status || msg.slice(0, 120)})`;
    }
  }
  throw new AudioFailed(`${last}.`);
}

const seconds = async (file: string) => Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file])).stdout.trim()) || 0;

/** One spoken line, trimmed of silence at both ends, as 48 kHz mono WAV. */
/** How loud every spoken line is, measured on its speech alone (pauses left out), in dBFS RMS. */
export const SPEECH_LEVEL = -19;

/** The level of the speech in a file, pauses left out: the mean of what is louder than room tone. */
export async function speechLevel(file: string): Promise<number> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af",
    "silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1:stop_threshold=-40dB:stop_duration=0.15,volumedetect", "-f", "null", "-"], { maxBuffer: 1 << 22 });
  const m = /mean_volume: (-?[\d.]+) dB/.exec(stderr);
  return m ? Number(m[1]) : SPEECH_LEVEL;
}

/**
 * Every voice line, hers or the stand-in's, at the same level: measured line by line and set to SPEECH_LEVEL, with a
 * limiter so a loud syllable never clips. Normalising a whole take is not enough: its lines still differ.
 */
export async function evenOut(src: string, dst: string) {
  const gain = Math.max(-20, Math.min(24, SPEECH_LEVEL - (await speechLevel(src))));
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-af", `volume=${gain.toFixed(2)}dB,alimiter=limit=0.9:level=false`, "-ar", "48000", "-ac", "1", "-f", "wav", dst]);
}

export async function line(voice: string, text: string, signal: AbortSignal) {
  const v = VOICE[voice], file = `audio/voice-${voice}-${hash("v5", v.name, v.style, text)}.wav`;
  await once(file, async (tmp) => {
    const { data, mime, model } = await speak(text, v.name, v.style, signal);
    spendSpeech("Voiceover line", model, text.split(/\s+/).length / 2.7);
    const src = `${tmp}.in`; await writeFile(src, data);
    // Some models send WAV, others raw 16-bit PCM ("audio/L16;rate=24000").
    const pcm = /l16|pcm/i.test(mime), rate = Number(/rate=(\d+)/i.exec(mime)?.[1] ?? 24000);
    const trim = "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse";
    const raw = `${tmp}.raw.wav`;
    await run("ffmpeg", ["-y", "-loglevel", "error", ...(pcm ? ["-f", "s16le", "-ar", String(rate), "-ac", "1"] : []), "-i", src, "-af", `${trim},acompressor=threshold=-26dB:ratio=3:attack=4:release=90:makeup=4`, "-ar", "48000", "-ac", "1", "-f", "wav", raw]).finally(() => rm(src, { force: true }));
    await evenOut(raw, tmp).finally(() => rm(raw, { force: true }));
  });
  return { file, seconds: await seconds(abs(file)) };
}

/** An instrumental bed a little longer than the ad, faded out at its end. */
/** Whether a listening model hears any human voice in a music take. Unsure counts as no voice. */
async function hasVoice(mp3: Buffer, signal: AbortSignal): Promise<boolean> {
  const r = await fetch(`${ENDPOINT}/v1beta/models/${process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-flash"}:generateContent`, {
    method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ contents: [{ role: "user", parts: [
      { text: "Listen to this music. Is there any singing, humming, choir, vocal chops, spoken words or any human voice in it? Answer VOICE or NO VOICE." },
      { inlineData: { mimeType: "audio/mpeg", data: mp3.toString("base64") } },
    ] }] }),
  }).catch(() => null);
  if (!r?.ok) return false;
  const j: any = await r.json().catch(() => null);
  spendListen("Checking the music for voices", process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-flash", j?.usageMetadata);
  const a = String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "");
  return /\bVOICE\b/.test(a) && !/\bNO VOICE\b/.test(a);
}

/** The feel of each mood without fixed instruments, for when the ad's world chooses them. */
const FEEL: Record<string, string> = {
  upbeat: "upbeat and confident, punchy rhythm, around 115 bpm",
  chill: "relaxed and focused, light groove, around 90 bpm",
  cinematic: "starts thoughtful, then lifts into a hopeful, driving beat",
};
export async function bed(mood: string, template: string, length: number, signal: AbortSignal, world?: { place: string; app: string } | null) {
  const want = Math.ceil(length) + 1;
  // With the app's world known, the instruments and style come from it (a repair shop doesn't get a piano ballad).
  const style = world ? `Music whose instruments and style fit the world of this ad: ${world.place}, for the app ${world.app}. Feel: ${FEEL[mood]}` : MOOD[mood];
  const file = `audio/music-${mood}-${hash("m3", style, template, String(want))}.mp3`;
  await once(file, async (tmp) => {
    // The voiceover goes on top, so the bed must have no voice at all: each take is listened to, and one with any
    // singing, choir, humming or speech is made again.
    let data: Buffer | null = null;
    for (const attempt of [0, 1, 2]) {
      const prompt = `Instrumental only: no vocals, no choir, no humming, no vocal chops, no lyrics, no spoken words. ${style}. Background music for a ${want}-second vertical app ad with a voiceover on top: steady energy, no long intro, clean ending.${attempt ? " Strictly instruments only." : ""}`;
      const made = await generate(LYRIA, prompt, {}, signal, "Lyria"), take = made.data;
      spendMusic("Music", made.model);
      if (!(await hasVoice(take, signal))) { data = take; break; }
    }
    if (!data) throw new AudioFailed("Lyria kept adding voices to the music.");
    const src = `${tmp}.in`; await writeFile(src, data);
    await run("ffmpeg", ["-y", "-loglevel", "error", "-stream_loop", "-1", "-i", src, "-t", String(want), "-af", `afade=t=in:d=0.3,afade=t=out:st=${want - 1.6}:d=1.6,loudnorm=I=-16:TP=-1.5`, "-ar", "48000", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", tmp]).finally(() => rm(src, { force: true }));
  });
  return file;
}

/**
 * Every scene with a voice line is made long enough to say it whole before the next scene's line starts: at natural
 * speed when the video stays within 20 seconds, else a little faster (up to 1.3x, as the player allows). A line is never cut.
 */
export function roomForLines(plan: Plan): Plan {
  // A creator review with her takes is timed to where she speaks (creator.ts); its scenes stay as they are.
  if (hasTake(plan)) return plan;
  const LEAD = 5 / FPS, TAIL = 0.3, MAX_TOTAL = 20;
  const limits = [[2, 6], ...plan.steps.map(() => [2.4, 6]), [2, 5], [2, 5]] as const;
  const now = [plan.hook.duration, ...plan.steps.map((s) => s.duration), plan.reward.duration, plan.cta.duration];
  let out = now;
  for (const rate of [1, 1.15, 1.3]) {
    out = now.map((d, k) => {
      const l = plan.audio.lines.find((x) => x.scene === k);
      if (!l) return d;
      const need = Math.ceil((LEAD + (k === 0 ? pauseOf(plan) / FPS : 0) + l.seconds / rate + TAIL) * 10) / 10;
      return Math.min(limits[k][1], Math.max(d, need));
    });
    if (out.reduce((a, b) => a + b, 0) <= MAX_TOTAL + 0.05) break;
  }
  const [hook, ...rest] = out, cta = rest.pop()!, reward = rest.pop()!;
  return { ...plan, hook: { ...plan.hook, duration: hook }, steps: plan.steps.map((s, i) => ({ ...s, duration: rest[i] })), reward: { ...plan.reward, duration: reward }, cta: { ...plan.cta, duration: cta } };
}

/** The plan with its music and voiceover made for its current copy and choices. Throws AudioFailed. */
export async function audioFor(plan: Plan, onStep: (text: string) => void = () => {}): Promise<Plan> {
  if (!geminiKey()) throw new AudioFailed("No Gemini key on the server, so this video has no music or voiceover.");
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 150_000);
  try {
    const mood = musicOf(plan), voice = ttsVoiceOf(plan), lines = ttsWanted(plan);
    // The music and each voice line are made on their own: one failing never takes the others with it. A voice line
    // that fails is tried once more.
    const speak = (l: (typeof lines)[number]) => line(voice!, l.text, ctrl.signal).then((x) => ({ ...l, ...x }));
    const [music, ...said] = await Promise.allSettled([
      mood ? bed(mood, plan.template, totalSeconds(plan), ctrl.signal, plan.cast && { place: plan.cast.place, app: plan.brand.name }) : Promise.resolve(null),
      ...lines.map((l) => speak(l).catch((e) => { if ((e as Error).name === "AbortError") throw e; return speak(l); })),
    ]);
    const why = (r: PromiseRejectedResult) => (r.reason instanceof PhotoFailed ? r.reason.message : (r.reason as Error)?.name === "AbortError" ? "it took too long" : "it couldn't be made");
    const made = said.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    const missing = said.flatMap((r, i) => (r.status === "rejected" ? [{ text: lines[i].text, why: why(r) }] : []));
    if (music.status === "fulfilled") { if (mood) onStep("Music ready"); }
    else onStep(`No music: ${why(music)}`);
    if (made.length) onStep(`Voiceover ready${missing.length ? ` for ${made.length} of ${lines.length} lines` : ""}`);
    if (missing.length) onStep(`No voice on ${missing.map((m) => `“${m.text}”`).join(", ")}: ${missing[0].why}`);
    if (!made.length && lines.length && music.status === "rejected") throw new AudioFailed(why(music));
    return planSchema.parse(roomForLines({ ...plan, audio: { ...plan.audio, bed: music.status === "fulfilled" ? music.value : null, lines: made } }));
  } catch (e) {
    ctrl.abort();
    if (e instanceof PhotoFailed) throw e instanceof AudioFailed ? e : new AudioFailed(e.message);
    if ((e as Error).name === "AbortError") throw new AudioFailed("Making the music and voiceover took too long.");
    console.error(e);
    throw new AudioFailed("The music and voiceover couldn't be made.");
  } finally { clearTimeout(timer); }
}
