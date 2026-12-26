import type { TemplateId } from "./plan";

export type TemplateInfo = { id: TemplateId; name: string; tagline: string; description: string; style: string[]; bestFor: string };

/** Three formats that work on TikTok, each with its own look so they can't be confused. */
export const TEMPLATES: TemplateInfo[] = [
  {
    id: "steps", name: "How-to tutorial", tagline: "\"How to … in 3 steps\"",
    description: "A short lesson: the hook promises a result, then numbered steps teach it, one tap at a time, and a check mark closes it.",
    style: ["Giant step numbers", "Progress bar per step", "Close-up on every tap"],
    bestFor: "Apps with a clear task to teach",
  },
  {
    id: "in-use", name: "Creator review", tagline: "\"I tried this app so you don't have to\"",
    description: "A creator reviews the app on their own screen, in first person, running the whole flow at full speed with a stopwatch, then gives the verdict.",
    style: ["Native text stickers", "Stopwatch and stories bar", "Whip cuts and punch-in zooms"],
    bestFor: "Apps whose value shows in one fast flow",
  },
  {
    id: "everyday", name: "Problem to solution story", tagline: "The problem, in real life, then the fix",
    description: "Opens on real-looking scenes of the everyday problem, then hands pick up the phone and solve it in the app. No faces.",
    style: ["Real-looking photos (Gemini)", "Story opening", "Hands holding the phone"],
    bestFor: "Lifestyle, shopping, finance and health apps",
  },
];
export const template = (id: TemplateId) => TEMPLATES.find((t) => t.id === id)!;
