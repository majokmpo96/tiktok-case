// Music bed and voiceover. Plays only clips made from each scene's current text, so an edited caption is never
// read with its old words. The music drops under the voice and fades in and out.
import React from "react";
import { Audio, Sequence, interpolate } from "remotion";
import { FPS, pauseOf, type Plan } from "../plan";
import { LIP_SYNC } from "./Creator";
import { creatorLine, madeFor, musicOf, spoken, ttsVoiceOf, voiced, voicePieces } from "../sound";
import { scenes, totalFrames } from "../timeline";

/** Frames of media loaded ahead of time in the preview. */
export const PRELOAD = 45;
const LEAD = 5; // frames into a scene before its line starts

/**
 * Where each spoken line plays, in frames. Her own lines start where she says them in the shot and always play to
 * their end at her own speed, even past the end of their scene: cut or sped up, they would lose words or her lips.
 * Stock lines wait for the Millennial pause or the phone being propped up, and fit their scene, read a little faster
 * if they must.
 */
export function placeLines(plan: Plan) {
  const all = scenes(plan), total = totalFrames(plan), stock = ttsVoiceOf(plan);
  // Each scene's line: the creator's own take when there is one for its current text, else the stock voice's clip.
  const said = spoken(plan).flatMap((w) => {
    // Lines in her takes play with the take itself, below.
    if (!all[w.scene] || voiced(plan, w.scene, w.text)) return [];
    const own = creatorLine(plan, w.scene, w.text);
    if (own) return [{ ...own, own: true }];
    const made = stock ? plan.audio.lines.find((l) => l.scene === w.scene && l.text === w.text && madeFor(l.file) === stock) : null;
    return made ? [{ ...made, lead: null, own: false }] : [];
  });
  return said.map((l) => {
    const s = all[l.scene], lead = l.lead != null ? Math.round(l.lead * FPS) : LEAD + (s.type === "hook" ? pauseOf(plan) : 0), room = Math.max(0.5, (s.frames - lead - 4) / FPS);
    const rate = l.own ? 1 : Math.min(1.3, Math.max(1, l.seconds / room)), from = s.from + lead;
    const length = Math.ceil((l.seconds / rate) * FPS);
    const frames = Math.max(1, Math.min(total - from, l.own ? length + 2 : s.frames - lead));
    return { ...l, from, frames, rate, end: from + Math.min(length, frames) };
  });
}

export function Soundtrack({ plan, files }: { plan: Plan; files: string }) {
  const total = totalFrames(plan), mood = musicOf(plan);
  const lines = placeLines(plan);
  // Her takes, each played whole from its own sound, where it sits in the video.
  const takes = voicePieces(plan).map((v, i) => ({ ...v, key: `take-${i}`, start: Math.round(v.at * FPS), frames: Math.max(1, Math.min(total - Math.round(v.at * FPS), Math.ceil(v.seconds * FPS))) }));
  const talk = [...lines, ...takes.map((v) => ({ from: v.start, end: v.start + v.frames }))];
  const duck = (f: number) => {
    let d = 0;
    for (const l of talk) {
      const gap = f < l.from ? l.from - f : f > l.end ? f - l.end : 0;
      d = Math.max(d, 1 - Math.min(1, gap / 8));
    }
    return d;
  };
  const bed = mood && plan.audio.bed && madeFor(plan.audio.bed) === mood ? plan.audio.bed : null;
  return <>
    {bed && <Audio src={files + bed} volume={(f) => {
      const fade = interpolate(f, [0, 8, total - 30, total - 1], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
      // Music well under the voice, and lower still while anyone speaks.
      return fade * interpolate(duck(f), [0, 1], [0.32, 0.1]);
    }} />}
    {/* Each line is loaded a second and a half before it plays: in the preview, a line fetched only when it starts
        would come in late and out of step with her lips. */}
    {takes.map((v) => <Sequence key={v.key} from={v.start} durationInFrames={v.frames} premountFor={PRELOAD}>
      <Audio src={files + v.file} trimBefore={Math.round(v.from * FPS)} volume={1} pauseWhenBuffering acceptableTimeShiftInSeconds={LIP_SYNC} />
    </Sequence>)}
    {lines.map((l) => <Sequence key={l.scene} from={l.from} durationInFrames={l.frames} premountFor={PRELOAD}>
      <Audio src={files + l.file} playbackRate={l.rate} volume={1} {...(l.own ? { pauseWhenBuffering: true, acceptableTimeShiftInSeconds: LIP_SYNC } : {})} />
    </Sequence>)}
  </>;
}
