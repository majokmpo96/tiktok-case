// Music bed and voiceover. Plays only clips made from each scene's current text, so an edited caption is never
// read with its old words. The music drops under the voice and fades in and out.
import React from "react";
import { Audio, Sequence, interpolate } from "remotion";
import { FPS, pauseOf, type Plan } from "../plan";
import { madeFor, musicOf, nativeScenes, spoken, voiceOf } from "../sound";
import { scenes, totalFrames } from "../timeline";

const LEAD = 5; // frames into a scene before its line starts

export function Soundtrack({ plan, files }: { plan: Plan; files: string }) {
  const all = scenes(plan), total = totalFrames(plan), voice = voiceOf(plan), mood = musicOf(plan);
  const now = new Map(spoken(plan).map((l) => [l.scene, l.text]));
  const said = voice ? plan.audio.lines.filter((l) => now.get(l.scene) === l.text && madeFor(l.file) === voice && all[l.scene]) : [];
  const lines = said.map((l) => {
    // The Millennial pause keeps the hook silent for its first second.
    const s = all[l.scene], lead = LEAD + (s.type === "hook" ? pauseOf(plan) : 0), room = Math.max(0.5, (s.frames - lead - 4) / FPS);
    const rate = Math.min(1.3, Math.max(1, l.seconds / room)); // a long line is read a little faster, never cut mid-word if it fits
    return { ...l, from: s.from + lead, frames: s.frames - lead, rate, end: s.from + lead + Math.ceil((l.seconds / rate) * FPS) };
  });
  // The creator's own voice counts as speech too, so the music drops under it.
  const talk = [...lines, ...nativeScenes(plan).map((i) => ({ from: all[i].from, end: all[i].from + all[i].frames }))];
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
      return fade * interpolate(duck(f), [0, 1], [0.55, 0.2]);
    }} />}
    {lines.map((l) => <Sequence key={l.scene} from={l.from} durationInFrames={l.frames} layout="none">
      <Audio src={files + l.file} playbackRate={l.rate} volume={1} />
    </Sequence>)}
  </>;
}
