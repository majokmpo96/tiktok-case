import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource-variable/tiktok-sans/index.css";
import React from "react";
import {
  AbsoluteFill, Sequence, continueRender, delayRender, random,
  spring, useCurrentFrame,
} from "remotion";
import { FPS, H, W, type Asset, type Plan } from "../plan";
import {
  HOOK_PANEL, PANEL, anim, hookProgress, hookRect, photoDrop, photoOf, rewardRect, scenes, stepBeats, stepRect, type Scene,
} from "../timeline";
import { HandBack, Thumb } from "./Hand";
import { PhotoBackdrop, TapRing } from "./Photo";
import { LockedScreen } from "./LockedScreen";

export type AdProps = {
  plan: Plan; assets: Record<string, Asset & { url: string }>;
  /** Where data files are served, for photo backdrops. */
  files?: string;
};
const FONT = "'Bricolage Grotesque Variable', sans-serif";
const SANS = "'TikTok Sans Variable', Arial, sans-serif";

const useFont = () => {
  const [h] = React.useState(() => delayRender("font"));
  React.useEffect(() => {
    Promise.all([document.fonts.load(`700 80px ${FONT}`), document.fonts.load(`700 60px ${SANS}`)]).finally(() => continueRender(h));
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

const Words: React.FC<{ text: string; size: number; t: number; gap?: number; font?: string; center?: boolean }> = ({ text, size, t, gap = 3, font = FONT, center }) => (
  <div style={{ textAlign: center ? "center" : undefined, fontFamily: font, fontWeight: 750, fontSize: size, lineHeight: 1.02, letterSpacing: "-0.03em", textWrap: "balance" }}>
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
      <LockedScreen a={a} rect={hookRect(a, s, t, "steps")} time={s.trimStart} frozen />
      <Panel height={anim.mix(HOOK_PANEL, PANEL, k)} color={p.plan.brand.ink}>
        <div style={{ opacity: 1 - k * 1.6, width: "100%", marginBottom: 60 }}><Words text={p.plan.hook.text} size={fit(p.plan.hook.text, 158, 96)} t={t} /></div>
      </Panel>
    </>
  );
};

const StepScene: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const a = p.assets[step.assetId], k = stepBeats(step, "steps"), r = stepRect(a, step, t, "steps");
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
      <LockedScreen a={a} rect={rewardRect(a, t, "steps")} time={s.trimStart} frozen />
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

/* ---------- Someone using the app: point of view, sticker captions, screens scroll into each other. ---------- */

const Ambient: React.FC<{ p: AdProps }> = ({ p }) => {
  const t = useCurrentFrame();
  const blob = (x: number, y: number, r: number, c: string) => <div style={{ position: "absolute", left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: 9999, background: `radial-gradient(circle, ${c}66 0%, ${c}00 70%)` }} />;
  return <AbsoluteFill style={{ background: p.plan.brand.stage }}>
    {blob(220 + Math.sin(t / 40) * 60, 380 + Math.cos(t / 50) * 40, 620, p.plan.brand.primary)}
    {blob(880 + Math.cos(t / 45) * 50, 1500 + Math.sin(t / 38) * 60, 700, p.plan.brand.ink)}
  </AbsoluteFill>;
};

const Chip: React.FC<{ text: string; t: number; size: number; bg?: string; top: number }> = ({ text, t, size, bg = "#FFFFFF", top }) => {
  const pop = spring({ frame: t - 3, fps: FPS, config: { damping: 13, stiffness: 200 } });
  return (
    <div style={{ position: "absolute", left: 70, right: 70, top, display: "flex", justifyContent: "center" }}>
      <div style={{
        background: bg, color: readable(bg), fontFamily: SANS, fontWeight: 700, fontSize: size, lineHeight: 1.12, textAlign: "center",
        padding: "18px 30px 22px", borderRadius: 22, maxWidth: "100%", textWrap: "balance", transform: `scale(${pop})`, boxShadow: "0 8px 0 rgba(0,0,0,.12)",
      }}>{text}</div>
    </div>
  );
};

const UseHook: React.FC<{ s: Scene & { type: "hook" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const a = p.assets[s.assetId];
  return <>
    <LockedScreen a={a} rect={hookRect(a, s, t, "in-use")} time={s.trimStart} frozen layout="in-use" />
    <Chip text={p.plan.hook.text} t={t} size={fit(p.plan.hook.text, 66, 50)} top={70} />
  </>;
};

const UseStep: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const a = p.assets[step.assetId], k = stepBeats(step, "in-use"), r = stepRect(a, step, t, "in-use");
  const prev = index > 0 ? p.plan.steps[index - 1] : p.plan.steps[0];
  const pa = p.assets[prev.assetId];
  const prevTime = index > 0 ? (Math.round(prev.trimStart * FPS) + Math.round(prev.duration * FPS) - 1) / FPS : prev.trimStart;
  const slide = index > 0 ? 1 - anim.ease(t / k.slideEnd) : 0;
  return <>
    <LockedScreen a={a} rect={r} time={step.trimStart} slide={slide} axis="y" previous={{ a: pa, time: prevTime }} layout="in-use" />
    {step.tap && <Finger x={r.x + step.tap.x * r.w} y={r.y + step.tap.y * r.h} t={t} start={k.finger} tap={k.tap} />}
    <Chip text={step.caption} t={t} size={fit(step.caption, 60, 46)} top={110} />
  </>;
};

const UseReward: React.FC<{ s: Scene & { type: "reward" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { reward, brand } = p.plan;
  const a = p.assets[s.assetId];
  return <>
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.primary, brand.ink, "#FFFFFF", "#FFC93C"]} />}
    <LockedScreen a={a} rect={rewardRect(a, t, "in-use")} time={s.trimStart} frozen layout="in-use" />
    <Chip text={reward.text} t={t} size={fit(reward.text, 74, 56)} bg={brand.primary} top={60} />
    {reward.subtext && <Chip text={reward.subtext} t={t - 8} size={40} top={205} />}
  </>;
};

/* ---------- App in everyday life: moments of the day, a hand holds the phone, the thumb taps. ---------- */

const MOMENTS: [string, string][] = [["#FFE7C2", "#FFB386"], ["#D9EFFF", "#8DC4F0"], ["#FFDCCF", "#EE927F"], ["#2E3060", "#6B4A86"]];
const Moment: React.FC<{ i: number; colors?: [string, string] }> = ({ i, colors }) => {
  const t = useCurrentFrame();
  const [a, b] = colors ?? MOMENTS[i % MOMENTS.length];
  return <AbsoluteFill style={{ background: `linear-gradient(180deg, ${a} 0%, ${b} 100%)` }}>
    {Array.from({ length: 9 }, (_, n) => {
      const r = 60 + random(`r${i}${n}`) * 140, x = random(`x${i}${n}`) * W, y = random(`y${i}${n}`) * H + Math.sin((t + n * 20) / 30) * 18;
      return <div key={n} style={{ position: "absolute", left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: 999, background: "radial-gradient(circle, rgba(255,255,255,.45) 0%, rgba(255,255,255,0) 70%)" }} />;
    })}
  </AbsoluteFill>;
};

const MomentText: React.FC<{ text: string; t: number; enter: number; bg: string; big: number; small: number; light?: boolean }> = ({ text, t, enter, bg, big, small, light }) => {
  const m = enter ? anim.ease((t - enter) / 12) : 1;
  return <div style={{ position: "absolute", left: 84, right: 84, top: anim.mix(720, 150, m), color: light && m > 0.5 ? "#FFFFFF" : readable(bg), textShadow: light && m > 0.5 ? "0 2px 18px rgba(0,0,0,.45)" : undefined }}>
    <Words text={text} size={anim.mix(big, small, m)} t={t} center />
  </div>;
};

const LifeHook: React.FC<{ p: AdProps }> = ({ p }) => {
  const t = useCurrentFrame();
  return <>
    <Moment i={0} />
    <div style={{ position: "absolute", left: 84, right: 84, top: 640, color: readable(MOMENTS[0][0]) }}>
      <Words text={p.plan.hook.text} size={fit(p.plan.hook.text, 140, 92)} t={t} center />
    </div>
  </>;
};

const LifeStep: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const photo = photoOf(p.plan, index);
  const a = p.assets[step.assetId], k = stepBeats(step, "everyday"), r = stepRect(a, step, t, "everyday", photo);
  const target = step.tap && { x: r.x + step.tap.x * r.w, y: r.y + step.tap.y * r.h };
  if (photo) return <>
    <Moment i={index} />
    <PhotoBackdrop photo={photo} files={p.files ?? "/files/"} dy={photoDrop(t, k.enter)} />
    <LockedScreen a={a} rect={r} time={step.trimStart} layout="everyday" bare />
    <TapRing t={t} tap={k.tap} target={target} />
    <MomentText text={step.caption} t={t} enter={k.enter} bg={MOMENTS[index % MOMENTS.length][0]} big={fit(step.caption, 120, 84)} small={fit(step.caption, 82, 60)} light />
  </>;
  return <>
    <Moment i={index} />
    <HandBack rect={r} skin={p.plan.skin} />
    <LockedScreen a={a} rect={r} time={step.trimStart} layout="everyday" />
    <Thumb rect={r} skin={p.plan.skin} t={t} start={k.finger} tap={k.tap} target={target} />
    <MomentText text={step.caption} t={t} enter={k.enter} bg={MOMENTS[index % MOMENTS.length][0]} big={fit(step.caption, 120, 84)} small={fit(step.caption, 82, 60)} />
  </>;
};

const LifeReward: React.FC<{ s: Scene & { type: "reward" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { reward, brand } = p.plan;
  const photo = photoOf(p.plan, p.plan.steps.length);
  const a = p.assets[s.assetId], r = rewardRect(a, t, "everyday", photo);
  if (photo) return <>
    <PhotoBackdrop photo={photo} files={p.files ?? "/files/"} dy={0} />
    <LockedScreen a={a} rect={r} time={s.trimStart} frozen layout="everyday" bare />
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.primary, "#FFFFFF", "#FFC93C"]} />}
    <div style={{ position: "absolute", left: 84, right: 84, top: 140, color: "#FFFFFF", textShadow: "0 2px 18px rgba(0,0,0,.45)" }}>
      <Words text={reward.text} size={fit(reward.text, 120, 84)} t={t} center />
      {reward.subtext && <div style={{ fontFamily: FONT, fontWeight: 500, fontSize: 46, marginTop: 12, textAlign: "center", opacity: anim.clamp((t - 10) / 8, 0, 1) }}>{reward.subtext}</div>}
    </div>
  </>;
  return <>
    <Moment i={0} colors={[brand.stage, brand.primary]} />
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.ink, "#FFFFFF", "#FFC93C"]} />}
    <HandBack rect={r} skin={p.plan.skin} />
    <LockedScreen a={a} rect={r} time={s.trimStart} frozen layout="everyday" />
    <Thumb rect={r} skin={p.plan.skin} t={t} start={0} tap={0} target={null} />
    <div style={{ position: "absolute", left: 84, right: 84, top: 140, color: readable(brand.stage) }}>
      <Words text={reward.text} size={fit(reward.text, 120, 84)} t={t} center />
      {reward.subtext && <div style={{ fontFamily: FONT, fontWeight: 500, fontSize: 46, marginTop: 12, textAlign: "center", opacity: anim.clamp((t - 10) / 8, 0, 1) }}>{reward.subtext}</div>}
    </div>
  </>;
};

export const Ad: React.FC<AdProps> = (p) => {
  useFont();
  const tpl = p.plan.template ?? "steps";
  const scene = (s: Scene) => {
    if (s.type === "cta") return <Cta p={p} />;
    if (tpl === "in-use") return s.type === "hook" ? <UseHook s={s} p={p} /> : s.type === "step" ? <UseStep s={s} p={p} /> : <UseReward s={s} p={p} />;
    if (tpl === "everyday") return s.type === "hook" ? <LifeHook p={p} /> : s.type === "step" ? <LifeStep s={s} p={p} /> : <LifeReward s={s} p={p} />;
    return s.type === "hook" ? <Hook s={s} p={p} /> : s.type === "step" ? <StepScene s={s} p={p} /> : <Reward s={s} p={p} />;
  };
  return (
    <AbsoluteFill style={{ background: p.plan.brand.stage, overflow: "hidden" }}>
      {tpl === "in-use" && <Ambient p={p} />}
      {scenes(p.plan).map((s, i) => <Sequence key={i} from={s.from} durationInFrames={s.frames}>{scene(s)}</Sequence>)}
    </AbsoluteFill>
  );
};

