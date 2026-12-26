import type { Asset, Plan, TemplateId } from "../src/plan";
export const SAMPLE_FILES: [string, string][] = [["photo.png", "image/png"], ["price.png", "image/png"], ["publish.mp4", "video/mp4"], ["sold.png", "image/png"]];
export const SAMPLE_BRIEF = "Reloop is a resale app for clothes. Zero selling fee. Audience: people with clothes they no longer wear.";

/** Copy for the fictional sample app, written for each template. */
const COPY: Record<TemplateId, { hook: string; captions: [string, string, string]; reward: [string, string] }> = {
  steps: { hook: "That jacket you never wear? Sell it.", captions: ["Snap a photo", "Set your price", "Publish. Done."], reward: ["Sold for $45", "Zero selling fee"] },
  "in-use": { hook: "POV: you finally sell the jacket you never wear", captions: ["snapping two quick pics", "pricing it at $45", "and… publish"], reward: ["Sold for $45", "zero selling fee"] },
  everyday: { hook: "Sunday. Closet clean-out.", captions: ["Coffee. Two photos.", "On the bus. Price set.", "Lunch break. Published."], reward: ["Sold for $45", "Zero selling fee"] },
};

export function samplePlan([photo, price, publish, sold]: Asset[], template: TemplateId = "steps"): Plan {
  const c = COPY[template];
  const step = (id: string, a: Asset, caption: string, duration: number) => ({ id, assetId: a.id, caption, duration, tap: a.suggestedTap, motion: "zoom" as const, trimStart: 0 });
  return {
    template, skin: "medium", hands: "illustrated", photos: [],
    brand: { name: "Reloop", primary: "#E8472B", ink: "#1F1B3A", stage: "#FFD8C9" },
    hook: { text: c.hook, duration: 2.8 },
    steps: [step("s1", photo, c.captions[0], 3.2), step("s2", price, c.captions[1], 3.4), step("s3", publish, c.captions[2], 3.4)],
    reward: { text: c.reward[0], subtext: c.reward[1], effect: "confetti", assetId: sold.id, duration: 3 },
    cta: { text: "What's in your closet?", button: "Get Reloop", color: "#E8472B", duration: 2.8 },
    brief: SAMPLE_BRIEF,
  };
}
