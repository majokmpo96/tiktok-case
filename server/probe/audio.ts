// Makes one voiceover line per voice with the app's own code, then has Gemini transcribe each clip, to check the
// voice reads only the line (never its tone instruction). Run by .github/workflows/audio-probe.yml.
import { readFile } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { line } from "../audio";
import { abs } from "../media";

const out = process.env.OUT ?? "probe-out"; mkdirSync(out, { recursive: true });
const TEXT = "Snap a few photos of your jacket.";
const results: unknown[] = [];
for (const voice of ["upbeat", "friendly", "warm"]) {
  try {
    const { file, seconds } = await line(voice, TEXT, AbortSignal.timeout(120_000));
    const wav = await readFile(abs(file));
    writeFileSync(path.join(out, `${voice}.wav`), wav);
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent", {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Transcribe this audio exactly, word for word. Reply with the words only." }, { inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } }] }] }),
    });
    const j: any = await r.json();
    const heard = j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("").trim() ?? `HTTP ${r.status}`;
    results.push({ voice, seconds, heard, clean: !/creator|read this|tip|story|casual|warm/i.test(heard) });
  } catch (e: any) { results.push({ voice, error: String(e?.message ?? e) }); }
  console.log(JSON.stringify(results.at(-1)));
}
writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 2));
