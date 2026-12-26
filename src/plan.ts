import { z } from "zod";

export const FPS = 30;
export const W = 1080;
export const H = 1920;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB colour");
const unit = z.number().min(0).max(1);

export const TEMPLATE_IDS = ["steps", "in-use", "everyday"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];
export const SKINS = { light: ["#F6D3BC", "#E2B193"], medium: ["#D9A47E", "#BE8862"], tan: ["#B07A52", "#93613D"], deep: ["#6E4530", "#553322"] } as const;
export type Skin = keyof typeof SKINS;

export const planSchema = z.strictObject({
  /** Chosen by the person. The model can't change it. */
  template: z.enum(TEMPLATE_IDS).default("steps"),
  /** Skin tone of the illustrated hands in the everyday template. */
  skin: z.enum(["light", "medium", "tan", "deep"]).default("medium"),
  /** Everyday template: illustrated hands, or photos of real-looking hands made by an image model. */
  hands: z.enum(["illustrated", "photo"]).default("illustrated"),
  /**
   * Photos of hands holding a phone with a blank green screen, made on the server. `screen` is where that green
   * screen sits in the 1080 × 1920 frame, found by code. The app UI is placed there by the locked layer.
   */
  photos: z.array(z.strictObject({
    file: z.string().regex(/^photos\/[\w-]+\.jpg$/),
    screen: z.strictObject({ x: z.number().int().min(0).max(W), y: z.number().int().min(0).max(H), w: z.number().int().min(200).max(W), h: z.number().int().min(300).max(H) }),
  })).max(6).default([]),
  /** Everyday template: clips or photos of the problem (no phone, no faces) that open the story, made on the server. */
  story: z.array(z.strictObject({ file: z.string().regex(/^photos\/[\w-]+\.(jpg|mp4)$/) })).max(2).default([]),
  brand: z.strictObject({ name: z.string().max(30), primary: hex, ink: hex, stage: hex }),
  hook: z.strictObject({ text: z.string().max(80), duration: z.number().min(2).max(5) }),
  steps: z
    .array(
      z.strictObject({
        id: z.string(),
        assetId: z.string(),
        caption: z.string().max(60),
        duration: z.number().min(2.4).max(6),
        tap: z.strictObject({ x: unit, y: unit }).nullable(),
        motion: z.enum(["zoom", "still"]),
        /** Seconds into a screen recording where this step starts. */
        trimStart: z.number().min(0).default(0),
      }),
    )
    .min(1)
    .max(5),
  reward: z.strictObject({
    text: z.string().max(30),
    subtext: z.string().max(50),
    effect: z.enum(["confetti", "burst", "none"]),
    assetId: z.string().nullable(),
    duration: z.number().min(2).max(5),
  }),
  cta: z.strictObject({
    text: z.string().max(60),
    button: z.string().max(24),
    color: hex,
    duration: z.number().min(2).max(5),
  }),
  brief: z.string().max(2000).default(""),
  /** The length the person chose; code fits the timing to it. */
  seconds: z.number().int().min(15).max(20).default(18),
});
export type Plan = z.infer<typeof planSchema>;
export type Step = Plan["steps"][number];

export type Word = { text: string; x: number; y: number; w: number; h: number; conf: number };
export type Asset = {
  id: string;
  name: string;
  kind: "image" | "video";
  /** Untouched upload. */
  original: string;
  sha256: string;
  /** Hash of the master, so a file changed on disk is refused before rendering. */
  masterSha: string;
  /** Losslessly decoded PNG, or constant-frame-rate MP4. This is what the renderer shows. */
  master: string;
  thumb: string;
  width: number;
  height: number;
  /** Seconds; recordings only. */
  duration: number | null;
  /** Size of the upload, in bytes. */
  bytes?: number;
  words: Word[];
  suggestedTap: { x: number; y: number } | null;
  /** Colour of the detected primary button. */
  accent: string | null;
  warnings: string[];
};

export const totalSeconds = (p: Plan) =>
  p.hook.duration + p.steps.reduce((n, s) => n + s.duration, 0) + p.reward.duration + p.cta.duration;
