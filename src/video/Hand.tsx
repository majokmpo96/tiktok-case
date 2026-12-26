/**
 * An illustrated hand holding the phone. The palm and fingers sit behind the phone, so they never cover the screen;
 * only the thumb comes in front, and only while it taps. At rest it lies outside the screen's edge.
 */
import React from "react";
import { SKINS, type Skin } from "../plan";
import { BEZEL, anim, type Rect } from "../timeline";

const shade = (skin: Skin) => SKINS[skin];

export const HandBack: React.FC<{ rect: Rect; skin: Skin }> = ({ rect, skin }) => {
  const [tone, dark] = shade(skin);
  const o = { x: rect.x - BEZEL, y: rect.y - BEZEL, w: rect.w + 2 * BEZEL, h: rect.h + 2 * BEZEL };
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} width={1} height={1}>
      {/* Palm and wrist, running off the bottom-right of the frame. */}
      <path d={`M ${o.x - 30} ${o.y + o.h * 0.7} C ${o.x - 40} ${o.y + o.h * 1.02}, ${o.x + o.w * 0.3} ${o.y + o.h * 1.12}, ${o.x + o.w * 0.55} ${o.y + o.h * 1.2} L ${o.x + o.w + 260} ${o.y + o.h + 520} L ${o.x + o.w + 340} ${o.y + o.h * 0.55} C ${o.x + o.w + 120} ${o.y + o.h * 0.5}, ${o.x + o.w * 0.4} ${o.y + o.h * 0.56}, ${o.x - 30} ${o.y + o.h * 0.7} Z`} fill={tone} stroke={dark} strokeWidth={4} />
      {/* Four fingertips curling round the left edge. */}
      {[0, 1, 2, 3].map((i) => {
        const y = o.y + o.h * 0.4 + i * 74;
        return <g key={i}>
          <line x1={o.x + 80} y1={y} x2={o.x - 30 + i * 6} y2={y + 6} stroke={dark} strokeWidth={66} strokeLinecap="round" />
          <line x1={o.x + 80} y1={y} x2={o.x - 30 + i * 6} y2={y + 6} stroke={tone} strokeWidth={58} strokeLinecap="round" />
        </g>;
      })}
    </svg>
  );
};

/** t: frame in the step. Before `start` and after the tap the thumb rests beside the screen. */
export const Thumb: React.FC<{ rect: Rect; skin: Skin; t: number; start: number; tap: number; target: { x: number; y: number } | null }> = ({ rect, skin, t, start, tap, target }) => {
  const [tone, dark] = shade(skin);
  const base = { x: rect.x + rect.w + 150, y: rect.y + rect.h * 0.92 };
  const rest = { x: rect.x + rect.w + 46, y: rect.y + rect.h * 0.68 };
  const p = !target ? 0 : t < tap ? anim.ease((t - start) / (tap - start - 2)) : 1 - anim.ease((t - tap - 2) / 10);
  const tip = target ? { x: anim.mix(rest.x, target.x, p), y: anim.mix(rest.y, target.y, p) } : rest;
  const press = target && t >= tap - 2 && t <= tap + 2 ? 0.92 : 1;
  const ang = Math.atan2(tip.y - base.y, tip.x - base.x);
  const ring = anim.ease((t - tap) / 12);
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} width={1} height={1}>
      {target && t >= tap && t < tap + 12 && <circle cx={target.x} cy={target.y} r={40 + ring * 70} fill="none" stroke="rgba(255,255,255,.95)" strokeWidth={8} opacity={1 - ring} />}
      <g transform={`translate(${tip.x} ${tip.y}) scale(${press}) translate(${-tip.x} ${-tip.y})`}>
        <line x1={base.x} y1={base.y} x2={tip.x} y2={tip.y} stroke={dark} strokeWidth={70} strokeLinecap="round" />
        <line x1={base.x} y1={base.y} x2={tip.x} y2={tip.y} stroke={tone} strokeWidth={62} strokeLinecap="round" />
        <rect x={-15} y={-19} width={30} height={38} rx={13} fill="rgba(255,255,255,.55)" stroke={dark} strokeWidth={2}
          transform={`translate(${tip.x - Math.cos(ang) * 12} ${tip.y - Math.sin(ang) * 12}) rotate(${(ang * 180) / Math.PI + 90})`} />
      </g>
    </svg>
  );
};
