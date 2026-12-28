// What the voiceover says and which music and voice a plan uses. Shared by the server (which makes the files)
// and the video (which plays only clips made from the scene's current text).
import type { Plan, TemplateId } from "./plan";
import { scenes } from "./timeline";

type Mood = "upbeat" | "chill" | "cinematic";
type Voice = "upbeat" | "friendly" | "warm";
const AUTO: Record<TemplateId, { music: Mood; voice: Voice }> = {
  steps: { music: "chill", voice: "friendly" },
  "in-use": { music: "upbeat", voice: "upbeat" },
  everyday: { music: "cinematic", voice: "warm" },
};
/** Creator review: lines the creator's own take doesn't cover are read by the closest stock voice (a warm female voice). */
/** A similar stock voice for the lines the creator didn't say on camera: a man's for a man, a woman's otherwise. */
export const standInFor = (p: Plan): Voice => (p.cast?.gender === "man" ? "friendly" : "warm");
const hasTake = (p: Plan) => p.template === "in-use" && p.creator.lines.length > 0;
export const musicOf = (p: Plan): Mood | null => (p.audio.music === "off" ? null : p.audio.music === "auto" ? AUTO[p.template].music : p.audio.music);
/** The voice the video speaks in. In a creator review with a take, Auto (or Creator) is her own voice. */
export const voiceOf = (p: Plan): Voice | "creator" | null => {
  const v = p.audio.voice;
  if (v === "off") return null;
  if (v === "auto" || v === "creator") return hasTake(p) ? "creator" : AUTO[p.template].voice;
  return v;
};
/** The stock voice the server makes lines in: the chosen one, or the creator's stand-in. */
export const ttsVoiceOf = (p: Plan): Voice | null => { const v = voiceOf(p); return v === "creator" ? standInFor(p) : v; };
export const autoOf = (t: TemplateId) => AUTO[t];

/** Text read aloud: emoji, symbols and quote marks out; prices and words stay as written on screen. */
export const speakable = (t: string) => t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/["“”«»]/g, "").replace(/\s+/g, " ").trim();

/** One line per scene: the hook, each step's caption, the payoff and the closing line. */
export function spoken(plan: Plan): { scene: number; text: string }[] {
  return scenes(plan).map((s, scene) => {
    const raw = s.type === "hook" ? plan.hook.text : s.type === "step" ? s.step.caption : s.type === "reward" ? plan.reward.text : plan.cta.text;
    return { scene, text: speakable(raw) };
  }).filter((l) => /[\p{L}\p{N}]/u.test(l.text));
}

/** The creator's own take of a line, while its text is still the scene's current text. */
export const creatorLine = (plan: Plan, scene: number, text: string) =>
  voiceOf(plan) === "creator" ? plan.creator.lines.find((l) => l.scene === scene && l.text === text) ?? null : null;

/** Lines the server makes with a stock voice: all of them, or in a creator review those her take doesn't cover. */
export const ttsWanted = (plan: Plan) => (ttsVoiceOf(plan) ? spoken(plan).filter((l) => !creatorLine(plan, l.scene, l.text)) : []);

/** File names carry what they were made for: audio/music-<mood>-<hash>.mp3, audio/voice-<voice>-<hash>.wav. */
export const madeFor = (file: string) => file.split("/").pop()!.split("-")[1] ?? "";

/** True when the plan's clips match its current choices and text, so nothing needs making again. */
export function audioReady(plan: Plan): boolean {
  const mood = musicOf(plan), voice = ttsVoiceOf(plan), want = ttsWanted(plan);
  const bedOk = mood ? !!plan.audio.bed && madeFor(plan.audio.bed) === mood : !plan.audio.bed;
  const linesOk = plan.audio.lines.length === want.length
    && want.every((w) => plan.audio.lines.some((l) => l.scene === w.scene && l.text === w.text && madeFor(l.file) === voice));
  return bedOk && linesOk;
}
