/**
 * Makes the preview media once, with Gemini and Veo, for the "Make preview media" workflow, which commits it:
 * product photos for the fictional sample app, stock backdrops for two formats, and the story sample's clips and
 * phone photos. Nothing here ever draws app UI. Files that already exist are kept; FORCE=1 makes them again.
 */
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { H, W } from "../src/plan";
import { abs } from "./media";
import { callGemini, geminiKey, photosFor } from "./photos";
import { SAMPLE_STORY, samplePlan } from "./sample";

if (!geminiKey()) { console.error("Set GEMINI_API_KEY."); process.exit(1); }
const out = path.resolve("demo/media"), force = process.env.FORCE === "1";
await mkdir(out, { recursive: true });
const signal = AbortSignal.timeout(15 * 60_000);
// What this key offers for video, for the log: a name and its methods per line.
try {
  const r = await fetch(`${process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com"}/v1beta/models?pageSize=1000`, { headers: { "x-goog-api-key": geminiKey() } });
  const body: any = await r.json();
  const video = (body.models ?? []).filter((m: any) => /veo|video/i.test(m.name + (m.displayName ?? "")));
  console.log(`models: ${body.models?.length ?? 0} offered (HTTP ${r.status}); video models:`, video.length ? "" : "none");
  for (const m of video) console.log(`  ${m.name} — ${(m.supportedGenerationMethods ?? []).join(", ")}`);
  if (process.env.PHOTO_REJECTS) { await mkdir(process.env.PHOTO_REJECTS, { recursive: true }); await writeFile(`${process.env.PHOTO_REJECTS}/models.txt`, (body.models ?? []).map((m: any) => `${m.name} ${(m.supportedGenerationMethods ?? []).join(",")}`).join("\n")); }
} catch (e) { console.log("models: couldn't list", (e as Error).message); }
const NO = "No people, no faces, no text, no logos, no labels, no brand names.";

const stills: [string, string, string, (s: Sharp) => Sharp][] = [
  ["jacket-1.jpg", "1:1", `Professional resale-app product photo of a vintage medium-wash denim trucker jacket with silver buttons, laid flat, front view, centred on a warm light beige linen sheet, soft window daylight, gentle natural shadows, photorealistic, square. ${NO}`, (s) => s.resize(1080, 1080, { fit: "cover" })],
  ["jacket-2.jpg", "1:1", `Photorealistic resale-app photo of a vintage medium-wash denim trucker jacket on a wooden hanger against a plain off-white wall, soft daylight, square. ${NO}`, (s) => s.resize(1080, 1080, { fit: "cover" })],
  ["jacket-3.jpg", "1:1", `Photorealistic close-up of the collar and silver buttons of a vintage medium-wash denim jacket, soft daylight, shallow depth of field, square. ${NO}`, (s) => s.resize(1080, 1080, { fit: "cover" })],
  // Behind the phone in every app's video, so they say nothing about any product: soft, bright or moody spaces.
  ["bg-steps.jpg", "9:16", `Photorealistic vertical photo of a bright, airy modern apartment corner: white wall, large window with sheer curtain, a green plant, a wooden side table, warm morning light, calm neutral tones, softly out of focus. ${NO}`, (s) => s.resize(W, H, { fit: "cover" }).blur(14)],
  ["bg-in-use.jpg", "9:16", `Photorealistic vertical photo of a cozy bedroom at night seen from the bed: warm string lights, a glowing desk lamp, soft bokeh, moody creator vibe, softly out of focus. ${NO}`, (s) => s.resize(W, H, { fit: "cover" }).blur(16)],
];
for (const [name, aspect, prompt, shape] of stills) {
  if (existsSync(path.join(out, name)) && !force) { console.log("kept", name); continue; }
  const raw = await callGemini(prompt, signal, aspect);
  await shape(sharp(raw).rotate().removeAlpha()).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(out, name));
  console.log("made", name);
}

// The story sample: Veo clips of the problem, then phone photos whose green screens take the real UI.
// STORY=1 makes only the story sample again, for example once the key has Veo.
if (!existsSync(path.join(out, "sample.json")) || force || process.env.STORY === "1") {
  const fake = ["a", "b", "c", "d"].map((id) => ({ id, suggestedTap: null })) as unknown as Parameters<typeof samplePlan>[0];
  const plan = { ...samplePlan(fake, "everyday"), hands: "photo" as const };
  if (process.env.PHOTO_REJECTS) await mkdir(process.env.PHOTO_REJECTS, { recursive: true });
  const made = await photosFor(plan, (n, of) => console.log(`sample media ${n} of ${of}`), SAMPLE_STORY).catch((e: Error) => {
    // Keep what was made: the stills are still committed, and the story preview waits for the next run.
    console.error("::warning::Story sample not made:", e.message); return null;
  });
  if (made) for (const { file } of [...made.photos, ...made.story]) await copyFile(abs(file), path.join(out, path.basename(file)));
  if (made) { await writeFile(path.join(out, "sample.json"), JSON.stringify(made, null, 1)); console.log("story:", made.story.map((s) => s.file).join(", ")); }
} else console.log("kept sample.json");
console.log((await readdir(out)).join("\n"));
