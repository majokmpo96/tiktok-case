/**
 * The video's colours come from the person's own files, never from a model: colours read from the uploaded
 * screens (and recordings' first frames) and from the brand guidelines. Code assigns the roles.
 */
import sharp from "sharp";
import type { Asset } from "../src/plan";
import type { Guidelines } from "./guidelines";
import { abs } from "./media";

export type Palette = { colors: string[]; primary: string; ink: string; stage: string };
type C = { hex: string; r: number; g: number; b: number; n: number; l: number; s: number };

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
const hsl = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2;
  return { l, s: mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1)) };
};
const parse = (h: string): C => { const n = parseInt(h.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return { hex: h.toUpperCase(), r, g, b, n: 1, ...hsl(r, g, b) }; };
const near = (a: C, b: C) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 48;

/** The colours a screen is made of, most used first: pixels grouped into buckets, each bucket's average. */
async function colorsOf(file: string): Promise<C[]> {
  const { data } = await sharp(abs(file)).resize(72, 128, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 3) {
    const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    const b = buckets.get(k) ?? { r: 0, g: 0, b: 0, n: 0 };
    b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2]; b.n++; buckets.set(k, b);
  }
  return [...buckets.values()].filter((b) => b.n >= 4).map((b) => { const r = b.r / b.n, g = b.g / b.n, bl = b.b / b.n; return { hex: hex(r, g, bl), r, g, b: bl, n: b.n, ...hsl(r, g, bl) }; });
}

export async function paletteOf(assets: Asset[], guidelines: Guidelines | null): Promise<Palette | null> {
  const merged: C[] = [];
  for (const a of assets) for (const c of await colorsOf(a.thumb).catch(() => [])) {
    const m = merged.find((x) => near(x, c));
    if (m) m.n += c.n; else merged.push({ ...c });
  }
  const brand = (guidelines?.colors ?? []).map(parse);
  // Each screen's detected primary button colour counts double: it is the app's own accent.
  for (const a of assets) if (a.accent) { const c = parse(a.accent), m = merged.find((x) => near(x, c)); if (m) m.n *= 2; else merged.push({ ...c, n: 200 }); }
  if (!merged.length && !brand.length) return null;
  const all = [...brand, ...merged.sort((a, b) => b.n - a.n)];
  const pick = (list: C[], score: (c: C) => number) => list.slice().sort((a, b) => score(b) - score(a))[0];
  const vivid = (c: C) => c.s > 0.35 && c.l > 0.25 && c.l < 0.72;
  const primary = brand.find(vivid) ?? pick(merged.filter(vivid), (c) => c.n * c.s * c.s) ?? all[0];
  const ink = brand.find((c) => c.l < 0.22) ?? pick(all.filter((c) => c.l < 0.25), (c) => c.n) ?? pick(all, (c) => -c.l);
  const stage = brand.find((c) => c.l > 0.8 && c.l < 0.98) ?? pick(merged.filter((c) => c.l > 0.8 && c.l < 0.97), (c) => c.n) ?? pick(all, (c) => c.l);
  const colors: string[] = [];
  for (const c of [primary, ink, stage, ...all]) if (c && !colors.includes(c.hex) && !colors.some((h) => near(parse(h), c)) && colors.length < 10) colors.push(c.hex);
  return { colors, primary: primary.hex, ink: ink.hex, stage: stage.hex };
}
