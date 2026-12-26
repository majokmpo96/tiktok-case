/**
 * Pure geometry and timing, shared by the renderer and the QA.
 * A UI screen may only be scaled uniformly, moved and clipped by the canvas.
 */
import { FPS, H, W, type Asset, type Plan, type Step } from "./plan";

export type Rect = { x: number; y: number; w: number; h: number };
export type Scene =
  | { type: "hook"; from: number; frames: number; assetId: string; trimStart: number }
  | { type: "step"; from: number; frames: number; index: number; step: Step }
  | { type: "reward"; from: number; frames: number; assetId: string; trimStart: number }
  | { type: "cta"; from: number; frames: number };

export const PANEL = 420; // caption panel height during steps
export const HOOK_PANEL = 1060;
export const BEZEL = 14;
export const RADIUS = 58;
const FIT_W = 780;
const FIT_H = 1230;
const PHONE_Y = PANEL + 60;
const ZOOM = 1.6;

const f = (s: number) => Math.round(s * FPS);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const smooth = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
/** Screens at rest sit on whole pixels, so they are as sharp as the source allows. */
const snap = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const anim = { ease, smooth, mix, clamp };

export function scenes(plan: Plan): Scene[] {
  let at = 0;
  const out: Scene[] = [];
  const first = plan.steps[0], last = plan.steps[plan.steps.length - 1];
  const push = (frames: number, s: object) => { out.push({ ...s, from: at, frames } as Scene); at += frames; };
  push(f(plan.hook.duration), { type: "hook", assetId: first.assetId, trimStart: first.trimStart });
  plan.steps.forEach((step, index) => push(f(step.duration), { type: "step", index, step }));
  // Without a dedicated reward screen, hold the last frame of the last step. Never invent one.
  push(f(plan.reward.duration), {
    type: "reward",
    assetId: plan.reward.assetId ?? last.assetId,
    trimStart: plan.reward.assetId ? 0 : last.trimStart + (f(last.duration) - 1) / FPS,
  });
  push(f(plan.cta.duration), { type: "cta" });
  return out;
}
export const totalFrames = (plan: Plan) => scenes(plan).reduce((n, s) => n + s.frames, 0);

export function baseRect(a: { width: number; height: number }): Rect {
  const k = Math.min(FIT_W / a.width, FIT_H / a.height);
  const w = Math.round(a.width * k), h = Math.round(a.height * k);
  return { x: Math.round((W - w) / 2), y: PHONE_Y + Math.round((FIT_H - h) * 0.4), w, h };
}

export function stepBeats(step: Step) {
  const frames = f(step.duration);
  const zoom = step.motion === "zoom";
  return {
    frames, zoom,
    slideEnd: 11,
    zoomIn: [17, 29] as const,
    finger: 33,
    tap: Math.max(44, Math.round(frames * 0.55)),
    zoomOut: [frames - 17, frames - 5] as const,
  };
}

export function stepRect(a: Asset, step: Step, t: number): Rect {
  const b = baseRect(a), k = stepBeats(step);
  if (!k.zoom) return b;
  const p = t < k.zoomOut[0]
    ? smooth((t - k.zoomIn[0]) / (k.zoomIn[1] - k.zoomIn[0]))
    : 1 - smooth((t - k.zoomOut[0]) / (k.zoomOut[1] - k.zoomOut[0]));
  if (p === 0) return b;
  const max = Math.min(ZOOM, (W - 40) / b.w);
  const z = mix(1, Math.max(1, max), p);
  const w = b.w * z, h = b.h * z;
  const focus = step.tap?.y ?? 0.5;
  const centred = (PANEL + H) / 2 - focus * h;
  const low = Math.min(b.y, H - 60 - h);
  const r = { x: (W - w) / 2, y: mix(b.y, clamp(centred, low, b.y), p), w, h };
  return p === 1 ? snap(r) : r;
}

/** 0 → hook layout, 1 → step layout; the last frames of the hook move the panel up. */
export const hookProgress = (s: Scene, t: number) => smooth((t - (s.frames - 14)) / 13);
export function hookRect(a: Asset, s: Scene, t: number): Rect {
  const b = baseRect(a);
  const rest = HOOK_PANEL + 60;
  const y = t < 20 ? mix(H + 40, rest, ease((t - 4) / 15)) : mix(rest, b.y, hookProgress(s, t));
  return { ...b, y };
}

export function rewardRect(a: Asset, t: number): Rect {
  const b = baseRect(a);
  const k = mix(1, 0.88, ease(t / 14));
  const w = b.w * k, h = b.h * k;
  const r = { x: (W - w) / 2, y: mix(b.y, b.y + 80, ease(t / 14)), w, h };
  return t >= 14 ? snap(r) : r;
}

export type Checkpoint = {
  label: string; frame: number; assetId: string; sourceTime: number; rect: Rect; visible: Rect;
};
const visible = (r: Rect, top: number): Rect => {
  const x = Math.max(0, r.x), y = Math.max(top, r.y);
  return { x, y, w: Math.min(W, r.x + r.w) - x, h: Math.min(H, r.y + r.h) - y };
};

/** Moments where a screen is on show with nothing drawn over it. */
export function checkpoints(plan: Plan, assets: Record<string, Asset>): Checkpoint[] {
  const out: Checkpoint[] = [];
  for (const s of scenes(plan)) {
    const add = (label: string, assetId: string, t: number, rect: Rect, top: number, sourceTime: number) =>
      out.push({ label, frame: s.from + t, assetId, sourceTime, rect, visible: visible(rect, top) });
    if (s.type === "hook") {
      const t = s.frames - 16, a = assets[s.assetId];
      add("Hook", a.id, t, hookRect(a, s, t), HOOK_PANEL, s.trimStart);
    } else if (s.type === "step") {
      const a = assets[s.step.assetId], k = stepBeats(s.step);
      const at = (label: string, t: number) =>
        add(`Step ${s.index + 1} · ${label}`, a.id, t, stepRect(a, s.step, t), PANEL, s.step.trimStart + t / FPS);
      at("full screen", 14);
      if (k.zoom) at("close-up", 31);
      at("after tap", s.frames - 2);
    } else if (s.type === "reward") {
      const t = s.frames - 3, a = assets[s.assetId];
      add("Reward", a.id, t, rewardRect(a, t), PANEL, s.trimStart);
    }
  }
  return out;
}
