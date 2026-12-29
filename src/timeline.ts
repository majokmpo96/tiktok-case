/**
 * Pure geometry and timing, shared by the renderer and the QA.
 * A UI screen may only be scaled uniformly, moved and clipped by the canvas.
 */
import { LOGO_ID, FPS, H, W, type Asset, type Plan, type Step, type TemplateId } from "./plan";

export type Rect = { x: number; y: number; w: number; h: number };
export type Scene =
  | { type: "hook"; from: number; frames: number; assetId: string; trimStart: number }
  | { type: "step"; from: number; frames: number; index: number; step: Step }
  | { type: "reward"; from: number; frames: number; assetId: string; trimStart: number }
  | { type: "cta"; from: number; frames: number };

export const BEZEL = 14;
export const RADIUS = 58;

/**
 * Where each template puts the phone. top: height of the caption area during steps; hookTop: the same in the hook;
 * enter: frames a step opens on before the phone arrives; zoom: close-up scale (1 for none); slide: how screens change.
 */
export type Layout = { top: number; hookTop: number; fitW: number; fitH: number; phoneY: number; zoom: number; enter: number; slide: "x" | "y" | "none" };
export const LAYOUTS: Record<TemplateId, Layout> = {
  steps: { top: 420, hookTop: 1060, fitW: 780, fitH: 1230, phoneY: 480, zoom: 1.6, enter: 0, slide: "x" },
  "in-use": { top: 330, hookTop: 330, fitW: 900, fitH: 1240, phoneY: 420, zoom: 1.5, enter: 0, slide: "y" },
  everyday: { top: 470, hookTop: H, fitW: 660, fitH: 1160, phoneY: 560, zoom: 1, enter: 20, slide: "none" },
};
export const layoutOf = (t: TemplateId = "steps") => LAYOUTS[t];
/** Kept for the step-by-step template. */
export const PANEL = LAYOUTS.steps.top;
export const HOOK_PANEL = LAYOUTS.steps.hookTop;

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

export function baseRect(a: { width: number; height: number }, template: TemplateId = "steps"): Rect {
  const L = layoutOf(template);
  const k = Math.min(L.fitW / a.width, L.fitH / a.height);
  const w = Math.round(a.width * k), h = Math.round(a.height * k);
  return { x: Math.round((W - w) / 2), y: L.phoneY + Math.round((L.fitH - h) * 0.4), w, h };
}

export type Photo = Plan["photos"][number];
/** The photo behind scene i of the everyday template, when it uses photos. */
export const photoOf = (plan: Plan, i: number): Photo | null =>
  plan.template === "everyday" && plan.hands === "photo" && plan.photos.length ? plan.photos[i % plan.photos.length] : null;
/** The screen fitted inside the photo's green screen: uniform scale, centred. */
export function photoRect(a: Asset, screen: Rect): Rect {
  const k = Math.min(screen.w / a.width, screen.h / a.height);
  const w = Math.round(a.width * k), h = Math.round(a.height * k);
  return { x: screen.x + Math.round((screen.w - w) / 2), y: screen.y + Math.round((screen.h - h) / 2), w, h };
}
/** How far below its place a photo moment is at frame t: it rises in after `enter`. */
export const photoDrop = (t: number, enter: number) => (t >= enter + 12 ? 0 : mix(H, 0, ease((t - enter) / 12)));

export function stepBeats(step: Step, template: TemplateId = "steps") {
  const L = layoutOf(template), o = L.enter;
  const frames = f(step.duration);
  const zoom = step.motion === "zoom" && L.zoom > 1;
  // A held phone: the thumb taps and is gone well before the last frame, which the QA checks.
  const tap = o ? Math.min(Math.max(o + 40, Math.round(frames * 0.5)), frames - 18) : Math.max(44, Math.round(frames * 0.55));
  return {
    frames, zoom, enter: o,
    slideEnd: o + 11,
    zoomIn: [o + 17, o + 29] as const,
    finger: o ? tap - 16 : 33,
    tap,
    zoomOut: [frames - 17, frames - 5] as const,
  };
}

export function stepRect(a: Asset, step: Step, t: number, template: TemplateId = "steps", photo: Photo | null = null): Rect {
  const L = layoutOf(template), b = baseRect(a, template), k = stepBeats(step, template);
  // Photo moments cut straight in, like footage, and hold still so the UI stays sharp.
  if (photo) return photoRect(a, photo.screen);
  if (k.enter) {
    if (t >= k.enter + 12) return b;
    return { ...b, y: mix(H + 60, b.y, ease((t - k.enter) / 12)) };
  }
  if (!k.zoom) return b;
  const p = t < k.zoomOut[0]
    ? smooth((t - k.zoomIn[0]) / (k.zoomIn[1] - k.zoomIn[0]))
    : 1 - smooth((t - k.zoomOut[0]) / (k.zoomOut[1] - k.zoomOut[0]));
  if (p === 0) return b;
  const max = Math.min(L.zoom, (W - 40) / b.w);
  const z = mix(1, Math.max(1, max), p);
  const w = b.w * z, h = b.h * z;
  const focus = step.tap?.y ?? 0.5;
  const centred = (L.top + H) / 2 - focus * h;
  const low = Math.min(b.y, H - 60 - h);
  const r = { x: (W - w) / 2, y: mix(b.y, clamp(centred, low, b.y), p), w, h };
  return p === 1 ? snap(r) : r;
}

/** 0 → hook layout, 1 → step layout; the last frames of the hook move the panel up. */
export const hookProgress = (s: Scene, t: number) => smooth((t - (s.frames - 14)) / 13);
export function hookRect(a: Asset, s: Scene, t: number, template: TemplateId = "steps"): Rect {
  const b = baseRect(a, template);
  if (template === "everyday") return { ...b, y: H + 60 };
  if (template === "in-use") return { ...b, y: t < 18 ? mix(H + 40, b.y, ease((t - 2) / 15)) : b.y };
  const rest = HOOK_PANEL + 60;
  const y = t < 20 ? mix(H + 40, rest, ease((t - 4) / 15)) : mix(rest, b.y, hookProgress(s, t));
  return { ...b, y };
}

/** Creator review with a verdict clip: the payoff screen is a card in the lower right, over the creator. */
export function cardRect(a: { width: number; height: number }, t: number): Rect {
  const w = 430, h = Math.round((a.height * w) / a.width), x = W - w - 56, y = H - h - 150;
  return t >= 14 ? { x, y, w, h } : { x, y: mix(H + 40, y, ease((t - 2) / 12)), w, h };
}
export const creatorOn = (plan: { template: TemplateId; creator?: { hook: string | null; verdict: string | null } }) => ({
  hook: plan.template === "in-use" && !!plan.creator?.hook, verdict: plan.template === "in-use" && !!plan.creator?.verdict,
});

export function rewardRect(a: Asset, t: number, template: TemplateId = "steps", photo: Photo | null = null, card = false): Rect {
  if (card) return cardRect(a, t);
  if (photo) return photoRect(a, photo.screen);
  const b = baseRect(a, template);
  if (template === "everyday") return b;
  const [scale, drop] = template === "in-use" ? [0.92, 40] : [0.88, 80];
  const k = mix(1, scale, ease(t / 14));
  const w = b.w * k, h = b.h * k;
  const r = { x: (W - w) / 2, y: mix(b.y, b.y + drop, ease(t / 14)), w, h };
  return t >= 14 ? snap(r) : r;
}

/** The logo on the end card: on a white tile at the top of the panel, at most 560 x 110 px. */
export const LOGO_TILE = { x: 84, y: 470, pad: 20, maxW: 560, maxH: 110 };
export function logoRect(logo: { width: number; height: number }): Rect {
  const k = Math.min(LOGO_TILE.maxW / logo.width, LOGO_TILE.maxH / logo.height);
  return { x: LOGO_TILE.x + LOGO_TILE.pad, y: LOGO_TILE.y + LOGO_TILE.pad, w: Math.round(logo.width * k), h: Math.round(logo.height * k) };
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
  const tpl = plan.template, L = layoutOf(tpl);
  for (const s of scenes(plan)) {
    const add = (label: string, assetId: string, t: number, rect: Rect, top: number, sourceTime: number) =>
      out.push({ label, frame: s.from + t, assetId, sourceTime, rect, visible: visible(rect, top) });
    if (s.type === "hook") {
      // The everyday template opens on a moment of the day, with no screen to check.
      if (tpl === "everyday") continue;
      // Creator review opens on the creator, with no screen to check.
      if (creatorOn(plan).hook) continue;
      const t = s.frames - 16, a = assets[s.assetId];
      add("Hook", a.id, t, hookRect(a, s, t, tpl), L.hookTop, s.trimStart);
    } else if (s.type === "step") {
      const a = assets[s.step.assetId], k = stepBeats(s.step, tpl);
      const at = (label: string, t: number) =>
        add(`Step ${s.index + 1} · ${label}`, a.id, t, stepRect(a, s.step, t, tpl, photoOf(plan, s.index)), L.top, s.step.trimStart + t / FPS);
      at("full screen", k.enter + 14);
      if (k.zoom) at("close-up", 31);
      at("after tap", s.frames - 2);
    } else if (s.type === "reward") {
      const t = s.frames - 3, a = assets[s.assetId];
      add("Reward", a.id, t, rewardRect(a, t, tpl, photoOf(plan, plan.steps.length), creatorOn(plan).verdict), L.top, s.trimStart);
    } else if (s.type === "cta" && plan.brand.logo) {
      add("End card · logo", LOGO_ID, s.frames - 3, logoRect(plan.brand.logo), 0, 0);
    }
  }
  return out;
}
