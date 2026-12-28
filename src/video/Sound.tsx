// Music bed and voiceover. Plays only clips made from each scene's current text, so an edited caption is never
// read with its old words. The music drops under the voice and fades in and out.
import React from "react";
import { Audio, Sequence, interpolate } from "remotion";
import { FPS, pauseOf, type Plan } from "../plan";
import { LIP_SYNC } from "./Creator";
import { creatorLine, madeFor, musicOf, spoken, ttsVoiceOf } from "../sound";
import { scenes, totalFrames } from "../timeline";

const LEAD = 5; // frames into a scene before its line starts

export function Soundtrack({ plan, files }: { plan: Plan; files: string }) {
  const all = scenes(plan), total = totalFrames(plan), stock = ttsVoiceOf(plan), mood = musicOf(plan);
  // Each scene's line: the creator's own take when there is one for its current text, else the stock voice's clip.
  const said = spoken(plan).flatMap((w) => {
    if (!all[w.scene]) return [];
    const own = creatorLine(plan, w.scene, w.text);
    if (own) return [{ ...own, own: true }];
    const made = stock ? plan.audio.lines.find((l) => l.scene === w.scene && l.text === w.text && madeFor(l.file) === stock) : null;
    return made ? [{ ...made, lead: null, own: false }] : [];
  });
  const lines = said.map((l) => {
    // Her own lines start where she says them in the shot, in sync with her lips. Stock lines wait for the
    // Millennial pause or the phone being propped up.
    const s = all[l.scene], lead = l.lead != null ? Math.round(l.lead * FPS) : LEAD + (s.type === "hook" ? pauseOf(plan) : 0), room = Math.max(0.5, (s.frames - lead - 4) / FPS);
    // A long stock line is read a little faster, never cut mid-word if it fits. Her own lines always play at her
    // own speed: faster, they would run ahead of her lips.
    const rate = l.own ? 1 : Math.min(1.3, Math.max(1, l.seconds / room));
    return { ...l, from: s.from + lead, frames: s.frames - lead, rate, end: s.from + lead + Math.ceil((l.seconds / rate) * FPS) };
  });
  const talk = lines;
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
    {lines.map((l) => <Sequence key={l.scene} from={l.from} durationInFrames={l.frames} layout="none">
      <Audio src={files + l.file} playbackRate={l.rate} volume={1} {...(l.own ? { pauseWhenBuffering: true, acceptableTimeShiftInSeconds: LIP_SYNC } : {})} />
    </Sequence>)}
  </>;
}
