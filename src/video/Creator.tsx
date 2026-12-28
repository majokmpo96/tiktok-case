// The AI-generated creator in the creator review: her take, room b-roll and a still. Only server-made files, never an
// upload: no app UI is drawn here. The take is always muted: her voice plays from the lines cut out of it (Sound.tsx).
// Effects such as Gen Z shake are filmed into the take itself, never added here.
import React from "react";
import { AbsoluteFill, Img, OffthreadVideo } from "remotion";
import { FPS } from "../plan";

const fill: React.CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };

const Footage: React.FC<{ src: string; from: number }> = ({ src, from }) => (
  <OffthreadVideo src={src} muted trimBefore={Math.round(from * FPS)} style={fill} />
);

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
