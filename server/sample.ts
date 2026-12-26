import type { Asset, Plan } from "../src/plan";
export const SAMPLE_FILES: [string, string][] = [["photo.png", "image/png"], ["price.png", "image/png"], ["publish.mp4", "video/mp4"], ["sold.png", "image/png"]];
export function samplePlan([photo, price, publish, sold]: Asset[]): Plan {
  const step = (id: string, a: Asset, caption: string, duration: number) => ({ id, assetId: a.id, caption, duration, tap: a.suggestedTap, motion: "zoom" as const, trimStart: 0 });
  return {
    brand: { name: "Reloop", primary: "#E8472B", ink: "#1F1B3A", stage: "#FFD8C9" },
    hook: { text: "That jacket you never wear? Sell it.", duration: 2.8 },
    steps: [step("s1", photo, "Snap a photo", 3.2), step("s2", price, "Set your price", 3.4), step("s3", publish, "Publish. Done.", 3.4)],
    reward: { text: "Sold for $45", subtext: "Same day, zero selling fee", effect: "confetti", assetId: sold.id, duration: 3 },
    cta: { text: "What's in your closet?", button: "Get Reloop", color: "#E8472B", duration: 2.8 },
    brief: "Reloop is a resale app for clothes. Zero selling fee. Audience: people with clothes they no longer wear.",
  };
}
