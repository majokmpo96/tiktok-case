import "@fontsource-variable/bricolage-grotesque/index.css";
import React from "react";
import {
  AbsoluteFill, Sequence, continueRender, delayRender, random,
  spring, useCurrentFrame,
} from "remotion";
import { FPS, H, W, type Asset, type Plan } from "../plan";
import {
  HOOK_PANEL, PANEL, anim, hookProgress, hookRect, rewardRect, scenes, stepBeats, stepRect, type Scene,
} from "../timeline";
import { LockedScreen } from "./LockedScreen";

export type AdProps = { plan: Plan; assets: Record<string, Asset & { url: string }> };
const FONT = "'Bricolage Grotesque Variable', sans-serif";

const useFont = () => {
  const [h] = React.useState(() => delayRender("font"));
  React.useEffect(() => {
    document.fonts.load(`700 80px ${FONT}`).finally(() => continueRender(h));
  }, [h]);
};

/** Black or white, whichever reads better on the colour. */
export const readable = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? "#111111" : "#FFFFFF";
};

const Panel: React.FC<{ height: number; color: string; children?: React.ReactNode }> = ({ height, color, children }) => (
  <div style={{
    position: "absolute", left: 0, top: 0, width: W, height, background: color, color: readable(color),
    display: "flex", alignItems: "flex-end", padding: "0 84px 56px", boxSizing: "border-box", overflow: "hidden",
  }}>{children}</div>
);

const Words: React.FC<{ text: string; size: number; t: number; gap?: number }> = ({ text, size, t, gap = 3 }) => (
  <div style={{ fontFamily: FONT, fontWeight: 750, fontSize: size, lineHeight: 1.02, letterSpacing: "-0.03em", textWrap: "balance" }}>
    {text.split(/\s+/).filter(Boolean).map((w, i) => {
      const p = spring({ frame: t - i * gap, fps: FPS, config: { damping: 16, stiffness: 190 } });
      return <span key={i} style={{ display: "inline-block", marginRight: "0.24em", opacity: Math.min(1, p * 1.5), transform: `translateY(${(1 - p) * 60}px)` }}>{w}</span>;
    })}
  </div>
);
const fit = (text: string, max: number, min: number) => Math.max(min, Math.min(max, Math.round(max * Math.sqrt(26 / Math.max(26, text.length)))));

const Finger: React.FC<{ x: number; y: number; t: number; start: number; tap: number }> = ({ x, y, t, start, tap }) => {
  if (t < start || t > tap + 13) return null;
  const inP = anim.ease((t - start) / (tap - start - 2));
  const press = t >= tap - 2 && t <= tap + 3 ? 0.82 : 1;
  const out = 1 - anim.clamp((t - tap - 6) / 7, 0, 1);
  const ring = anim.ease((t - tap) / 12);
  return (
    <>
      {t >= tap && <div style={{ position: "absolute", left: x - 90, top: y - 90, width: 180, height: 180, borderRadius: 999, border: "8px solid rgba(255,255,255,.95)", boxShadow: "0 0 0 3px rgba(0,0,0,.25)", boxSizing: "border-box", transform: `scale(${0.35 + ring * 0.9})`, opacity: 1 - ring }} />}
      <div style={{
        position: "absolute", left: x - 42, top: y - 42 + (1 - inP) * 260, width: 84, height: 84, borderRadius: 99,
        background: "rgba(255,255,255,.72)", border: "5px solid rgba(20,20,24,.75)", boxSizing: "border-box",
        boxShadow: "0 10px 26px rgba(0,0,0,.35)", transform: `scale(${press})`, opacity: Math.min(inP * 2, out),
      }} />
    </>
  );
};

const Hook: React.FC<{ s: Scene & { type: "hook" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const a = p.assets[s.assetId];
  const k = hookProgress(s, t);
  return (
    <>
      <LockedScreen a={a} rect={hookRect(a, s, t)} time={s.trimStart} frozen />
      <Panel height={anim.mix(HOOK_PANEL, PANEL, k)} color={p.plan.brand.ink}>
        <div style={{ opacity: 1 - k * 1.6, width: "100%", marginBottom: 60 }}><Words text={p.plan.hook.text} size={fit(p.plan.hook.text, 158, 96)} t={t} /></div>
      </Panel>
    </>
  );
};

const StepScene: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const a = p.assets[step.assetId], k = stepBeats(step), r = stepRect(a, step, t);
  const prev = index > 0 ? p.plan.steps[index - 1] : null;
  const slide = prev ? 1 - anim.ease(t / k.slideEnd) : 0;
  const pa = prev ? p.assets[prev.assetId] : null;
  const prevEnd = prev ? Math.round(prev.trimStart * FPS) + Math.round(prev.duration * FPS) - 1 : 0;
  return (
    <>
      <LockedScreen a={a} rect={r} time={step.trimStart} slide={slide} previous={pa && { a: pa, time: prevEnd / FPS }} />
      {step.tap && <Finger x={r.x + step.tap.x * r.w} y={r.y + step.tap.y * r.h} t={t} start={k.finger} tap={k.tap} />}
      <Panel height={PANEL} color={p.plan.brand.ink}><Words text={step.caption} size={fit(step.caption, 94, 62)} t={t} gap={2} /></Panel>
    </>
  );
};

const Confetti: React.FC<{ t: number; colors: string[]; mode: "confetti" | "burst" }> = ({ t, colors, mode }) => (
  <>
    {Array.from({ length: mode === "confetti" ? 90 : 28 }, (_, i) => {
      const r = (k: string) => random(`${k}${i}`);
      const age = t - 5 - r("d") * (mode === "confetti" ? 14 : 2);
      if (age < 0) return null;
      const c = colors[i % colors.length];
      if (mode === "burst") {
        const ang = (i / 28) * Math.PI * 2, d = 250 + anim.ease(age / 26) * 900;
        return <div key={i} style={{ position: "absolute", left: W / 2 - 14, top: 1100 - 70, width: 28, height: 140, borderRadius: 14, background: c, transform: `rotate(${ang}rad) translateY(${-d}px)`, opacity: 1 - anim.clamp((age - 30) / 20, 0, 1) }} />;
      }
      const vx = (r("x") - 0.5) * 52, vy = -34 - r("y") * 34;
      return <div key={i} style={{
        position: "absolute", left: W / 2 + vx * age * (1 - Math.min(age, 40) / 130), top: 1150 + vy * age + 0.95 * age * age,
        width: 22 + r("w") * 20, height: 34 + r("h") * 18, background: c, borderRadius: i % 3 ? 5 : 99,
        transform: `rotate(${r("r") * 360 + age * (r("s") * 24 - 12)}deg) scaleY(${Math.cos(age / 4 + i)})`,
      }} />;
    })}
  </>
);

const Reward: React.FC<{ s: Scene & { type: "reward" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { reward, brand } = p.plan;
  const a = p.assets[s.assetId];
  const wipe = anim.ease(t / 12);
  return (
    <>
      <div style={{ position: "absolute", left: W / 2 - 1300, top: 1100 - 1300, width: 2600, height: 2600, borderRadius: 9999, background: brand.primary, transform: `scale(${wipe})` }} />
      {/* The celebration sits behind the screen, so it never covers UI. */}
      {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.ink, "#FFFFFF", brand.stage, "#FFC93C"]} />}
      <LockedScreen a={a} rect={rewardRect(a, t)} time={s.trimStart} frozen />
      <Panel height={PANEL + 20} color={brand.ink}>
        <div>
          <Words text={reward.text} size={fit(reward.text, 138, 90)} t={t} />
          {reward.subtext && <div style={{ fontFamily: FONT, fontWeight: 500, fontSize: 48, marginTop: 14, opacity: anim.clamp((t - 10) / 8, 0, 1) }}>{reward.subtext}</div>}
        </div>
      </Panel>
    </>
  );
};

const Cta: React.FC<{ p: AdProps }> = ({ p }) => {
  const t = useCurrentFrame();
  const { cta, brand } = p.plan;
  const pop = spring({ frame: t - 14, fps: FPS, config: { damping: 12, stiffness: 170 } });
  const pulse = 1 + 0.035 * Math.max(0, Math.sin((t - 34) / 5)) * (t > 34 ? 1 : 0);
  return (
    <AbsoluteFill style={{ background: brand.primary }}>
      <div style={{ position: "absolute", inset: 0, height: anim.mix(PANEL + 20, H, anim.ease(t / 13)), background: brand.ink, color: readable(brand.ink), overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 84, right: 84, top: 480 }}>
          <div style={{ fontFamily: FONT, fontWeight: 700, fontSize: 56, marginBottom: 40, opacity: anim.clamp((t - 6) / 8, 0, 1) }}>{brand.name}</div>
          <Words text={cta.text} size={fit(cta.text, 148, 92)} t={t - 8} />
          <div style={{
            marginTop: 90, display: "inline-block", background: cta.color, color: readable(cta.color), fontFamily: FONT, fontWeight: 700,
            fontSize: 62, padding: "40px 72px 44px", borderRadius: 999, transform: `scale(${pop * pulse})`, transformOrigin: "left center",
          }}>{cta.button}</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Ad: React.FC<AdProps> = (p) => {
  useFont();
  return (
    <AbsoluteFill style={{ background: p.plan.brand.stage, overflow: "hidden" }}>
      {scenes(p.plan).map((s, i) => (
        <Sequence key={i} from={s.from} durationInFrames={s.frames}>
          {s.type === "hook" ? <Hook s={s} p={p} /> : s.type === "step" ? <StepScene s={s} p={p} /> : s.type === "reward" ? <Reward s={s} p={p} /> : <Cta p={p} />}
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
