// Clips and a still of the AI-generated creator in the creator review. Only server-made files, never an upload:
// no app UI is drawn here. The clip's own voice plays only when the plan says it speaks the current line.
import React from "react";
import { AbsoluteFill, Img, OffthreadVideo, useCurrentFrame } from "remotion";

const fill: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };
const BEAT = 18; // frames between zoom punches

/**
 * Gen Z shake: a zoom punch at the cut and on every beat, with a short handheld shake after each one. It moves only
 * the creator's own footage; the app screens are drawn above it, still and exact. Always zoomed in a little, so the
 * frame's edges never show.
 */
function shakeAt(f: number): string {
  const since = f % BEAT, n = Math.floor(f / BEAT);
  const punch = since < 3 ? since / 3 : Math.max(0, 1 - (since - 3) / 9);
  const shake = Math.max(0, 1 - since / 10);
  const wob = (k: number) => Math.sin((f + n * 7) * k) * shake;
  return `translate(${(wob(2.3) * 22).toFixed(1)}px, ${(wob(3.1) * 16).toFixed(1)}px) rotate(${(wob(1.7) * 1.6).toFixed(2)}deg) scale(${(1.08 + 0.1 * punch).toFixed(3)})`;
}

const Footage: React.FC<{ src: string; muted: boolean; shake: boolean }> = ({ src, muted, shake }) => {
  const f = useCurrentFrame();
  return <AbsoluteFill style={shake ? { transform: shakeAt(f) } : undefined}><OffthreadVideo src={src} muted={muted} style={fill} /></AbsoluteFill>;
};

export const CreatorShot: React.FC<{ files: string; file: string; voice: boolean; shake?: boolean }> = ({ files, file, voice, shake = false }) => (
  <AbsoluteFill style={{ overflow: "hidden" }}><Footage src={files + file} muted={!voice} shake={shake} /></AbsoluteFill>
);

export const CreatorBroll: React.FC<{ files: string; file: string; shake?: boolean }> = ({ files, file, shake = false }) => (
  <AbsoluteFill style={{ overflow: "hidden" }}>
    <Footage src={files + file} muted shake={shake} />
    <AbsoluteFill style={{ background: "rgba(10,10,14,.42)" }} />
  </AbsoluteFill>
);

/** The creator in a small circle, as in a reaction video. Drawn under the app screen, so it never covers it. */
export const CreatorPip: React.FC<{ files: string; file: string; ring: string }> = ({ files, file, ring }) => (
  <div style={{ position: "absolute", left: 52, bottom: 70, width: 210, height: 210, borderRadius: 999, overflow: "hidden", border: `7px solid ${ring}`, boxShadow: "0 12px 40px rgba(0,0,0,.45)" }}>
    <Img src={files + file} style={{ ...fill, objectPosition: "50% 28%" }} />
  </div>
);
