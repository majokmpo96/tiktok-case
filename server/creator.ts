// Creator review: clips of an AI-generated creator, made with a Gemini video model. The creator's phone never faces
// the camera, so no app UI is ever generated; the real screens are placed by the locked layer. What the creator says
// is checked by transcription: their own voice is used only when it says the approved line.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { H, W, pauseOf, planSchema, totalSeconds, type Cast, type Plan } from "../src/plan";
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
  return readHeard(String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? "").join("") ?? ""));
}
/** The words and the CLEAN or MIXED mark from a transcription, whether the mark has a line of its own, shares one with the words, or is missing. */
export function readHeard(text: string): { said: string; clean: boolean } {
  const t = text.trim(), mark = /^\W*(CLEAN|MIXED)\b\W*/i.exec(t);
  return { said: (mark ? t.slice(mark[0].length) : t).replace(/\s+/g, " ").trim(), clean: mark?.[1].toUpperCase() === "CLEAN" };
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
// Spelling is not a different word: "timer's" and "timers", "ok" and "okay", "UberX" and "Uber X" all match.
const ALIAS: Record<string, string> = { okay: "ok", alright: "allright", gonna: "goingto" };
const wordsOf = (s: string) => (s.toLowerCase().replace(/[$€£]/g, " ").replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => ALIAS[w] ?? w);
/** How many of `want`'s words are heard, in order; filler words in between are skipped. */
function heardInOrder(got: string[], want: string[]) {
  let i = 0;
  for (let j = 0; j < got.length && i < want.length; j++) {
    if (got[j] === want[i]) i++;
    else if (j + 1 < got.length && got[j] + got[j + 1] === want[i]) { i++; j++; }
    else if (i + 1 < want.length && want[i] + want[i + 1] === got[j]) i += 2;
  }
  return i;
}
/** Every word of the line said, in order, with no other word, number or price in its place. */
export function saysLine(said: string, line: string) {
  const want = wordsOf(line), got = wordsOf(said);
  if (!want.length || got.length > want.length + 2) return false;
  return heardInOrder(got, want) === want.length;
}
/**
 * A whole take says the script: every number and price exactly as written, nothing much added, and most words in order.
 * A transcription mishears words ("brake" and "break"), so a few may differ; her face is on screen saying them, and a
 * stand-in voice over her lips is worse than a word heard differently. The claims are the numbers, and those must match.
 */
export function saysScript(said: string, script: string) {
  const want = wordsOf(script), got = wordsOf(said), nums = (w: string[]) => w.filter((x) => /\d/.test(x)).join(" ");
  if (!want.length || got.length > want.length * 1.25 + 3 || nums(got) !== nums(want)) return false;
  return matched(got, want) >= Math.ceil(want.length * 0.7);
}
/** How many of `want`'s words are heard in order when some may be misheard or missing: the longest common run of words. */
function matched(got: string[], want: string[]) {
  const m = got.length, n = want.length, best = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let j = m - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) {
    let v = Math.max(best[j + 1][i], best[j][i + 1]);
    if (got[j] === want[i]) v = Math.max(v, 1 + best[j + 1][i + 1]);
    if (j + 1 < m && got[j] + got[j + 1] === want[i]) v = Math.max(v, 1 + best[j + 2][i + 1]);
    if (i + 1 < n && want[i] + want[i + 1] === got[j]) v = Math.max(v, 2 + best[j + 1][i + 2]);
    best[j][i] = v;
  }
  return best[0][0];
}
/** A take whose words couldn't be heard at all (the check failed): her voice is kept unless the script makes a claim with a number. */
export const uncheckedOk = (script: string) => !wordsOf(script).some((w) => /\d/.test(w));

type Line = { scene: number; text: string; type: string };
/** A filmed take: where each of its lines is said (seconds into the take), and whether its words were heard as written. */
type Took = { file: string; voice: string; length: number; ok: boolean; lines: (Line & { a: number; b: number })[] };
const opening = (effect: string, c: Cast) => {
  const w = words(c);
  return ({
    none: `A handheld selfie: ${w.s} films ${w.o}self at arm's length, ${w.p} arm reaching toward the camera at the edge of the frame, and looks straight into the lens with curious energy, like starting a story for ${w.p} followers.`,
    "millennial-pause": `A handheld selfie: ${w.s} films ${w.o}self at arm's length, ${w.p} arm reaching toward the camera at the edge of the frame. ${w.S} first looks silently into the lens for about one second with a slightly awkward, knowing smile, saying nothing.`,
    // Only a still shot is filmed: the phone being propped up is a camera move computed in code (Propped in src/video/Creator.tsx).
    "genz-shake": `A locked-off shot from a camera resting still on a shelf. The video opens as ${w.s} steps back from the camera into frame, about a metre away, and faces the lens.`,
  } as Record<string, string>)[effect] ?? "";
};
const WORDS_PER_SECOND = 2.7, GAP = 0.55;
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

/** Lines spread over the speech in proportion to their words, when the pauses alone can't tell them apart. */
function byWords(found: [number, number][], words: number[], lead: number, length: number): [number, number][] {
  const a = found.length ? found[0][0] : lead + 0.2, b = found.length ? found[found.length - 1][1] : Math.max(a + 1, length - 0.3);
  const all = words.reduce((x, y) => x + y, 0) || 1;
  let at = a;
  return words.map((w) => { const len = ((b - a) * w) / all, out: [number, number] = [at, at + len]; at += len; return out; });
}

/**
 * Films one take of her saying `lines` in order, finds where each line is said, and evens out her voice over the
 * whole take. Her voice is then played whole: it is never cut into lines. The take's words are checked once.
 */
async function take(n: number, lines: Line[], plan: Plan, image: Buffer | null, signal: AbortSignal): Promise<Took> {
  const lead = n === 0 ? pauseOf(plan) / 30 : 0;
  const script = lines.map((l, i) => `${i + 1}. "${l.text}"`).join(" ");
  const happy = lines.findIndex((l) => l.type === "reward");
  const counts = lines.map((l) => l.text.split(/\s+/).length);
  for (const attempt of [0, 1]) {
    const c = castOf(plan), w = words(c);
    const who = image ? `The same ${w.n} from the image, same place, clothes and voice, keeps talking to the camera, ${plan.effect === "genz-shake" ? "which rests still on the shelf" : `filming ${w.o}self at arm's length`}.` : `${c.person}, in ${c.place}. ${opening(plan.effect, c) || opening("none", c)}`;
    const prompt = `${who} ${w.S} talks to ${w.p} followers about an app ${w.s} just tried, saying exactly these lines in this order and nothing else, clearly and naturally in English, with a short natural pause between lines: ${script}.`
      + (happy >= 0 ? ` When ${w.s} says line ${happy + 1} ${w.s} lights up, genuinely surprised and happy.` : "") + ` ${rules(c)}`;
    const file = await film(`take${n + 1}`, prompt, Math.min(15, Math.ceil(estimate(lines, lead))), image, true, signal);
    // The shot is her phone's own camera, so a take where a phone shows up is never used: filmed again once, then refused.
    if (await phoneInFrame(file, signal)) {
      if (!attempt) { console.log(`Take ${n + 1} shows a phone in frame; filming it again`); continue; }
      throw new CreatorFailed("Both takes showed a phone in frame, so neither is used.");
    }
    const length = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", abs(file)])).stdout.trim()) || 0;
    const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", abs(file), "-vn", "-af", "silencedetect=noise=-32dB:d=0.3", "-f", "null", "-"], { maxBuffer: 1 << 22 });
    // The first part of a take with an effect is the pause or the phone being set down: no line starts before it.
    const found = speechParts(stderr, length).filter(([, b]) => b > lead + 0.2);
    const parts = toLines(found, counts) ?? byWords(found, counts, lead, length);
    // Her voice over the whole take: a gentle compressor, then set to the same level as every other voice line.
    const raw = `audio/voice-creator-${hash("take-v2", file)}.wav`;
    await once(raw, (tmp) => run("ffmpeg", ["-y", "-loglevel", "error", "-i", abs(file), "-vn",
      "-af", "highpass=f=80,acompressor=threshold=-26dB:ratio=3.5:attack=4:release=90:makeup=5,loudnorm=I=-14:TP=-1.2:LRA=7", "-ar", "48000", "-ac", "1", "-f", "wav", tmp]));
    const voice = `audio/voice-creator-${hash("take-v3", file)}.wav`;
    await once(voice, (tmp) => evenOut(abs(raw), tmp));
    console.log(`Take ${n + 1}: ${lines.map((l, i) => `“${l.text}” ${parts[i][0].toFixed(2)}–${parts[i][1].toFixed(2)}s`).join(", ")}`);
    let h = await heard(abs(voice), signal);
    if (!h.said) h = await heard(abs(voice), signal);
    const wanted = lines.map((l) => l.text).join(" ");
    const ok = h.said ? saysScript(h.said, wanted) : uncheckedOk(wanted);
    if (!h.said) console.log(`Take ${n + 1}: her words couldn't be checked; ${ok ? "her voice is kept, since the lines have no number or price" : "a number or price can't be confirmed, so a similar voice reads them"}`);
    else if (!ok) console.log(`Take ${n + 1} is not used for her voice: heard “${h.said}”`);
    else if (!h.clean) console.log(`Take ${n + 1}: some other sound was heard under her voice`);
    return { file, voice: voice, length, ok, lines: lines.map((l, i) => ({ ...l, a: parts[i][0], b: parts[i][1] })) };
  }
  throw new CreatorFailed("The creator take couldn't be made.");
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
type Piece = Plan["creator"]["voice"][number];
/**
 * Her takes on the video's timeline, one after the other, each played whole. If her voice runs longer than the
 * chosen length, the longest silences between her lines are shortened, at a change of scene: never a word, and the
 * shot of her face always shows the take at the moment its voice is playing. Returns where each line is heard, which the scenes are then timed to.
 */
type Heard = { scene: number; t: number; e: number; piece: number; first: boolean };
export function placeVoice(takes: Took[], plan: Plan, extra = 0): { pieces: Piece[]; heardAt: Heard[] } {
  const types = scenes(plan).map((x) => x.type);
  const span = (t: Took, i: number) => {
    const from = i === 0 ? 0 : Math.max(0, t.lines[0].a - 0.12);
    return { from, end: Math.min(t.length, t.lines[t.lines.length - 1].b + 0.35) };
  };
  const long = takes.reduce((n, t, i) => { const x = span(t, i); return n + x.end - x.from + 0.15; }, 0);
  let over = long - (plan.seconds - 0.7) + extra;
  const cuts = new Set<string>();
  const gaps = takes.flatMap((t, i) => t.lines.map((l, j) => ({ key: `${i}:${j}`, gap: j ? l.a - t.lines[j - 1].b : 0, type: types[l.scene] })))
    .filter((g) => g.gap > 0.6 && g.type !== "hook").sort((x, y) => y.gap - x.gap);
  for (const g of gaps) if (over > 0) { cuts.add(g.key); over -= g.gap - 0.45; }
  const pieces: Piece[] = [], heardAt: Heard[] = [];
  let at = 0;
  takes.forEach((t, i) => {
    const { from, end } = span(t, i);
    let segFrom = from, segAt = at, said: Piece["lines"] = [];
    const close = (to: number) => { if (t.ok && said.length) pieces.push({ take: t.file, file: t.voice, at: r3(segAt), from: r3(segFrom), seconds: r3(to - segFrom), lines: said }); };
    t.lines.forEach((l, j) => {
      if (cuts.has(`${i}:${j}`)) {
        const stop = t.lines[j - 1].b + 0.2;
        close(stop);
        segAt += stop - segFrom; segFrom = l.a - 0.25; said = [];
      }
      const when = segAt + l.a - segFrom;
      heardAt.push({ scene: l.scene, t: when, e: when + l.b - l.a, piece: pieces.length, first: !t.ok || !said.length });
      said.push({ scene: l.scene, text: l.text, start: r3(l.a) });
    });
    close(end);
    at = segAt + end - segFrom + 0.15;
  });
  return { pieces, heardAt };
}

/** Her voice placed and the scenes timed to it, within 20 seconds where shorter silences allow. */
export function fitVoice(takes: Took[], plan: Plan): Plan {
  // First with screens waiting for the next take where they are too short to read; if that runs past 20 seconds,
  // her voice runs on over the next screen instead.
  let out = plan;
  for (const wait of [true, false]) {
    let extra = 0;
    for (let i = 0; i < 4; i++) {
      const { pieces, heardAt } = placeVoice(takes, plan, extra);
      out = retime({ ...plan, creator: { ...plan.creator, voice: pieces } }, heardAt, wait);
      const secs = totalSeconds(out);
      if (secs <= 20.05) return out;
      extra += secs - 20 + 0.05;
    }
  }
  return out;
}

/**
 * Scenes timed to her voice: each starts just before its line is heard (her face a beat earlier for the payoff).
 * A screen too short to read waits: if the next line starts a stretch of her voice, that stretch and all after it
 * start later, in a silence over an app screen. Inside a stretch her voice runs on over the next screen.
 */
export function retime(plan: Plan, heardList: Heard[], wait = true): Plan {
  const p = structuredClone(plan), all = scenes(plan), n = p.steps.length, heardAt = heardList.map((h) => ({ ...h }));
  const lim = { hook: [2, 6], step: [2.4, 6], reward: [2, 5], cta: [2, 5] } as const;
  const get = (k: number) => (k === 0 ? p.hook.duration : k <= n ? p.steps[k - 1].duration : k === n + 1 ? p.reward.duration : p.cta.duration);
  const set = (k: number, v: number) => { if (k === 0) p.hook.duration = v; else if (k <= n) p.steps[k - 1].duration = v; else if (k === n + 1) p.reward.duration = v; else p.cta.duration = v; };
  const startOf = (k: number) => { const h = heardAt.find((x) => x.scene === k); return h ? h.t - (all[k].type === "reward" ? 0.35 : 0.12) : null; };
  const d: number[] = [];
  let at = 0;
  for (let k = 0; k < all.length; k++) {
    const [lo, hi] = lim[all[k].type], h = heardAt.find((x) => x.scene === k);
    let next = k + 1 < all.length ? startOf(k + 1) : null;
    const nh = heardAt.findIndex((x) => x.scene === k + 1);
    if (wait && next != null && next - at < lo && nh >= 0 && heardAt[nh].first) {
      const wait = lo - (next - at);
      for (const x of heardAt.slice(nh)) { x.t += wait; x.e += wait; }
      p.creator.voice.forEach((v, i) => { if (i >= heardAt[nh].piece) v.at = r3(v.at + wait); });
      next += wait;
    }
    const want = k === all.length - 1 ? (h ? h.e + 0.8 - at : get(k)) : next != null ? next - at : get(k);
    d.push(Math.round(Math.min(hi, Math.max(lo, want)) * 10) / 10); at += d[k];
  }
  // At least the chosen length where the end card can hold it, and never under 15 seconds.
  let total = d.reduce((x, y) => x + y, 0);
  for (const [k, goal] of [[all.length - 1, plan.seconds], ...[...all.keys()].reverse().map((k) => [k, 15])] as [number, number][]) {
    if (total >= goal - 0.05) continue;
    const add = Math.min(lim[all[k].type][1] - d[k], goal - total);
    if (add > 0) { d[k] = Math.round((d[k] + add) * 10) / 10; total = d.reduce((x, y) => x + y, 0); }
  }
  d.forEach((v, k) => set(k, v));
  return p;
}

/** Gives a scene at least `need` seconds, taken from the steps (never below 2.4 s each), so the length stays as chosen. */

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
    const takes = [one, ...more];
    const said = takes.filter((t) => t.ok).flatMap((t) => t.lines.map((l) => ({ ...l, take: t.file })));
    const verdict = said.find((l) => l.type === "reward");
    const out = fitVoice(takes, { ...plan, creator: {
      hook: one.file, verdict: verdict?.take ?? null, broll, face, verdictAt: verdict ? Math.max(0, verdict.a - 0.35) : 0, lines: [], voice: [],
    } });
    const pieces = out.creator.voice;
    console.log(`Her voice: ${pieces.map((v) => `${v.take.split("/").pop()} ${v.from.toFixed(2)}s+${v.seconds.toFixed(2)}s at ${v.at.toFixed(2)}s`).join(", ")}; video ${out.hook.duration}+${out.steps.map((x) => x.duration).join("+")}+${out.reward.duration}+${out.cta.duration}s`);
    if (said.length < lines.length) onStep(`Her own voice says ${said.length} of ${lines.length} lines; a similar voice reads the rest`);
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
