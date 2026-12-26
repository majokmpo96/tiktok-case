import type { TemplateId } from "./plan";

export type TemplateInfo = { id: TemplateId; name: string; tagline: string; description: string; style: string[]; bestFor: string };

export const TEMPLATES: TemplateInfo[] = [
  {
    id: "steps", name: "Step by step", tagline: "Show exactly how it works",
    description: "A hook, three or four numbered steps with a tap on each, the payoff and an end card.",
    style: ["Bold caption panel", "Close-up on every tap", "Side swipe between screens"],
    bestFor: "Utility apps and first-time users",
  },
  {
    id: "in-use", name: "Someone using the app", tagline: "Point of view, right now",
    description: "Creator-style point of view. The phone fills the frame and captions sit on top like native text stickers.",
    style: ["Large phone", "Sticker captions", "Screens scroll into each other"],
    bestFor: "Social, shopping and entertainment apps",
  },
  {
    id: "everyday", name: "App in everyday life", tagline: "The app inside a real day",
    description: "Each step opens on a moment of the day. A hand holds the phone and the thumb taps through the app.",
    style: ["Illustrated hands", "Moments of the day", "Calm pacing, no close-ups"],
    bestFor: "Lifestyle, finance, health and travel apps",
  },
];
export const template = (id: TemplateId) => TEMPLATES.find((t) => t.id === id)!;
