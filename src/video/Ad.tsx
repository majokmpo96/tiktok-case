import "@fontsource-variable/bricolage-grotesque/index.css";
import "@fontsource-variable/tiktok-sans/index.css";
import React from "react";
import {
  AbsoluteFill, Sequence, continueRender, delayRender, random,
  spring, useCurrentFrame,
} from "remotion";
import { FPS, H, W, pauseOf, type Asset, type Plan } from "../plan";
import { LOGO_TILE, logoRect,
  HOOK_PANEL, PANEL, anim, hookProgress, hookRect, photoOf, rewardRect, scenes, stepBeats, stepRect, type Scene,
} from "../timeline";
import { HandBack, Thumb } from "./Hand";
import { PhotoBackdrop, TapRing } from "./Photo";
import { Backdrop, StoryShot } from "./Story";
import { PRELOAD, Soundtrack } from "./Sound";
import { CreatorBroll, CreatorPip, CreatorShot, Propped } from "./Creator";
import { creatorLine, spoken, takeAt, voicePieces } from "../sound";
import { LockedLogo, LockedScreen } from "./LockedScreen";

export type AdProps = {
  plan: Plan; assets: Record<string, Asset & { url: string }>;
  /** Where data files are served, for photo backdrops. */
  files?: string;
  /** Stock backdrops this server has (demo/media), such as "bg-steps.jpg". */
  stock?: string[];
};
/** The format's stock backdrop, if this server has one. */
const stockBg = (p: AdProps) => { const f = `bg-${p.plan.template ?? "steps"}.jpg`; return p.stock?.includes(f) ? `stock/${f}` : null; };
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

/* ---------- How-to tutorial: a numbered lesson. Big step numbers, a progress bar, a check at the end. ---------- */

const Pill: React.FC<{ text: string; bg: string; t: number; size?: number }> = ({ text, bg, t, size = 40 }) => {
  const pop = spring({ frame: t, fps: FPS, config: { damping: 14, stiffness: 210 } });
  return <div style={{ display: "inline-block", background: bg, color: readable(bg), fontFamily: SANS, fontWeight: 800, fontSize: size, letterSpacing: "0.06em", textTransform: "uppercase", padding: "12px 26px 14px", borderRadius: 999, transform: `scale(${pop})`, transformOrigin: "left center" }}>{text}</div>;
};

/** One segment per step, filled up to the current one. */
const Segments: React.FC<{ n: number; at: number; fill: number; color: string; rest: string }> = ({ n, at, fill, color, rest }) => (
  <div style={{ position: "absolute", left: 84, right: 84, top: 44, display: "flex", gap: 14 }}>
    {Array.from({ length: n }, (_, i) => (
      <div key={i} style={{ flex: 1, height: 12, borderRadius: 99, background: rest, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${(i < at ? 1 : i === at ? fill : 0) * 100}%`, background: color, borderRadius: 99 }} />
      </div>
    ))}
  </div>
);

const Hook: React.FC<{ s: Scene & { type: "hook" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const a = p.assets[s.assetId];
  const k = hookProgress(s, t), n = p.plan.steps.length;
  return (
    <>
      <LockedScreen a={a} rect={hookRect(a, s, t, "steps")} time={s.trimStart} frozen />
      <Panel height={anim.mix(HOOK_PANEL, PANEL, k)} color={p.plan.brand.ink}>
        {/* A giant step count behind the title. */}
        <div style={{ position: "absolute", right: 40, top: 40, fontFamily: FONT, fontWeight: 800, fontSize: 620, lineHeight: 0.8, color: p.plan.brand.primary, opacity: (1 - k * 1.6) * anim.clamp(t / 10, 0, 1) * 0.9, transform: `translateY(${(1 - anim.ease(t / 14)) * 80}px)` }}>{n}</div>
        <div style={{ position: "relative", opacity: 1 - k * 1.6, width: "100%", marginBottom: 60 }}>
          <div style={{ marginBottom: 34 }}><Pill text={`How to · ${n} ${n === 1 ? "step" : "steps"}`} bg={p.plan.brand.primary} t={t - 2} /></div>
          <Words text={p.plan.hook.text} size={fit(p.plan.hook.text, 150, 92)} t={t} />
        </div>
      </Panel>
    </>
  );
};

const StepScene: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const { brand, steps } = p.plan;
  const a = p.assets[step.assetId], k = stepBeats(step, "steps"), r = stepRect(a, step, t, "steps");
  const prev = index > 0 ? steps[index - 1] : null;
  const slide = prev ? 1 - anim.ease(t / k.slideEnd) : 0;
  const pa = prev ? p.assets[prev.assetId] : null;
  const prevEnd = prev ? Math.round(prev.trimStart * FPS) + Math.round(prev.duration * FPS) - 1 : 0;
  const pop = spring({ frame: t - 2, fps: FPS, config: { damping: 11, stiffness: 180 } });
  const on = readable(brand.ink);
  return (
    <>
      <LockedScreen a={a} rect={r} time={step.trimStart} slide={slide} previous={pa && { a: pa, time: prevEnd / FPS }} />
      {step.tap && <Finger x={r.x + step.tap.x * r.w} y={r.y + step.tap.y * r.h} t={t} start={k.finger} tap={k.tap} />}
      <Panel height={PANEL} color={brand.ink}>
        <Segments n={steps.length} at={index} fill={anim.clamp(t / k.frames, 0, 1)} color={brand.primary} rest={on === "#FFFFFF" ? "rgba(255,255,255,.22)" : "rgba(0,0,0,.15)"} />
        <div style={{ display: "flex", alignItems: "center", gap: 40, width: "100%" }}>
          <div style={{ flex: "none", width: 200, height: 200, borderRadius: 999, background: brand.primary, color: readable(brand.primary), display: "grid", placeItems: "center", fontFamily: FONT, fontWeight: 800, fontSize: 140, lineHeight: 1, transform: `scale(${pop}) rotate(${(1 - pop) * -20}deg)` }}>{index + 1}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: SANS, fontWeight: 700, fontSize: 34, letterSpacing: "0.1em", textTransform: "uppercase", opacity: 0.7, marginBottom: 10 }}>Step {index + 1} of {steps.length}</div>
            <Words text={step.caption} size={fit(step.caption, 86, 58)} t={t - 3} gap={2} />
          </div>
        </div>
      </Panel>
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
  const { reward, brand, steps } = p.plan;
  const a = p.assets[s.assetId];
  const wipe = anim.ease(t / 12);
  const tick = spring({ frame: t - 4, fps: FPS, config: { damping: 10, stiffness: 170 } });
  const on = readable(brand.ink);
  return (
    <>
      <div style={{ position: "absolute", left: W / 2 - 1300, top: 1100 - 1300, width: 2600, height: 2600, borderRadius: 9999, background: brand.primary, transform: `scale(${wipe})` }} />
      {/* The celebration sits behind the screen, so it never covers UI. */}
      {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.ink, "#FFFFFF", brand.stage, "#FFC93C"]} />}
      <LockedScreen a={a} rect={rewardRect(a, t, "steps")} time={s.trimStart} frozen />
      <Panel height={PANEL + 20} color={brand.ink}>
        <Segments n={steps.length} at={steps.length} fill={1} color={brand.primary} rest={on === "#FFFFFF" ? "rgba(255,255,255,.22)" : "rgba(0,0,0,.15)"} />
        <div style={{ display: "flex", alignItems: "center", gap: 40, width: "100%" }}>
          <div style={{ flex: "none", width: 200, height: 200, borderRadius: 999, background: "#25D366", display: "grid", placeItems: "center", transform: `scale(${tick})` }}>
            <svg width="110" height="110" viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6.5" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="30" strokeDashoffset={30 * (1 - anim.ease((t - 8) / 10))} /></svg>
          </div>
          <div style={{ minWidth: 0 }}>
            <Words text={reward.text} size={fit(reward.text, 120, 80)} t={t} />
            {reward.subtext && <div style={{ fontFamily: FONT, fontWeight: 500, fontSize: 46, marginTop: 12, opacity: anim.clamp((t - 10) / 8, 0, 1) }}>{reward.subtext}</div>}
          </div>
        </div>
      </Panel>
    </>
  );
};

/** The white tile behind the logo; the logo itself is drawn by LockedLogo, untouched. */
const LogoTile: React.FC<{ logo: NonNullable<Plan["brand"]["logo"]>; files: string; t: number }> = ({ logo, files, t }) => {
  const r = logoRect(logo), pad = LOGO_TILE.pad;
  return <>
    <div style={{ position: "absolute", left: r.x - pad, top: r.y - pad, width: r.w + 2 * pad, height: r.h + 2 * pad, borderRadius: 24, background: "#FFFFFF", opacity: anim.clamp((t - 6) / 8, 0, 1) }} />
    {t >= 14 && <LockedLogo src={files + logo.file} rect={r} />}
  </>;
};

const Cta: React.FC<{ p: AdProps }> = ({ p }) => {
  const t = useCurrentFrame();
  const { cta, brand } = p.plan;
  const panel = p.plan.template === "in-use" ? "#0C0C0E" : brand.ink;
  const pop = spring({ frame: t - 14, fps: FPS, config: { damping: 12, stiffness: 170 } });
  const pulse = 1 + 0.035 * Math.max(0, Math.sin((t - 34) / 5)) * (t > 34 ? 1 : 0);
  return (
    <AbsoluteFill style={{ background: brand.primary }}>
      <div style={{ position: "absolute", inset: 0, height: anim.mix(PANEL + 20, H, anim.ease(t / 13)), background: panel, color: readable(panel), overflow: "hidden" }}>
        <div style={{ position: "absolute", left: 84, right: 84, top: 480 }}>
          {brand.logo
            ? <div style={{ height: logoRect(brand.logo).h + 2 * LOGO_TILE.pad + 40 }} />
            : <div style={{ fontFamily: FONT, fontWeight: 700, fontSize: 56, marginBottom: 40, opacity: anim.clamp((t - 6) / 8, 0, 1) }}>{brand.name}</div>}
          <Words text={cta.text} size={fit(cta.text, 148, 92)} t={t - 8} />
          <div style={{
            marginTop: 90, display: "inline-block", background: cta.color, color: readable(cta.color), fontFamily: FONT, fontWeight: 700,
            fontSize: 62, padding: "40px 72px 44px", borderRadius: 999, transform: `scale(${pop * pulse})`, transformOrigin: "left center",
          }}>{cta.button}</div>
        </div>
      </div>
      {brand.logo && <LogoTile logo={brand.logo} files={p.files ?? "/files/"} t={t} />}
    </AbsoluteFill>
  );
};

/* ---------- Speed demo: the whole flow at full speed, like a creator's screen recording. Dark stage, a running
   stopwatch, a stories-style progress bar, whip transitions and a punch-in on every tap. ---------- */

// Still on purpose: a moving backdrop makes the encoder spend detail on it and soften the UI.
const DarkStage: React.FC<{ p: AdProps }> = ({ p }) => {
  const bg = stockBg(p);
  if (bg) return <AbsoluteFill style={{ background: "#0C0C0E" }}><Backdrop files={p.files ?? "/files/"} file={bg} dim={0.55} /></AbsoluteFill>;
  const glow = (x: number, y: number, r: number, c: string, o: string) => <div style={{ position: "absolute", left: x - r, top: y - r, width: 2 * r, height: 2 * r, borderRadius: 9999, background: `radial-gradient(circle, ${c}${o} 0%, ${c}00 70%)` }} />;
  return <AbsoluteFill style={{ background: "#0C0C0E" }}>
    {glow(540, 260, 760, p.plan.brand.primary, "55")}
    {glow(540, 1800, 820, p.plan.brand.primary, "33")}
  </AbsoluteFill>;
};

const Chip: React.FC<{ text: string; t: number; size: number; bg?: string; top: number; hide?: number }> = ({ text, t, size, bg = "#FFFFFF", top, hide = 0 }) => {
  const pop = spring({ frame: t - 2, fps: FPS, config: { damping: 12, stiffness: 220 } });
  return (
    <div style={{ position: "absolute", left: 60, right: 60, top, display: "flex", justifyContent: "center", opacity: 1 - hide }}>
      <div style={{
        background: bg, color: readable(bg), fontFamily: SANS, fontWeight: 800, fontSize: size, lineHeight: 1.1, textAlign: "center",
        padding: "16px 30px 20px", borderRadius: 20, maxWidth: "100%", textWrap: "balance", transform: `scale(${pop}) rotate(${(1 - pop) * -4}deg)`,
      }}>{text}</div>
    </div>
  );
};

/** Drawn over the whole video: progress bar per scene and a stopwatch that runs until the reward. */
const SpeedOverlay: React.FC<{ p: AdProps }> = ({ p }) => {
  const f = useCurrentFrame();
  const list = scenes(p.plan).filter((x) => x.type !== "cta");
  const end = list[list.length - 1], stop = end.from; // the reward
  if (f >= end.from + end.frames) return null;
  const secs = Math.min(f, stop) / FPS;
  const done = f >= stop;
  const pop = done ? spring({ frame: f - stop, fps: FPS, config: { damping: 9, stiffness: 200 } }) : 1;
  return <>
    <div style={{ position: "absolute", left: 48, top: 66, background: "rgba(0,0,0,.55)", color: "#FFFFFF", fontFamily: SANS, fontWeight: 800, fontSize: 34, letterSpacing: "0.08em", textTransform: "uppercase", padding: "12px 22px 14px", borderRadius: 999 }}>App review</div>
    <div style={{ position: "absolute", left: 40, right: 40, top: 30, display: "flex", gap: 10 }}>
      {list.map((x, i) => <div key={i} style={{ flex: x.frames, height: 9, borderRadius: 9, background: "rgba(255,255,255,.28)", overflow: "hidden" }}>
        <div style={{ height: "100%", background: "#FFFFFF", width: `${anim.clamp((f - x.from) / x.frames, 0, 1) * 100}%` }} />
      </div>)}
    </div>
    <div style={{ position: "absolute", right: 48, top: 66, display: "flex", alignItems: "center", gap: 14, background: done ? p.plan.brand.primary : "rgba(0,0,0,.55)", color: done ? readable(p.plan.brand.primary) : "#FFFFFF", fontFamily: SANS, fontWeight: 800, fontSize: 44, padding: "8px 24px 10px", borderRadius: 999, transform: `scale(${pop})`, fontVariantNumeric: "tabular-nums" }}>
      <svg width="34" height="34" viewBox="0 0 24 24"><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" strokeWidth="2.6" /><path d="M12 13V9M9.5 2.5h5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
      {`0:${String(Math.floor(secs)).padStart(2, "0")}.${Math.floor((secs % 1) * 10)}`}
    </div>
  </>;
};

/** A quick white flash at each cut, gone long before any frame the audit checks. */
const Whip: React.FC<{ t: number }> = ({ t }) => (t < 5 ? <AbsoluteFill style={{ background: "#FFFFFF", opacity: (1 - t / 5) * 0.55 }} /> : null);

/** Said on every frame that shows the generated creator. */
const AiLabel: React.FC = () => <div style={{ position: "absolute", left: 48, bottom: 64, background: "rgba(0,0,0,.5)", color: "rgba(255,255,255,.92)", fontFamily: SANS, fontWeight: 700, fontSize: 28, padding: "8px 18px 10px", borderRadius: 999 }}>AI-generated creator</div>;
const sceneIndex = (p: AdProps, type: Scene["type"]) => scenes(p.plan).findIndex((x) => x.type === type);
/** Frames into the hook before it is said: where she starts talking in her take, else the effect's lead. */
const hookLead = (p: AdProps) => {
  const i = sceneIndex(p, "hook"), w = spoken(p.plan).find((l) => l.scene === i), own = w && creatorLine(p.plan, i, w.text);
  for (const v of voicePieces(p.plan)) for (const l of v.lines) if (l.scene === i) return Math.max(0, Math.round((v.at + l.start - v.from) * FPS));
  return own?.lead != null ? Math.round(own.lead * FPS) : pauseOf(p.plan);
};

const UseHook: React.FC<{ s: Scene & { type: "hook" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const a = p.assets[s.assetId], c = p.plan.creator;
  if (c?.hook) return <>
    {p.plan.effect === "genz-shake"
      ? <Propped files={p.files ?? "/files/"} file={c.hook} />
      : <CreatorShot files={p.files ?? "/files/"} file={c.hook} from={0} />}
    <Chip text={p.plan.hook.text} t={t - hookLead(p)} size={fit(p.plan.hook.text, 64, 48)} top={150} />
    <AiLabel />
  </>;
  return <>
    <LockedScreen a={a} rect={hookRect(a, s, t, "in-use")} time={s.trimStart} frozen layout="in-use" />
    <Chip text={p.plan.hook.text} t={t - pauseOf(p.plan)} size={fit(p.plan.hook.text, 64, 48)} top={150} />
  </>;
};

const UseStep: React.FC<{ s: Scene & { type: "step" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { step, index } = s;
  const a = p.assets[step.assetId], k = stepBeats(step, "in-use"), r = stepRect(a, step, t, "in-use");
  const prev = index > 0 ? p.plan.steps[index - 1] : p.plan.steps[0];
  const pa = p.assets[prev.assetId];
  const prevTime = index > 0 ? (Math.round(prev.trimStart * FPS) + Math.round(prev.duration * FPS) - 1) / FPS : prev.trimStart;
  const slide = index > 0 ? 1 - anim.ease(t / 8) : 0;
  const face = p.plan.creator?.face;
  return <>
    {face && <CreatorPip files={p.files ?? "/files/"} file={face} ring={p.plan.brand.primary} />}
    <LockedScreen a={a} rect={r} time={step.trimStart} slide={slide} axis="y" previous={{ a: pa, time: prevTime }} layout="in-use" />
    {step.tap && <Finger x={r.x + step.tap.x * r.w} y={r.y + step.tap.y * r.h} t={t} start={k.finger} tap={k.tap} />}
    {/* The sticker steps aside during the punch-in, so it never sits on the zoomed UI. */}
    <Chip text={step.caption} t={t} size={fit(step.caption, 60, 46)} top={150} hide={k.zoom ? anim.clamp(Math.min((t - k.zoomIn[0] + 4) / 6, (k.zoomOut[1] - t) / 6), 0, 1) : 0} />
    {index > 0 && <Whip t={t} />}
  </>;
};

const UseReward: React.FC<{ s: Scene & { type: "reward" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const { reward, brand } = p.plan;
  const a = p.assets[s.assetId], c = p.plan.creator;
  if (c?.verdict) return <>
    <CreatorShot files={p.files ?? "/files/"} file={c.verdict} from={takeAt(p.plan, c.verdict, s.from / FPS) ?? c.verdictAt} />
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.primary, "#FFFFFF", "#FFC93C"]} />}
    <LockedScreen a={a} rect={rewardRect(a, t, "in-use", null, true)} time={s.trimStart} frozen layout="in-use" />
    <Chip text={reward.text} t={t} size={fit(reward.text, 74, 56)} bg={brand.primary} top={140} />
    {reward.subtext && <Chip text={reward.subtext} t={t - 8} size={40} top={262} />}
    <AiLabel />
    <Whip t={t} />
  </>;
  return <>
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.primary, "#FFFFFF", "#FFC93C"]} />}
    <LockedScreen a={a} rect={rewardRect(a, t, "in-use")} time={s.trimStart} frozen layout="in-use" />
    <Chip text={reward.text} t={t} size={fit(reward.text, 74, 56)} bg={brand.primary} top={140} />
    {reward.subtext && <Chip text={reward.subtext} t={t - 8} size={40} top={262} />}
    <Whip t={t} />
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

const LifeHook: React.FC<{ s: Scene & { type: "hook" }; p: AdProps }> = ({ s, p }) => {
  const t = useCurrentFrame();
  const story = p.plan.template === "everyday" && p.plan.hands === "photo" ? p.plan.story : [];
  if (story.length) {
    // The problem, in real-looking scenes, cut fast like a creator's story.
    const part = Math.ceil(s.frames / story.length), i = Math.min(story.length - 1, Math.floor(t / part));
    return <>
      <StoryShot key={i} files={p.files ?? "/files/"} file={story[i].file} t={t - i * part} frames={part} />
      <div style={{ position: "absolute", left: 84, right: 84, top: 330, color: "#FFFFFF", textShadow: "0 3px 22px rgba(0,0,0,.55)" }}>
        <Words text={p.plan.hook.text} size={fit(p.plan.hook.text, 130, 88)} t={t} center />
      </div>
    </>;
  }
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
    <PhotoBackdrop photo={photo} files={p.files ?? "/files/"} dy={0} />
    <LockedScreen a={a} rect={r} time={step.trimStart} layout="everyday" bare />
    <TapRing t={t} tap={k.tap} target={target} />
    <MomentText text={step.caption} t={t} enter={0} bg="#000000" big={fit(step.caption, 96, 66)} small={fit(step.caption, 96, 66)} light />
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
    {/* Behind the screen, so it never covers UI. */}
    {reward.effect !== "none" && <Confetti t={t} mode={reward.effect} colors={[brand.primary, "#FFFFFF", "#FFC93C"]} />}
    <LockedScreen a={a} rect={r} time={s.trimStart} frozen layout="everyday" bare />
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
    if (tpl === "everyday") return s.type === "hook" ? <LifeHook s={s} p={p} /> : s.type === "step" ? <LifeStep s={s} p={p} /> : <LifeReward s={s} p={p} />;
    return s.type === "hook" ? <Hook s={s} p={p} /> : s.type === "step" ? <StepScene s={s} p={p} /> : <Reward s={s} p={p} />;
  };
  return (
    <AbsoluteFill style={{ background: p.plan.brand.stage, overflow: "hidden" }}>
      {tpl === "in-use" && <DarkStage p={p} />}
      {tpl === "in-use" && p.plan.creator?.broll && (() => {
        const st = scenes(p.plan).filter((x) => x.type === "step");
        return <Sequence from={st[0].from} durationInFrames={st.reduce((n, x) => n + x.frames, 0)} premountFor={PRELOAD}><CreatorBroll files={p.files ?? "/files/"} file={p.plan.creator.broll} /></Sequence>;
      })()}
      {tpl === "steps" && stockBg(p) && <Backdrop files={p.files ?? "/files/"} file={stockBg(p)!} dim={0.2} />}
      {scenes(p.plan).map((s, i) => <Sequence key={i} from={s.from} durationInFrames={s.frames} premountFor={PRELOAD}>{scene(s)}</Sequence>)}
      {tpl === "in-use" && <SpeedOverlay p={p} />}
      {p.plan.audio && <Soundtrack plan={p.plan} files={p.files ?? "/files/"} />}
    </AbsoluteFill>
  );
};

