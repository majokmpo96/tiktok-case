// Creator review: clips of an AI-generated creator, made with a Gemini video model. The creator's phone never faces
// the camera, so no app UI is ever generated; the real screens are placed by the locked layer. What the creator says
// is checked by transcription: their own voice is used only when it says the approved line.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { H, W, pauseOf, planSchema, type Cast, type Plan } from "../src/plan";
import { spoken } from "../src/sound";
import { scenes } from "../src/timeline";
import { evenOut, genai } from "./audio";
import { abs, once } from "./media";
import { geminiKey, PhotoFailed } from "./photos";
import { spendListen, spendVideo } from "./costs";

const run = promisify(execFile);
const ENDPOINT = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
const VIDEO = process.env.GEMINI_VIDEO_MODEL?.trim() || "gemini-omni-1.2-flash";
const HEAR = process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-3.5-flash";
export class CreatorFailed extends PhotoFailed {}
const hash = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 20);

/** Without the agent (no Anthropic key), the sample's creator. */
const SAMPLE: Cast = { gender: "woman", person: "a woman in her late twenties with shoulder-length dark hair and a relaxed oversized cream sweater", place: "her bright, lived-in bedroom" };
/** The words for the creator in a prompt. */
const words = (c: Cast) => c.gender === "man" ? { s: "he", S: "He", o: "him", p: "his", n: "man" } : { s: "she", S: "She", o: "her", p: "her", n: "woman" };
const castOf = (plan: Plan): Cast => plan.cast ?? SAMPLE;
const rules = (c: Cast) => { const w = words(c); return `Vertical 9:16 selfie video. The whole video is exactly what ${w.p} phone's front camera records: the camera IS ${w.p} phone, so no phone, `
  + `no second camera and no camera operator ever appears in the frame, and ${w.s} holds nothing in ${w.p} hands. Natural light, realistic skin, authentic TikTok creator style. `
  + `Sound: only ${w.p} own voice, in a place quiet enough to hear ${w.o} clearly. No music, no singing, no narrator, no other voices or sound effects. `
  + "No text, captions, logos, watermarks or on-screen graphics. No other people in focus."; };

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
      if (/API key|PERMISSION|UNAUTHENTICATED/i.test(msg)) throw new CreatorFailed("The Gemini API key was rejected. Check GEMINI_API_KEY.");
      if (/spend(ing)? cap/i.test(msg)) throw new CreatorFailed("The creator couldn't be filmed: the Google project's monthly spending cap is reached. Raise it at aistudio.google.com/spend.");
      throw new CreatorFailed(`The video model refused the request (${[e?.status, msg.replace(/https?:\/\/\S+/g, "").split("\n")[0].slice(0, 200)].filter(Boolean).join(": ")}).`);
    }
    const v = r?.output_video;
    if (v?.data || v?.uri) spendVideo(name === "broll" ? "Room b-roll" : "Creator take", VIDEO, Math.max(3, Math.min(15, Math.ceil(seconds))));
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
 * What is said in a WAV, as a listening model hears it, and whether one voice is the only sound in it. A line with
 * music, singing or a second voice is never used. "" when it can't tell.
 */
async function heard(wav: string, signal: AbortSignal): Promise<{ said: string; clean: boolean }> {
  const audio = (await readFile(wav)).toString("base64");
  const r = await fetch(`${ENDPOINT}/v1beta/models/${HEAR}:generateContent`, {
    method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ contents: [{ role: "user", parts: [
      { text: "Transcribe the speech in this audio exactly, word for word. Write numbers as digits and prices with their currency symbol. On the first line write CLEAN if the only sound is one person speaking (quiet room tone is fine), or MIXED if there is any music, singing, a second voice, narration or other sounds. On the second line write the words only, or nothing if no one speaks." },
      { inlineData: { mimeType: "audio/wav", data: audio } },
    ] }] }),
  }).catch(() => null);
  if (!r?.ok) return { said: "", clean: false };
  const j: any = await r.json().catch(() => null);
  spendListen("Checking her line", HEAR, j?.usageMetadata);
  const [first = "", ...rest] = String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "").trim().split("\n");
  return { said: rest.join(" ").trim(), clean: /^\W*CLEAN\b/i.test(first) };
}

/** Whether a phone or camera can be seen in a take: the shot is her phone's own camera, so it never may. Unsure counts as no. */
async function phoneInFrame(file: string, signal: AbortSignal): Promise<boolean> {
  const video = (await readFile(abs(file))).toString("base64");
  const r = await fetch(`${ENDPOINT}/v1beta/models/${HEAR}:generateContent`, {
    method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ contents: [{ role: "user", parts: [
      { text: "This video should be filmed by the creator's own phone, so no phone should appear in it. Is a phone, smartphone or camera visible anywhere in the frame at any moment, including in the creator's hands? Answer only PHONE or NO PHONE." },
      { inlineData: { mimeType: "video/mp4", data: video } },
    ] }] }),
  }).catch(() => null);
  if (!r?.ok) return false;
  const j: any = await r.json().catch(() => null);
  spendListen("Checking for a phone in frame", HEAR, j?.usageMetadata);
  return /^\W*PHONE\b/i.test(String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? "").trim());
}

/** Stretches of speech in a take, as [start, end] seconds, split where the sound drops to silence. */
export function speechParts(log: string, duration: number): [number, number][] {
  const quiet: [number, number][] = [];
  let open: number | null = null;
  for (const m of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Math.max(0, Number(m[2]));
    if (m[1] === "start") open = t; else { quiet.push([open ?? 0, t]); open = null; }
  }
  if (open !== null) quiet.push([open, duration]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [a, b] of quiet) { if (a - at >= 0.3) out.push([at, a]); at = b; }
  if (duration - at >= 0.3) out.push([at, duration]);
  return out;
}
/** Joins the closest stretches until there is one per line. Null when there are fewer stretches than lines. */
export function toLines(parts: [number, number][], words: number[]): [number, number][] | null {
  // Stretches of speech grouped into one per line. She may pause inside a line, so the breaks between lines are the
  // pauses that best fit how many words each line has, longer pauses first: the k-th break should fall where the
  // first k lines' share of the words puts it, measured in speaking time.
  const m = parts.length, n = words.length;
  if (m < n || !n) return null;
  const talk: number[] = []; // speaking time up to the end of each stretch
  parts.forEach(([a, b], i) => talk.push((talk[i - 1] ?? 0) + (b - a)));
  const total = talk[m - 1], all = words.reduce((x, y) => x + y, 0) || n;
  const share: number[] = []; words.forEach((w, i) => share.push((share[i - 1] ?? 0) + w / all));
  const cost = (j: number, k: number) => Math.abs(talk[j] - share[k] * total) - 1.5 * (parts[j + 1][0] - parts[j][1]);
  // best[k][j]: cheapest way to place breaks 0..k with break k after stretch j.
  const best: number[][] = [], from: number[][] = [];
  for (let k = 0; k < n - 1; k++) {
    best.push([]); from.push([]);
    for (let j = 0; j < m - 1; j++) {
      best[k][j] = Infinity; from[k][j] = -1;
      if (j < k || m - 1 - j < n - 1 - k) continue;
      if (k === 0) { best[k][j] = cost(j, 0); continue; }
      for (let i = k - 1; i < j; i++) if (best[k - 1][i] + cost(j, k) < best[k][j]) { best[k][j] = best[k - 1][i] + cost(j, k); from[k][j] = i; }
    }
  }
  const cuts: number[] = [];
  if (n > 1) {
    let j = best[n - 2].indexOf(Math.min(...best[n - 2]));
    for (let k = n - 2; k >= 0; k--) { cuts.unshift(j); j = from[k][j]; }
  }
  const out: [number, number][] = [];
  let start = 0;
  for (const j of [...cuts, m - 1]) { out.push([parts[start][0], parts[j][1]]); start = j + 1; }
  return out;
}

/** The same words in the same order, ignoring case and punctuation; at most two filler words around them. */
export function saysLine(said: string, line: string) {
  // Spelling is not a different word: "timer's" and "timers", "ok" and "okay", "UberX" and "Uber X" all match.
  // Every word of the line must still be said, in order, with no other word, number or price in its place.
  const alias: Record<string, string> = { okay: "ok", alright: "allright", gonna: "goingto" };
  const words = (s: string) => (s.toLowerCase().replace(/[$€£]/g, " ").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => alias[w] ?? w);
  const want = words(line), got = words(said);
  if (!want.length || got.length > want.length + 2) return false;
  let i = 0;
  for (let j = 0; j < got.length && i < want.length; j++) {
    if (got[j] === want[i]) i++;
    else if (j + 1 < got.length && got[j] + got[j + 1] === want[i]) { i++; j++; }
    else if (i + 1 < want.length && want[i] + want[i + 1] === got[j]) i += 2;
  }
  return i === want.length;
}

type Line = { scene: number; text: string; type: string };
type Cut = Line & { file: string; seconds: number; start: number; take: string };
const opening = (effect: string, c: Cast) => {
  const w = words(c);
  return ({
    none: `A handheld selfie: ${w.s} films ${w.o}self at arm's length, ${w.p} arm reaching toward the camera at the edge of the frame, and looks straight into the lens with curious energy, like starting a story for ${w.p} followers.`,
    "millennial-pause": `A handheld selfie: ${w.s} films ${w.o}self at arm's length, ${w.p} arm reaching toward the camera at the edge of the frame. ${w.S} first looks silently into the lens for about one second with a slightly awkward, knowing smile, saying nothing.`,
    // Only a still shot is filmed: the phone being propped up is a camera move computed in code (Propped in src/video/Creator.tsx).
    "genz-shake": `A locked-off shot from a camera resting still on a shelf. The video opens as ${w.s} steps back from the camera into frame, about a metre away, and faces the lens.`,
  } as Record<string, string>)[effect] ?? "";
};
const WORDS_PER_SECOND = 2.7, GAP = 0.8;
const estimate = (lines: Line[], lead: number) => lead + lines.reduce((n, l) => n + l.text.split(/\s+/).length / WORDS_PER_SECOND, 0) + GAP * (lines.length - 1) + 0.8;

/** Lines split into takes of up to 15 seconds, in order. */
function takesOf(lines: Line[], lead: number): Line[][] {
  const out: Line[][] = [[]];
  for (const l of lines) {
    const cur = out[out.length - 1];
    if (cur.length && estimate([...cur, l], out.length === 1 ? lead : 0) > 14.5) out.push([l]); else cur.push(l);
  }
  return out;
}

/**
 * Films one take of her saying `lines` in order with a pause between them, splits it at the pauses, and keeps each
 * line she says word for word with nothing else on the sound. Tries the take once more if it can't be split.
 */
async function take(n: number, lines: Line[], plan: Plan, image: Buffer | null, signal: AbortSignal): Promise<{ file: string; cuts: Cut[] }> {
  const lead = n === 0 ? pauseOf(plan) / 30 : 0;
  const script = lines.map((l, i) => `${i + 1}. "${l.text}"`).join(" ");
  const happy = lines.findIndex((l) => l.type === "reward");
  let file = "";
  for (const attempt of [0, 1]) {
    const c = castOf(plan), w = words(c);
    const who = image ? `The same ${w.n} from the image, same place, clothes and voice, keeps talking to the camera, ${plan.effect === "genz-shake" ? "which rests still on the shelf" : `filming ${w.o}self at arm's length`}.` : `${c.person}, in ${c.place}. ${opening(plan.effect, c) || opening("none", c)}`;
    const prompt = `${who} ${w.S} talks to ${w.p} followers about an app ${w.s} just tried, saying exactly these lines in this order and nothing else, clearly and naturally in English, with a clear pause of about one second between lines: ${script}.`
      + (happy >= 0 ? ` When ${w.s} says line ${happy + 1} ${w.s} lights up, genuinely surprised and happy.` : "") + ` ${rules(c)}${attempt ? " Pause clearly between lines." : ""}`;
    file = await film(`take${n + 1}`, prompt, Math.min(15, Math.ceil(estimate(lines, lead))), image, true, signal);
    // The shot is her phone's own camera, so a take where a phone shows up is never used: filmed again once, then refused.
    if (await phoneInFrame(file, signal)) {
      if (!attempt) { console.log(`Take ${n + 1} shows a phone in frame; filming it again`); continue; }
      throw new CreatorFailed("Both takes showed a phone in frame, so neither is used.");
    }
    const length = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", abs(file)])).stdout.trim()) || 0;
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", abs(file), "-vn", "-af", "silencedetect=noise=-32dB:d=0.35", "-f", "null", "-"], { maxBuffer: 1 << 22 });
    // The first part of a take with an effect is the pause or the phone being set down: no line starts before it.
    const parts = toLines(speechParts(stderr, length).filter(([, b]) => b > lead + 0.2), lines.map((l) => l.text.split(/\s+/).length));
    if (!parts) continue;
    // Her voice is evened out over the whole take at once (short lines can't be measured alone), with a compressor so
    // every line sits clearly in front of the music; the lines are cut from that.
    const voice = `audio/voice-creator-${hash("take-v2", file)}.wav`;
    await once(voice, (tmp) => run("ffmpeg", ["-y", "-loglevel", "error", "-i", abs(file), "-vn",
      "-af", "highpass=f=80,acompressor=threshold=-26dB:ratio=3.5:attack=4:release=90:makeup=5,loudnorm=I=-14:TP=-1.2:LRA=7", "-ar", "48000", "-ac", "1", "-f", "wav", tmp]));
    console.log(`Take ${n + 1}: ${lines.map((l, i) => `“${l.text}” ${parts[i][0].toFixed(2)}–${parts[i][1].toFixed(2)}s`).join(", ")}`);
    const cuts = await Promise.all(lines.map(async (l, i) => {
      // A little room on both sides: quiet first and last sounds ("…paperwork") fall under the silence threshold.
      const [a, b] = parts[i], start = Math.max(0, a - 0.08, i ? parts[i - 1][1] + 0.03 : 0), end = Math.min(length, b + 0.3, i + 1 < parts.length ? parts[i + 1][0] - 0.05 : length);
      const out = `audio/voice-creator-${hash("t4", file, String(i), l.text, start.toFixed(3), end.toFixed(3))}.wav`;
      await once(out, async (tmp) => {
        const cut = `${tmp}.cut.wav`;
        await run("ffmpeg", ["-y", "-loglevel", "error", "-ss", start.toFixed(3), "-to", end.toFixed(3), "-i", abs(voice), "-f", "wav", cut]);
        await evenOut(cut, tmp).finally(() => rm(cut, { force: true }));
      });
      const h = await heard(abs(out), signal);
      if (h.clean && saysLine(h.said, l.text)) return { ...l, file: out, seconds: end - start, start, take: file };
      console.log(`Take ${n + 1}: “${l.text}” not used: heard “${h.said}”${h.clean ? "" : ", with other sound"}`);
      return null;
    }));
    return { file, cuts: cuts.filter((c): c is Cut => !!c) };
  }
  return { file, cuts: [] };
}

/** Gives a scene at least `need` seconds, taken from the steps (never below 2.4 s each), so the length stays as chosen. */
function stretch(plan: Plan, key: "hook" | "reward", need: number): Plan {
  const p = structuredClone(plan), max = key === "hook" ? 6 : 5;
  let short = Math.min(max, Math.ceil(need * 10) / 10) - p[key].duration;
  for (let moved = true; short > 0.05 && moved; ) {
    moved = false;
    for (const s of p.steps) if (short > 0.05 && s.duration > 2.45) { s.duration = Math.round((s.duration - 0.1) * 10) / 10; p[key].duration = Math.round((p[key].duration + 0.1) * 10) / 10; short -= 0.1; moved = true; }
  }
  return p;
}

/** The plan with its creator: her take(s), her own voice lines, room b-roll and a still. Throws CreatorFailed. */
export async function creatorFor(plan: Plan, onStep: (text: string) => void = () => {}): Promise<Plan> {
  if (plan.template !== "in-use") return plan;
  if (!geminiKey()) throw new CreatorFailed("No Gemini key on the server, so this review has no creator.");
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 600_000);
  try {
    const all = scenes(plan);
    const lines: Line[] = spoken(plan).map((l) => ({ ...l, type: all[l.scene].type }));
    const [first, ...rest] = takesOf(lines, pauseOf(plan) / 30);
    const one = await take(0, first, plan, null, ctrl.signal);
    onStep("Creator filmed");
    const face = `photos/creator-face-${hash(one.file)}.jpg`;
    await once(face, (tmp) => run("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(pauseOf(plan) / 30 + 0.8), "-i", abs(one.file), "-frames:v", "1", "-q:v", "3", tmp]));
    const still = await readFile(abs(face));
    const steps = all.filter((s) => s.type === "step").reduce((n, s) => n + s.frames, 0) / 30;
    const [more, broll] = await Promise.all([
      Promise.all(rest.map((chunk, i) => take(i + 1, chunk, plan, still, ctrl.signal))),
      film("broll", `The same place from the image, ${castOf(plan).place}, with the ${words(castOf(plan)).n} out of frame: a slow handheld pan across the details of the place in soft natural light. No people. ${rules(castOf(plan))}`, Math.min(15, steps), still, false, ctrl.signal).then((x) => (onStep("B-roll filmed"), x)),
    ]);
    const cuts = [one, ...more].flatMap((t) => t.cuts);
    const hookCut = cuts.find((c) => c.type === "hook" && c.take === one.file);
    const verdictCut = cuts.find((c) => c.type === "reward");
    // The payoff shows the take from just before she says it. Without her line there, it shows the app screen as usual.
    const verdictAt = verdictCut ? Math.max(0, verdictCut.start - 0.3) : 0;
    let out: Plan = { ...plan, creator: {
      hook: one.file, verdict: verdictCut?.take ?? null, broll, face, verdictAt,
      lines: cuts.map((c) => ({ scene: c.scene, text: c.text, file: c.file, seconds: c.seconds,
        lead: c === hookCut ? c.start : c === verdictCut ? c.start - verdictAt : null })),
    } };
    // Her hook and payoff must fit their scenes at her own pace, so her lips and voice stay together.
    if (hookCut) out = stretch(out, "hook", hookCut.start + hookCut.seconds + 0.25);
    if (verdictCut) out = stretch(out, "reward", verdictCut.start - verdictAt + verdictCut.seconds + 0.3);
    if (cuts.length < lines.length) onStep(`Her own voice says ${cuts.length} of ${lines.length} lines; a similar voice reads the rest`);
    return planSchema.parse(out);
  } catch (e) {
    ctrl.abort();
    if (e instanceof CreatorFailed) throw e;
    if ((e as Error).name === "AbortError") throw new CreatorFailed("Filming the creator took too long.");
    if (e instanceof PhotoFailed) throw new CreatorFailed(e.message);
    console.error(e);
    throw new CreatorFailed("The creator clips couldn't be made.");
  } finally { clearTimeout(timer); }
}
