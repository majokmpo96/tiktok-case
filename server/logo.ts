/** The app's logo: an uploaded file, or the app's name cropped from one of the person's screens. Pixels are never redrawn. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import type { Asset, Logo } from "../src/plan";
import { abs, once } from "./media";

const store = async (png: Buffer, source: Logo["source"], from?: string): Promise<Logo> => {
  const file = `assets/logo-${createHash("sha256").update(png).digest("hex").slice(0, 20)}.png`;
  await once(file, (tmp) => sharp(png).toFile(tmp).then(() => undefined));
  const m = await sharp(png).metadata();
  return { file, width: m.width!, height: m.height!, source, ...(from ? { from } : {}) };
};

/** An uploaded logo, kept as it is: SVG drawn at a size that stays sharp, others decoded losslessly to PNG. */
export async function logoFromFile(path: string, name: string): Promise<Logo> {
  const svg = /\.svg$/i.test(name);
  const img = sharp(await readFile(path), svg ? { density: 384 } : {}).rotate();
  const m = await img.metadata();
  if (!m.width || !m.height) throw new Error("This file isn't an image.");
  const big = svg && Math.max(m.width, m.height) < 1200 ? img.resize({ width: m.width >= m.height ? 1200 : undefined, height: m.height > m.width ? 1200 : undefined }) : img;
  return store(await big.png().toBuffer(), "upload");
}

const letters = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
/**
 * The app's name where it is written largest on a screen, on its own (not inside a sentence), cropped with a margin:
 * the wordmark as the app itself shows it.
 * Only screenshots, where the reading is exact; too small a name (under 28 px tall) would look blurry, so it is not used.
 */
export async function logoFromScreens(name: string, screens: Asset[]): Promise<Logo | null> {
  const want = letters(name);
  if (want.length < 2) return null;
  let best: { a: Asset; x: number; y: number; w: number; h: number } | null = null;
  for (const a of screens) {
    if (a.kind !== "image") continue;
    for (const w of a.words) {
      if (w.conf < 60 || letters(w.text) !== want) continue;
      // A logo stands alone: no other text on its line nearby, or within its margin above and below.
      const m = w.h * 1.2;
      const crowded = a.words.some((o) => o !== w && letters(o.text) && o.x < w.x + w.w + m * (a.height / a.width) && o.x + o.w > w.x - m * (a.height / a.width) && o.y < w.y + w.h + w.h * 0.6 && o.y + o.h > w.y - w.h * 0.6);
      if (crowded) continue;
      const box = { a, x: w.x * a.width, y: w.y * a.height, w: w.w * a.width, h: w.h * a.height };
      if (!best || box.h > best.h) best = box;
    }
  }
  if (!best || best.h < 28) return null;
  const m = best.h * 0.4, a = best.a;
  const left = Math.max(0, Math.floor(best.x - m)), top = Math.max(0, Math.floor(best.y - m));
  const width = Math.min(a.width - left, Math.ceil(best.w + 2 * m)), height = Math.min(a.height - top, Math.ceil(best.h + 2 * m));
  const png = await sharp(abs(a.master)).extract({ left, top, width, height }).png().toBuffer();
  return store(png, "screen", a.name);
}
