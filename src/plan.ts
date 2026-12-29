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

/** Music moods and voices the person can pick. "auto" lets the template choose. Files are made on the server, never by the model. */
export const MUSIC_MOODS = ["auto", "upbeat", "chill", "cinematic", "off"] as const;
export const VOICES = ["auto", "creator", "upbeat", "friendly", "warm", "off"] as const;
export const audioSchema = z.strictObject({
  music: z.enum(MUSIC_MOODS).default("auto"),
  voice: z.enum(VOICES).default("auto"),
  /** Music bed made by a music model. Null: no music. */
  bed: z.string().regex(/^audio\/[\w-]+\.mp3$/).nullable().default(null),
  /** One voiceover clip per spoken scene, for exactly the text it was made from. */
  lines: z.array(z.strictObject({
    scene: z.number().int().min(0).max(12), text: z.string().max(80),
    file: z.string().regex(/^audio\/[\w-]+\.wav$/), seconds: z.number().min(0).max(20),
  })).max(10).default([]),
});
export type Audio = z.infer<typeof audioSchema>;
export const NO_AUDIO: Audio = { music: "auto", voice: "auto", bed: null, lines: [] };

/**
 * Creator review: takes of an AI-generated creator saying the whole script, made on the server, plus room b-roll.
 * Their phone never faces the camera, so no app UI is ever generated.
 * `voice` is her voice as it plays: each take whole, from its own sound, placed on the video's timeline (`at`, from
 * `from` seconds into the take). The screens change over it; it is never cut into lines, so no word, level or lip
 * movement is lost. Only a long silence between two lines may be shortened while an app screen is on. The hook shows
 * take 1 from its start and the payoff shows its take at the same moment as the voice, so her lips always match.
 * `lines` are single cut lines from older reviews, still played for those.
 */
const clip = z.string().regex(/^photos\/[\w-]+\.mp4$/).nullable();
export const creatorSchema = z.strictObject({
  hook: clip.default(null), verdict: clip.default(null), broll: clip.default(null),
  face: z.string().regex(/^photos\/[\w-]+\.jpg$/).nullable().default(null),
  verdictAt: z.number().min(0).max(20).default(0),
  lines: z.array(z.strictObject({
    scene: z.number().int().min(0).max(20), text: z.string().max(80),
    file: z.string().regex(/^audio\/voice-creator-[\w-]+\.wav$/), seconds: z.number().min(0).max(20), lead: z.number().min(0).max(8).nullable(),
  })).max(10).default([]),
  voice: z.array(z.strictObject({
    take: z.string().regex(/^photos\/[\w-]+\.mp4$/),
    file: z.string().regex(/^audio\/voice-creator-[\w-]+\.wav$/),
    at: z.number().min(0).max(30), from: z.number().min(0).max(20), seconds: z.number().min(0).max(20),
    /** The lines said in this stretch, with where each starts in the take. */
    lines: z.array(z.strictObject({ scene: z.number().int().min(0).max(20), text: z.string().max(80), start: z.number().min(0).max(20) })).max(10),
  })).max(12).default([]),
});
export type Creator = z.infer<typeof creatorSchema>;
/**
 * The app's logo, placed untouched on the end card and checked by the audit like a screen: the file the person
 * uploaded, or, without one, the app's name cropped by code from one of their screens.
 */
export const logoSchema = z.strictObject({
  file: z.string().regex(/^assets\/logo-[\w]+\.png$/),
  width: z.number().int().positive(), height: z.number().int().positive(),
  source: z.enum(["upload", "screen"]),
  /** The screen it was cropped from. */
  from: z.string().max(200).optional(),
});
export type Logo = z.infer<typeof logoSchema>;
/** The audit's name for the logo among the screens. */
export const LOGO_ID = "logo";

/** Who appears in a creator review and where: written by the agent from the brief and screens, checked by code. */
export const castSchema = z.strictObject({
  gender: z.enum(["woman", "man"]),
  person: z.string().trim().min(1).max(140),
  place: z.string().trim().min(1).max(100),
});
export type Cast = z.infer<typeof castSchema>;
export const NO_CREATOR: Creator = { hook: null, verdict: null, broll: null, face: null, verdictAt: 0, lines: [], voice: [] };

/** Creator review only: a trend effect on the creator's shots. The app screens never take part. */
export const EFFECTS = ["none", "millennial-pause", "genz-shake"] as const;
export type Effect = (typeof EFFECTS)[number];
export const EFFECT_NAMES: Record<Effect, string> = { none: "None", "millennial-pause": "Millennial pause", "genz-shake": "Gen Z shake" };
/** Frames before the hook is said: the Millennial pause's silent beat, or Gen Z shake's phone being propped up. */
// genz-shake: PROP_FRAMES in src/video/Creator.tsx, the phone being propped up.
const LEAD_FRAMES: Record<Effect, number> = { none: 0, "millennial-pause": 30, "genz-shake": 36 };
export const pauseOf = (plan: { template: string; effect?: Effect }) => (plan.template === "in-use" ? LEAD_FRAMES[plan.effect ?? "none"] : 0);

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
  brand: z.strictObject({ name: z.string().max(30), primary: hex, ink: hex, stage: hex, logo: logoSchema.nullable().default(null) }),
  hook: z.strictObject({ text: z.string().max(80), duration: z.number().min(2).max(6) }),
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
  audio: audioSchema.default(NO_AUDIO),
  creator: creatorSchema.default(NO_CREATOR),
  cast: castSchema.nullable().default(null),
  effect: z.enum(EFFECTS).default("none"),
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
