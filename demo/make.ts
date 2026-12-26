/** Regenerates the fictional "Reloop" screens and the sample screen recording. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const dir = path.resolve("demo/screens");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
await page.goto("file://" + path.resolve("demo/screens.html"));
// Product photos made with Gemini by the "Make preview media" workflow, when present, replace the drawn jacket.
const shots = [1, 2, 3].map((n) => path.resolve(`demo/media/jacket-${n}.jpg`)).filter((f) => existsSync(f)).map((f) => "data:image/jpeg;base64," + readFileSync(f).toString("base64"));
// Plain JavaScript text, so the bundler adds no helpers that the page doesn't have.
if (shots.length) await page.evaluate(`(() => {
  const js = ${JSON.stringify(shots)};
  const photo = (el, src) => Object.assign(el.style, { backgroundImage: "url(" + src + ")", backgroundSize: "cover", backgroundPosition: "center" });
  document.querySelectorAll(".pic").forEach((el) => { const svg = el.querySelector("svg"); if (svg) svg.remove(); photo(el, js[0]); });
  document.querySelectorAll(".thumbs i").forEach((el, i) => photo(el, js[i % js.length]));
})()`);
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
