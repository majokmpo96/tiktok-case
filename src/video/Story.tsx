/**
 * The story format's opening: a Veo clip or a Gemini photo of the everyday problem. No phone, no app, no faces.
 * Only files the server made under photos/ reach here (src/plan.ts checks the path), never an uploaded screen.
 * server/lock.test.ts checks that this file never touches an uploaded screen.
 */
import React from "react";
import { Img, OffthreadVideo } from "remotion";
import { H, W } from "../plan";

const fill: React.CSSProperties = { position: "absolute", left: 0, top: 0, width: W, height: H, objectFit: "cover" };

/** A full-frame clip or photo of the problem, with a slow push-in, and shade so white captions stay readable. */
export const StoryShot: React.FC<{ files: string; file: string; t: number; frames: number }> = ({ files, file, t, frames }) => {
  const k = 1.02 + 0.06 * Math.min(1, Math.max(0, t / frames));
  return <>
    <div style={{ ...fill, transform: `scale(${k})` }}>
      {file.endsWith(".mp4") ? <OffthreadVideo src={files + file} muted style={fill} /> : <Img src={files + file} style={fill} />}
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 900, background: "linear-gradient(180deg, rgba(0,0,0,.55) 0%, rgba(0,0,0,0) 100%)" }} />
  </>;
};

/** A still stock photo behind a format's phone: blurred, dimmed, and never animated, so the encoder keeps the UI sharp. */
export const Backdrop: React.FC<{ files: string; file: string; dim: number }> = ({ files, file, dim }) => <>
  <Img src={files + file} style={fill} />
  <div style={{ ...fill, background: `rgba(0,0,0,${dim})` }} />
</>;
