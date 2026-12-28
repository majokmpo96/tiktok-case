// The AI-generated creator in the creator review: her take, room b-roll and a still. Only server-made files, never an
// upload: no app UI is drawn here. The take is always muted: her voice plays from the lines cut out of it (Sound.tsx),
// and both keep to the timeline within a few frames in the preview, so her lips and voice stay together.
// The Millennial pause is filmed into the take. The Gen Z shake is not left to the video model: it films a still shot,
// and Propped below moves that footage the way a phone moves while it is propped up. It moves only her footage,
// never an app screen.
import React from "react";
import { AbsoluteFill, Img, OffthreadVideo, interpolate, Easing, useCurrentFrame } from "remotion";
import { FPS } from "../plan";

/** How far her video or voice may drift from the timeline in the preview before it is put back, in seconds. */
export const LIP_SYNC = 0.08;
const fill: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };

const Footage: React.FC<{ src: string; from: number }> = ({ src, from }) => (
  <OffthreadVideo src={src} muted trimBefore={Math.round(from * FPS)} style={fill} pauseWhenBuffering acceptableTimeShiftInSeconds={LIP_SYNC} />
);

/** Frames the phone takes to be propped up and come to rest (pauseOf for the Gen Z shake). */
export const PROP_FRAMES = 36;

/**
 * Where the phone points, frame by frame, while it is propped up: tilted in her hand, swung up against the shelf,
 * a small knock as it lands, then a wobble that dies away. Rotation in degrees, offsets in % of the frame.
 * Exactly still from PROP_FRAMES on.
 */
export function propAt(f: number): { rot: number; x: number; y: number } {
  if (f >= PROP_FRAMES) return { rot: 0, x: 0, y: 0 };
  const swing = { easing: Easing.out(Easing.cubic), extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
  if (f < 9) return { rot: interpolate(f, [0, 9], [-16, -7], swing), x: interpolate(f, [0, 9], [-5, 1.5], swing), y: interpolate(f, [0, 9], [17, 6], swing) };
  const land = { easing: Easing.inOut(Easing.quad), extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
  if (f < 15) return { rot: interpolate(f, [9, 15], [-7, 3], land), x: interpolate(f, [9, 15], [1.5, 0], land), y: interpolate(f, [9, 15], [6, -1.5], land) };
  // Landed: a damped wobble, about five swings a second.
  const t = (f - 15) / 30, fade = Math.exp(-5.8 * t) * (1 - (f - 15) / (PROP_FRAMES - 15));
  return { rot: 3 * fade * Math.cos(2 * Math.PI * 5 * t), x: 0, y: -1.5 * fade * Math.cos(2 * Math.PI * 5 * t + 0.6) };
}

/**
 * Her take seen through the phone as it is propped up: zoomed only as far as the tilt needs to keep the edges covered.
 * It takes her clip by name, never other content, so the move and its blur can only ever touch her footage.
 */
export const Propped: React.FC<{ files: string; file: string }> = ({ files, file }) => {
  // The same elements on every frame, still or moving: a change of structure would load her video again in the preview
  // and put it out of step with her voice.
  const f = Math.min(useCurrentFrame(), PROP_FRAMES);
  const shot = <CreatorShot files={files} file={file} from={0} />;
  const { rot, x, y } = propAt(f), was = propAt(Math.max(0, f - 1));
  const a = (Math.abs(rot) * Math.PI) / 180;
  const cover = Math.cos(a) + (1920 / 1080) * Math.sin(a) + (2 * Math.abs(y)) / 100 + (2 * Math.abs(x)) / 100;
  // Motion blur from how fast it moves; the exposure settles as the phone comes to rest.
  const speed = Math.abs(rot - was.rot) + Math.abs(y - was.y) + Math.abs(x - was.x);
  const blur = f >= PROP_FRAMES ? 0 : Math.min(9, speed * 1.6), light = interpolate(f, [0, 15], [1.22, 1], { extrapolateRight: "clamp" });
  // Her hand lets go of the phone, close to the lens and out of focus, at the bottom corner.
  const hand = interpolate(f, [7, 11, 16, 20], [0, 0.85, 0.85, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return <AbsoluteFill style={{ overflow: "hidden" }}>
    <AbsoluteFill style={f >= PROP_FRAMES ? {} : { transform: `translate(${x}%, ${y}%) rotate(${rot}deg) scale(${Math.max(1, cover)})`, filter: `blur(${blur.toFixed(1)}px) brightness(${light.toFixed(3)})` }}>{shot}</AbsoluteFill>
    {hand > 0 && <div style={{ position: "absolute", right: -260, bottom: interpolate(f, [7, 20], [-420, -620]), width: 760, height: 760, borderRadius: "50%", background: "radial-gradient(circle at 40% 40%, rgba(196,140,112,.95), rgba(120,78,60,.9) 55%, rgba(60,38,30,0) 72%)", filter: "blur(40px)", opacity: hand }} />}
  </AbsoluteFill>;
};

/** Her take, from `from` seconds in. */
export const CreatorShot: React.FC<{ files: string; file: string; from: number }> = ({ files, file, from }) => (
  <AbsoluteFill><Footage src={files + file} from={from} /></AbsoluteFill>
);

export const CreatorBroll: React.FC<{ files: string; file: string }> = ({ files, file }) => (
  <AbsoluteFill>
    <Footage src={files + file} from={0} />
    <AbsoluteFill style={{ background: "rgba(10,10,14,.42)" }} />
  </AbsoluteFill>
);

/** The creator in a small circle, as in a reaction video. Drawn under the app screen, so it never covers it. */
export const CreatorPip: React.FC<{ files: string; file: string; ring: string }> = ({ files, file, ring }) => (
  <div style={{ position: "absolute", left: 52, bottom: 70, width: 210, height: 210, borderRadius: 999, overflow: "hidden", border: `7px solid ${ring}`, boxShadow: "0 12px 40px rgba(0,0,0,.45)" }}>
    <Img src={files + file} style={{ ...fill, objectPosition: "50% 28%" }} />
  </div>
);
