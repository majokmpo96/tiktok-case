/** Regenerates the fictional "Reloop" screens and the sample screen recording. */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const dir = path.resolve("demo/screens");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
await page.goto("file://" + path.resolve("demo/screens.html"));
for (const id of ["photo", "price", "sold"]) {
  await page.evaluate((i: string) => (window as any).show(i), id);
  await page.screenshot({ path: `${dir}/${id}.png` });
}
await page.evaluate(() => (window as any).show("publish"));
const tmp = mkdtempSync(path.join(tmpdir(), "rec-"));
for (let i = 0; i < 150; i++) {
  await page.evaluate((t: number) => (window as any).at(t), i / 30);
  await page.screenshot({ path: `${tmp}/${String(i).padStart(4, "0")}.png` });
}
await browser.close();
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "30", "-i", `${tmp}/%04d.png`, "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-crf", "14", `${dir}/publish.mp4`]);
