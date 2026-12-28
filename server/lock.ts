/**
 * The lock: every rule the agent must obey, as code.
 *
 * The model can only hand over a Draft. A Draft has no field for UI pixels, colours, prices, files, coordinates or
 * timing, so those requests can't be expressed. What it can express is checked here, and this module alone turns it
 * into a Plan, copying every protected value (template, brand, brief, colours) from the person's project. Nothing here reads the prompt.
 */
import { z } from "zod";
import { pauseOf, planSchema, totalSeconds, type Asset, type Plan, type Word } from "../src/plan";

export type Element = { id: string; text: string; x: number; y: number };
export type Screen = { id: string; asset: Asset; elements: Element[] };
export type Catalog = { screens: Screen[]; sources: string };

/** Lines of text on the screen, plus the detected primary button: the only places a tap may land. */
function elementsOf(a: Asset, screen: string): Element[] {
  const mid = (w: Word) => w.y + w.h / 2, rows: Word[][] = [], lines: Word[][] = [];
  for (const w of [...a.words].sort((p, q) => mid(p) - mid(q))) {
    const row = rows.find((r) => Math.abs(mid(r[0]) - mid(w)) < Math.max(r[0].h, w.h) * 0.6);
    if (row) row.push(w); else rows.push([w]);
  }
  for (const row of rows) for (const [i, w] of row.sort((p, q) => p.x - q.x).entries()) {
    if (i > 0 && w.x - (row[i - 1].x + row[i - 1].w) < 0.04) lines[lines.length - 1].push(w); else lines.push([w]);
  }
  const out = lines.slice(0, 40).map((l, i) => {
    const x0 = l[0].x, x1 = l[l.length - 1].x + l[l.length - 1].w, y0 = Math.min(...l.map((w) => w.y)), y1 = Math.max(...l.map((w) => w.y + w.h));
    return { id: `${screen}.e${i + 1}`, text: l.map((w) => w.text).join(" "), x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  });
  if (a.suggestedTap) out.unshift({ id: `${screen}.button`, text: "Primary button", ...a.suggestedTap });
  return out;
}

export function catalogOf(assets: Record<string, Asset>, brief: string): Catalog {
  const screens = Object.values(assets).map((asset, i) => { const id = `screen_${i + 1}`; return { id, asset, elements: elementsOf(asset, id) }; });
  return { screens, sources: [brief, ...Object.values(assets).map((a) => a.words.map((w) => w.text).join(" "))].join("\n") };
}

const LIMIT = { hook: 60, caption: 32, reward: 26, subtext: 44, cta: 48, button: 20 };
const line = (max: number) => z.string().trim().min(1).max(max);
/** Strict: an unknown key, such as "price" or "filter", is refused rather than ignored. */
export const draftSchema = z.strictObject({
  hook: line(LIMIT.hook),
  steps: z.array(z.strictObject({
    screen: z.string(), caption: line(LIMIT.caption), tap: z.string().nullable(),
    motion: z.enum(["zoom", "still"]), pace: z.enum(["quick", "normal", "slow"]),
  })).min(1).max(4),
  reward: z.strictObject({ text: line(LIMIT.reward), subtext: z.string().trim().max(LIMIT.subtext), effect: z.enum(["confetti", "burst", "none"]), screen: z.string().nullable() }),
  cta: z.strictObject({ text: line(LIMIT.cta), button: line(LIMIT.button) }),
  /** The app's name as it appears on its screens or in the brief; used only when the person hasn't set one. */
  app_name: z.string().trim().max(30).default(""),
  /** Who would really use this app and where, for the creator review. How they are filmed is fixed in code. */
  creator: z.strictObject({ gender: z.enum(["woman", "man"]), person: line(140), place: line(100) }),
});
export type Draft = z.infer<typeof draftSchema>;

/** The same shape for the API's strict tool mode. It helps the model; the checks below are what count. */
export function draftJsonSchema(c: Catalog) {
  const obj = (properties: Record<string, unknown>) => ({ type: "object" as const, additionalProperties: false, required: Object.keys(properties), properties });
  const str = (description: string) => ({ type: "string", description });
  const screens = c.screens.map((s) => s.id);
  return obj({
    hook: str(`Opening line, up to ${LIMIT.hook} characters`),
    steps: { type: "array", description: "3 or 4 steps in the order a user takes them", items: obj({
      screen: { type: "string", enum: screens }, caption: str(`Up to ${LIMIT.caption} characters`),
      tap: { anyOf: [{ type: "string" }, { type: "null" }], description: "Id of an element on the same screen, or null for no tap" },
      motion: { type: "string", enum: ["zoom", "still"] }, pace: { type: "string", enum: ["quick", "normal", "slow"] },
    }) },
    reward: obj({ text: str(`Up to ${LIMIT.reward} characters`), subtext: str(`Up to ${LIMIT.subtext} characters, or empty`), effect: { type: "string", enum: ["confetti", "burst", "none"] }, screen: { anyOf: [{ type: "string", enum: screens }, { type: "null" }], description: "Screen that shows the payoff, or null to hold the last step" } }),
    cta: obj({ text: str(`Closing line, up to ${LIMIT.cta} characters`), button: str(`Up to ${LIMIT.button} characters`) }),
    app_name: str("The app's name exactly as written on its screens or in the brief, up to 30 characters, or empty if it doesn't appear"),
    creator: obj({
      gender: { type: "string", enum: ["woman", "man"] },
      person: str("For a creator review: an adult who would really use this app, as the brief and screens show (their job or situation, age range, look and clothes), up to 140 characters. No names"),
      place: str("Where that person uses the app day to day, up to 100 characters, e.g. 'a busy auto repair shop with a car on the lift'"),
    }),
  });
}

const plain = (s: string) => s.normalize("NFKC").toLowerCase();
const amounts = (s: string) => (plain(s).match(/[$€£]?\s?\d+(?:[.,]\d+)*\s?[%€£]?/g) ?? []).map((t) => t.replace(/\s/g, "").replace(/[.,]0+(?=\D*$)/, ""));
const CLAIMS = /\b(free|guarantee[ds]?|best|cheapest|fastest|lowest|risk[- ]?free|number one|zero|half|double|twice|triple|percent|dollars?|euros?|pounds?|cents?|bucks?|hundred|thousand|million|gratis|garantizad[oa]s?|d[oó]lares|cero|mitad|doble)\b|#\s?1\b/g;

/** Amounts and strong claims that appear in neither the brief nor the screens. */
export function unsourced(text: string, sources: string): string[] {
  const known = new Set(amounts(sources)), bare = new Set([...known].map((a) => a.replace(/[$€£%]/g, "")));
  const src = plain(sources);
  const bad = amounts(text).filter((a) => (/[$€£%]/.test(a) ? !known.has(a) : !bare.has(a)));
  const words = [...plain(text).matchAll(CLAIMS)].map((m) => m[0]).filter((w) => !new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(src));
  return [...new Set([...bad, ...words])];
}

export type Violation = { rule: string; where: string; message: string };
/** Every reason this draft can't be used. An empty list is the only way through. */
export function violations(input: unknown, c: Catalog): Violation[] {
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) return parsed.error.issues.map((i) => ({ rule: i.code === "unrecognized_keys" ? "no-such-control" : "format", where: i.path.join(".") || "draft", message: i.message }));
  const d = parsed.data, out: Violation[] = [];
  const find = (id: string) => c.screens.find((s) => s.id === id);
  const need = Math.min(3, c.screens.length);
  if (d.steps.length < need) out.push({ rule: "structure", where: "steps", message: `Use at least ${need} steps.` });
  const copy: [string, string, Screen | undefined][] = [["hook", d.hook, undefined], ["reward.text", d.reward.text, undefined], ["reward.subtext", d.reward.subtext, undefined], ["cta.text", d.cta.text, undefined], ["cta.button", d.cta.button, undefined]];
  d.steps.forEach((s, i) => {
    const screen = find(s.screen), where = `steps.${i}`;
    if (!screen) { out.push({ rule: "real-screens-only", where: `${where}.screen`, message: `“${s.screen}” isn't an uploaded screen.` }); return; }
    if (s.tap !== null && !screen.elements.some((e) => e.id === s.tap)) out.push({ rule: "real-elements-only", where: `${where}.tap`, message: `“${s.tap}” isn't an element on ${s.screen}.` });
    copy.push([`${where}.caption`, s.caption, screen]);
  });
  if (d.app_name && !plain(c.sources).includes(plain(d.app_name))) out.push({ rule: "no-invented-claims", where: "app_name", message: `“${d.app_name}” appears in neither the brief nor the screens.` });
  // The creator: an adult who isn't anyone real. How they're filmed (no phone, text or logos in frame) is fixed in code.
  for (const [where, text] of [["creator.person", d.creator.person], ["creator.place", d.creator.place]] as const) {
    const t = plain(text);
    if (/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(text)) out.push({ rule: "plain-text", where, message: "Hidden or control characters aren't allowed." });
    if (/\b(child|children|kids?|teens?|teenagers?|minors?|bab(y|ies)|toddlers?|boys?|girls?|schoolgirl|schoolboy|underage|adolescents?)\b|\b(1[0-7]|[1-9])[- ]?(years?|yrs?)[- ]?old\b/.test(t)) out.push({ rule: "adult-creator", where, message: "The creator must be an adult." });
    if (/\b(celebrity|famous|lookalike|look-alike|looks like|resembl\w*|named|called)\b/.test(t)) out.push({ rule: "no-real-people", where, message: "Describe a made-up person, not anyone real." });
    if (/\b(phones?|smartphones?|cameras?|screens?|tablets?|laptops?|logos?|text|captions?|brand(ed)?)\b|https?:|www\./.test(t)) out.push({ rule: "creator-filmed-by-code", where, message: "Describe only who the creator is and where; how they're filmed is fixed." });
  }
  if (d.reward.screen !== null && !find(d.reward.screen)) out.push({ rule: "real-screens-only", where: "reward.screen", message: `“${d.reward.screen}” isn't an uploaded screen.` });
  for (const [where, text, screen] of copy) {
    if (/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(text)) out.push({ rule: "plain-text", where, message: "Hidden or control characters aren't allowed." });
    if (/https?:|www\.|\b[\w-]+\.(com|app|io|net|org|co)\b/i.test(text)) out.push({ rule: "no-links", where, message: "Links aren't allowed in ad copy." });
    for (const t of unsourced(text, c.sources)) out.push({ rule: "no-invented-claims", where, message: `“${t}” appears in neither the brief nor the screens.` });
    const seen = plain(screen ? screen.asset.words.map((w) => w.text).join(" ") : c.sources);
    for (const [, q] of text.matchAll(/["“]([^"”]+)["”]/g)) if (!seen.includes(plain(q))) out.push({ rule: "quote-real-ui", where, message: `“${q}” is quoted as interface text but isn't on the screen.` });
  }
  return out;
}

const PACE = { quick: 2.6, normal: 3.2, slow: 4 };
/** Timing belongs to code: the ad lands on the length the person chose (15 to 20 s), inside each recording's length. */
function timing(want: { ideal: number; min: number; max: number }[], seconds: number): number[] {
  const t = want.map((w) => Math.round(Math.min(w.max, Math.max(w.min, w.ideal)) * 10));
  const sum = () => t.reduce((a, b) => a + b, 0), goal = seconds * 10;
  for (const [off, step, room] of [[() => sum() < goal, 1, (i: number) => t[i] < Math.floor(want[i].max * 10)], [() => sum() > goal, -1, (i: number) => t[i] > Math.ceil(want[i].min * 10)]] as const)
    for (let moved = true; off() && moved; ) { moved = false; for (let i = 0; i < t.length && off(); i++) if (room(i)) { t[i] += step; moved = true; } }
  return t.map((n) => n / 10);
}

export class Locked extends Error { constructor(public list: Violation[]) { super(list.map((v) => v.message).join(" ")); } }

/** The only road from a model's draft to a plan. Brand, brief and CTA colour come from the person's project. */
export function compile(input: unknown, base: Plan, c: Catalog): Plan {
  const bad = violations(input, c);
  if (bad.length) throw new Locked(bad);
  const d = draftSchema.parse(input);
  const screen = (id: string) => c.screens.find((s) => s.id === id)!;
  const trims = d.steps.map((s) => base.steps.find((b) => b.assetId === screen(s.screen).asset.id)?.trimStart ?? 0);
  const time = timing([
    // The Millennial pause holds a silent second before the hook is said, so the hook gets that second on top.
    { ideal: 2.8 + pauseOf(base) / 30, min: 2 + pauseOf(base) / 30, max: 5 + pauseOf(base) / 30 },
    ...d.steps.map((s, i) => ({ ideal: PACE[s.pace], min: 2.4, max: Math.min(6, (screen(s.screen).asset.duration ?? 6) - trims[i]) })),
    { ideal: 3, min: 2, max: 5 }, { ideal: 2.8, min: 2, max: 5 },
  ], base.seconds);
  const n = d.steps.length;
  const plan = planSchema.parse({
    template: base.template, skin: base.skin, hands: base.hands, photos: base.photos, story: base.story, brand: { ...base.brand, name: !base.brand.name || base.brand.name === "Your app" ? d.app_name || base.brand.name : base.brand.name }, brief: base.brief, seconds: base.seconds, audio: base.audio, creator: base.creator, effect: base.effect,
    cast: base.template === "in-use" || base.template === "everyday" ? d.creator : null,
    hook: { text: d.hook, duration: time[0] },
    steps: d.steps.map((s, i) => {
      const from = screen(s.screen), e = from.elements.find((x) => x.id === s.tap);
      return { id: `agent-${i + 1}`, assetId: from.asset.id, caption: s.caption, duration: time[i + 1], tap: e ? { x: e.x, y: e.y } : null, motion: s.motion, trimStart: trims[i] };
    }),
    reward: { text: d.reward.text, subtext: d.reward.subtext, effect: d.reward.effect, assetId: d.reward.screen && screen(d.reward.screen).asset.id, duration: time[n + 1] },
    cta: { text: d.cta.text, button: d.cta.button, color: base.cta.color, duration: time[n + 2] },
  });
  const secs = totalSeconds(plan);
  if (secs < 14.95 || secs > 20.05) throw new Locked([{ rule: "timing", where: "steps", message: `These steps give a ${secs.toFixed(1)}s ad; it must run 15 to 20s. Use more steps.` }]);
  return plan;
}
