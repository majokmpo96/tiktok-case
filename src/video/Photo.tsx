/**
 * A photo of hands holding a phone, made by an image model with a blank green screen. It is only a backdrop:
 * it never shows app UI. A black panel covers the green screen, and LockedScreen draws the real UI on top of it.
 * server/lock.test.ts checks that this file never touches an uploaded screen.
 */
import React from "react";
import { Img } from "remotion";
import { H, W } from "../plan";
import type { Photo } from "../timeline";

export const PhotoBackdrop: React.FC<{ photo: Photo; files: string; dy: number }> = ({ photo, files, dy }) => {
  const s = photo.screen, pad = 3;
  return <>
    <Img src={files + photo.file} style={{ position: "absolute", left: 0, top: dy, width: W, height: H }} />
    <div style={{ position: "absolute", left: s.x - pad, top: s.y + dy - pad, width: s.w + 2 * pad, height: s.h + 2 * pad, borderRadius: s.w * 0.06, background: "#000" }} />
    {/* Shade at the top, so white captions stay readable on any photo. */}
    <div style={{ position: "absolute", left: 0, right: 0, top: dy, height: 620, background: "linear-gradient(180deg, rgba(0,0,0,.62) 0%, rgba(0,0,0,0) 100%)" }} />
  </>;
};

/** A ring where the tap lands, for photo moments, which have no drawn thumb. */
export const TapRing: React.FC<{ t: number; tap: number; target: { x: number; y: number } | null }> = ({ t, tap, target }) => {
  const p = (t - tap + 4) / 14;
  if (!target || p < 0 || p > 1) return null;
  const r = 26 + p * 46;
  return <div style={{ position: "absolute", left: target.x - r, top: target.y - r, width: 2 * r, height: 2 * r, borderRadius: 999, border: "6px solid rgba(255,255,255,.95)", opacity: 1 - p, boxShadow: "0 0 0 3px rgba(0,0,0,.25)" }} />;
};

/** A full-frame photo of the problem, with a slow push-in. It has no phone and no app in it. */
export const StoryPhoto: React.FC<{ file: string; t: number; frames: number }> = ({ file, t, frames }) => {
  const k = 1.04 + 0.08 * Math.min(1, Math.max(0, t / frames));
  return <>
    <Img src={file} style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: `scale(${k})` }} />
    <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 900, background: "linear-gradient(180deg, rgba(0,0,0,.55) 0%, rgba(0,0,0,0) 100%)" }} />
  </>;
};
