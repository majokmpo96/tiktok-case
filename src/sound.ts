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
export const musicOf = (p: Plan): Mood | null => (p.audio.music === "off" ? null : p.audio.music === "auto" ? AUTO[p.template].music : p.audio.music);
export const voiceOf = (p: Plan): Voice | null => (p.audio.voice === "off" ? null : p.audio.voice === "auto" ? AUTO[p.template].voice : p.audio.voice);
export const autoOf = (t: TemplateId) => AUTO[t];

/** Text read aloud: emoji, symbols and quote marks out; prices and words stay as written on screen. */
export const speakable = (t: string) => t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/["“”«»]/g, "").replace(/\s+/g, " ").trim();

/** Scenes the creator says on camera, in the clip's own voice: only while the transcription matches the current text. */
export function nativeScenes(plan: Plan): number[] {
  if (plan.template !== "in-use") return [];
  const all = scenes(plan), out: number[] = [];
  const hook = all.findIndex((s) => s.type === "hook"), reward = all.findIndex((s) => s.type === "reward");
  if (plan.creator.hook && plan.creator.hookSays && plan.creator.hookSays === speakable(plan.hook.text)) out.push(hook);
  if (plan.creator.verdict && plan.creator.verdictSays && plan.creator.verdictSays === speakable(plan.reward.text)) out.push(reward);
  return out;
}

/** One line per scene: the hook, each step's caption, the payoff and the closing line, less what the creator says. */
export function spoken(plan: Plan): { scene: number; text: string }[] {
  const native = nativeScenes(plan);
  return scenes(plan).map((s, scene) => {
    const raw = s.type === "hook" ? plan.hook.text : s.type === "step" ? s.step.caption : s.type === "reward" ? plan.reward.text : plan.cta.text;
    return { scene, text: speakable(raw) };
  }).filter((l) => /[\p{L}\p{N}]/u.test(l.text) && !native.includes(l.scene));
}

/** File names carry what they were made for: audio/music-<mood>-<hash>.mp3, audio/voice-<voice>-<hash>.wav. */
export const madeFor = (file: string) => file.split("/").pop()!.split("-")[1] ?? "";

/** True when the plan's clips match its current choices and text, so nothing needs making again. */
export function audioReady(plan: Plan): boolean {
  const mood = musicOf(plan), voice = voiceOf(plan), want = voice ? spoken(plan) : [];
  const bedOk = mood ? !!plan.audio.bed && madeFor(plan.audio.bed) === mood : !plan.audio.bed;
  const linesOk = plan.audio.lines.length === want.length
    && want.every((w) => plan.audio.lines.some((l) => l.scene === w.scene && l.text === w.text && madeFor(l.file) === voice));
  return bedOk && linesOk;
}
