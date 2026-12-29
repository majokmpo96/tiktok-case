import { NO_AUDIO, NO_CREATOR, type Asset, type Plan, type TemplateId } from "../src/plan";
export const SAMPLE_FILES: [string, string][] = [["photo.png", "image/png"], ["price.png", "image/png"], ["publish.mp4", "video/mp4"], ["sold.png", "image/png"]];
export const SAMPLE_BRIEF = "Reloop is a resale app for clothes. Zero selling fee. Audience: people with clothes they no longer wear.";

/** Copy for the fictional sample app, written for each template. */
const COPY: Record<TemplateId, { hook: string; captions: [string, string, string]; reward: [string, string] }> = {
  steps: { hook: "How to sell clothes you never wear", captions: ["Snap a photo", "Set your price", "Publish it"], reward: ["Sold for $45", "Zero selling fee"] },
  "in-use": { hook: "i tried selling my jacket on Reloop", captions: ["two quick pics", "set it at $45", "and… publish"], reward: ["ok it sold for $45", "and zero selling fee?"] },
  everyday: { hook: "Closet full. Nothing to wear.", captions: ["So I sold what I never wear", "Priced it in seconds", "Listed before my coffee"], reward: ["Sold for $45", "Zero selling fee"] },
};

/** Opening scenes of the story template's preview. */
export const SAMPLE_STORY = [
  "point of view of hands opening the doors of a bedroom wardrobe in the morning, soft window light",
  "the open wardrobe crammed with clothes on hangers, a hand pushing them aside, nothing feels right to wear, clothes piled on a chair",
];

export function samplePlan([photo, price, publish, sold]: Asset[], template: TemplateId = "steps"): Plan {
  const c = COPY[template];
  const step = (id: string, a: Asset, caption: string, duration: number) => ({ id, assetId: a.id, caption, duration, tap: a.suggestedTap, motion: "zoom" as const, trimStart: 0 });
  return {
    template, skin: "medium", hands: "illustrated", photos: [], story: [],
    brand: { name: "Reloop", primary: "#E8472B", ink: "#1F1B3A", stage: "#FFD8C9", logo: null },
    hook: { text: c.hook, duration: template === "everyday" ? 3.6 : 2.8 },
    steps: template === "in-use"
      ? [step("s1", photo, c.captions[0], 3), step("s2", price, c.captions[1], 3), step("s3", publish, c.captions[2], 3.2)]
      : [step("s1", photo, c.captions[0], 3.2), step("s2", price, c.captions[1], 3.4), step("s3", publish, c.captions[2], 3.4)],
    reward: { text: c.reward[0], subtext: c.reward[1], effect: "confetti", assetId: sold.id, duration: 3 },
    cta: { text: "What's in your closet?", button: "Get Reloop", color: "#E8472B", duration: 2.8 },
    brief: SAMPLE_BRIEF, seconds: 18, audio: { ...NO_AUDIO }, creator: { ...NO_CREATOR }, cast: null, effect: "none",
  };
}
