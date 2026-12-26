/**
 * Renders each format's sample as a small preview video (public/previews), so the home and template pages
 * play it at once. Uses the committed media in demo/media. Run after demo/make.ts.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import express from "express";
import { TEMPLATE_IDS, planSchema } from "../src/plan";
import { DATA, abs, closeOcr, ingest } from "./media";
import { prepare, render } from "./render";
import { SAMPLE_FILES, samplePlan } from "./sample";

const media = path.resolve("demo/media"), out = path.resolve("public/previews");
mkdirSync(out, { recursive: true }); mkdirSync(abs("photos"), { recursive: true });
const stock = existsSync(media) ? readdirSync(media).filter((f) => /^bg-[\w-]+\.jpg$/.test(f)) : [];
const sample = existsSync(path.join(media, "sample.json")) ? planSchema.pick({ photos: true, story: true }).parse(JSON.parse(readFileSync(path.join(media, "sample.json"), "utf8"))) : null;
for (const { file } of sample ? [...sample.photos, ...sample.story] : []) copyFileSync(path.join(media, path.basename(file)), abs(file));

const server = express().use("/files/stock", express.static(media)).use("/files", express.static(DATA)).listen(0);
const files = `http://localhost:${(server.address() as any).port}/files/`;
const [list] = await Promise.all([Promise.all(SAMPLE_FILES.map(([f, m]) => ingest(path.resolve("demo/screens", f), f, m))), prepare()]);
const assets = Object.fromEntries(list.map((a) => [a.id, { ...a, url: files + a.master }]));
for (const t of TEMPLATE_IDS) {
  let plan = samplePlan(list, t);
  if (t === "everyday") { if (!sample) { console.log("skip everyday: no sample media"); continue; } plan = { ...plan, hands: "photo", ...sample }; }
  const rel = `previews/${t}.mp4`;
  mkdirSync(abs("previews"), { recursive: true });
  await render({ plan, assets, files, stock }, rel, () => {});
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", abs(rel), "-vf", "scale=540:960:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-an", "-movflags", "+faststart", path.join(out, `${t}.mp4`)]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "4", "-i", abs(rel), "-frames:v", "1", "-vf", "scale=540:960", "-q:v", "4", path.join(out, `${t}.jpg`)]);
  console.log("preview", t);
}
await closeOcr(); server.close();
process.exit(0);
