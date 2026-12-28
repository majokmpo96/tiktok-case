/** Deliberately damages a copy of a screen the way generative models do, to prove the QA catches it. */
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import type { Asset, Plan } from "../src/plan";
import { abs, frameAt, ocr, run } from "./media";

export const DAMAGES = ["price", "button", "colour", "text"] as const;
export type Damage = (typeof DAMAGES)[number];

export async function damage(kind: Damage, plan: Plan, assets: Record<string, Asset>, outBase: string): Promise<{ assetId: string; master: string; what: string }> {
  const inUse = [...new Set(plan.steps.map((s) => s.assetId))].map((id) => assets[id]);
  const step = plan.steps.find((s) => s.tap && (kind === "price" || kind === "text" ? assets[s.assetId].words.length : true)) ?? plan.steps[0];
  const isPrice = (t: string) => /[$€£]?\d+/.test(t);
  // A real, printed price ("$6.20", "$45"), read with confidence: OCR can find currency-like specks in a product photo.
  const clear = (w: Asset["words"][number]) => /^[$€£]\d+(?:[.,]\d{2})?$/.test(w.text) && w.conf >= 80;
  let a = assets[step.assetId];
  if (kind === "price") a = inUse.find((x) => x.kind === "image" && x.words.some(clear)) ?? inUse.filter((x) => x.words.some((w) => /[$€£]\d/.test(w.text))).sort((p, q) => Number(p.kind === "video") - Number(q.kind === "video"))[0] ?? inUse.find((x) => x.words.some((w) => isPrice(w.text))) ?? a;
  const still = a.kind === "image" ? await readFile(abs(a.master)) : await frameAt(abs(a.master), 0);
  const W = a.width, H = a.height;
  const patches: { left: number; top: number; input: Buffer }[] = [];
  let what = "";
  const crop = (left: number, top: number, width: number, height: number) => sharp(still).extract({ left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }).removeAlpha();

  if (kind === "price" || kind === "text") {
    const words = a.words.length ? a.words : await ocr(still);
    const word = kind === "price"
      ? words.filter(clear).sort((p, q) => q.h - p.h)[0] ?? words.filter((w) => /[$€£]\d/.test(w.text)).sort((p, q) => q.h - p.h)[0] ?? words.find((w) => /\d/.test(w.text))
      : [...words].filter((w) => w.text.length > 4 && !/\d/.test(w.text)).sort((p, q) => q.w * q.h - p.w * p.h)[0];
    if (!word) throw new Error(`No ${kind === "price" ? "price" : "text"} was found on these screens to damage.`);
    const m = word.h * H * 0.25;
    const x = Math.max(0, word.x * W - m), y = Math.max(0, word.y * H - m), w = Math.min(W - x, word.w * W + 2 * m), h = Math.min(H - y, word.h * H + 2 * m);
    if (kind === "text") {
      patches.push({ left: Math.round(x), top: Math.round(y), input: await crop(x, y, w, h).flop().png().toBuffer() });
      what = `Garbled “${word.text}” on ${a.name}`;
    } else {
      const { data, info } = await crop(x, y, w, h).raw().toBuffer({ resolveWithObject: true });
      const bg = [data[0], data[1], data[2]];
      let ink = bg, far = 0;
      for (let i = 0; i < data.length; i += 3) { const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]); if (d > far) { far = d; ink = [data[i], data[i + 1], data[i + 2]]; } }
      const next = word.text.replace(/\d(?=\D*$)/, (d) => String((Number(d) + 1) % 10));
      const esc = next.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}"><rect width="100%" height="100%" fill="rgb(${bg})"/><text x="${m}" y="${m + word.h * H * 0.94}" font-family="Liberation Sans, Arial" font-weight="700" font-size="${word.h * H * 1.2}" textLength="${word.w * W}" lengthAdjust="spacingAndGlyphs" fill="rgb(${ink})">${esc}</text></svg>`;
      patches.push({ left: Math.round(x), top: Math.round(y), input: await sharp(Buffer.from(svg)).png().toBuffer() });
      what = `Changed “${word.text}” to “${next}” on ${a.name}`;
    }
  } else {
    const tap = step.tap ?? { x: 0.5, y: 0.8 };
    const h = Math.round(H * 0.08), top = Math.round(Math.min(H - h - 1, Math.max(0, tap.y * H - h / 2)));
    if (kind === "button") {
      const dy = Math.round(H * 0.02), to = Math.max(0, top - dy);
      patches.push({ left: 0, top: to, input: await crop(0, top, W, h).png().toBuffer() });
      patches.push({ left: 0, top: to + h, input: await crop(0, to + h + dy - 2, W, 2).resize(W, dy, { fit: "fill" }).png().toBuffer() });
      what = `Moved the tapped button ${dy}px on ${a.name}`;
    } else {
      patches.push({ left: 0, top, input: await crop(0, top, W, h).modulate({ hue: 40 }).png().toBuffer() });
      what = `Changed the button colour on ${a.name}`;
    }
  }
  if (a.kind === "image") {
    const master = `${outBase}-damaged.png`;
    await writeFile(abs(master), await sharp(still).composite(patches).png().toBuffer());
    return { assetId: a.id, master, what };
  }
  const overlay = `${outBase}-overlay.png`, master = `${outBase}-damaged.mp4`;
  await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(patches).png().toFile(abs(overlay));
  await run("ffmpeg", ["-y", "-loglevel", "error", "-i", abs(a.master), "-i", abs(overlay), "-filter_complex", "[1]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[o];[0][o]overlay", "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", abs(master)]);
  return { assetId: a.id, master, what };
}
