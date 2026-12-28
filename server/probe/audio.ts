// Makes the music bed for each mood with the app's own code, then has Gemini listen for any singing or speech, to
// check the beds are truly instrumental. Run by .github/workflows/audio-probe.yml.
import { readFile } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bed } from "../audio";
import { abs } from "../media";

const out = process.env.OUT ?? "probe-out"; mkdirSync(out, { recursive: true });
const results: unknown[] = [];
for (const [mood, template] of [["upbeat", "in-use"], ["chill", "steps"], ["cinematic", "everyday"]]) {
  try {
    const file = await bed(mood, template, 16, AbortSignal.timeout(150_000));
    const mp3 = await readFile(abs(file));
    writeFileSync(path.join(out, `${mood}.mp3`), mp3);
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent", {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Listen to this music. Is there any singing, humming, vocal chops, spoken words or any human voice in it? Answer VOICE or NO VOICE, then say where and what." }, { inlineData: { mimeType: "audio/mpeg", data: mp3.toString("base64") } }] }] }),
    });
    const j: any = await r.json();
    results.push({ mood, heard: j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("").trim() ?? `HTTP ${r.status}` });
  } catch (e: any) { results.push({ mood, error: String(e?.message ?? e) }); }
  console.log(JSON.stringify(results.at(-1)));
}
writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
