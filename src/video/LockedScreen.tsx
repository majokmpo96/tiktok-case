/**
 * The locked layer: the only component allowed to put app UI on screen.
 * It takes a source and a rectangle. There is no prop for filters, tints, text or non-uniform scaling,
 * so no plan, person or model can ask for them. server/lock.test.ts fails if UI is drawn anywhere else.
 */
import React from "react";
import { Freeze, Img, OffthreadVideo } from "remotion";
import { FPS, type Asset } from "../plan";
import { BEZEL, RADIUS, baseRect, type Rect } from "../timeline";

type Source = Asset & { url: string };
const fill: React.CSSProperties = { position: "absolute", left: 0, top: 0, width: "100%", height: "100%", display: "block", objectFit: "contain" };

const Pixels: React.FC<{ a: Source; time: number; frozen?: boolean }> = ({ a, time, frozen }) => {
  if (a.kind === "image") return <Img src={a.url} style={fill} />;
  const video = <OffthreadVideo src={a.url} muted trimBefore={Math.round(time * FPS)} style={fill} toneMapped={false} />;
  return frozen ? <Freeze frame={0}>{video}</Freeze> : video;
};

export const LockedScreen: React.FC<{
  a: Source; rect: Rect; time: number; frozen?: boolean;
  /** 1 → 0 while this screen slides in over the previous one. */
  slide?: number; previous?: { a: Source; time: number } | null;
}> = ({ a, rect, time, frozen, slide = 0, previous }) => {
  const k = rect.w / baseRect(a).w;
  const moving = slide > 0.002;
  return (
    <>
      <div style={{
        position: "absolute", left: rect.x - BEZEL * k, top: rect.y - BEZEL * k,
        width: rect.w + 2 * BEZEL * k, height: rect.h + 2 * BEZEL * k,
        borderRadius: (RADIUS + BEZEL) * k, background: "#0B0B0D", boxShadow: "0 30px 70px rgba(0,0,0,.28)",
      }} />
      <div style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.w, height: rect.h, borderRadius: RADIUS * k, overflow: "hidden", background: "#000" }}>
        {moving && previous && <div style={{ position: "absolute", inset: 0, transform: `translateX(${(slide - 1) * 30}%)` }}><Pixels a={previous.a} time={previous.time} frozen /></div>}
        <div style={{ position: "absolute", inset: 0, transform: moving ? `translateX(${slide * 100}%)` : undefined }}><Pixels a={a} time={time} frozen={frozen} /></div>
      </div>
    </>
  );
};
