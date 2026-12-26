import { z } from "zod";

export const FPS = 30;
export const W = 1080;
export const H = 1920;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB colour");
const unit = z.number().min(0).max(1);

export const planSchema = z.strictObject({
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
  words: Word[];
  suggestedTap: { x: number; y: number } | null;
  /** Colour of the detected primary button. */
  accent: string | null;
  warnings: string[];
};

export const totalSeconds = (p: Plan) =>
  p.hook.duration + p.steps.reduce((n, s) => n + s.duration, 0) + p.reward.duration + p.cta.duration;
