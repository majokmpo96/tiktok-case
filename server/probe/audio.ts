// Tries the key's music and voice models once and records what each returns (shape, format, length, errors).
// Run by .github/workflows/audio-probe.yml; results go to the media-debug branch. Nothing here runs in the app.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

const key = process.env.GEMINI_API_KEY?.trim() ?? "";
if (!key) throw new Error("No GEMINI_API_KEY");
const out = process.env.OUT ?? "probe-out";
mkdirSync(out, { recursive: true });
const ai = new GoogleGenAI({ apiKey: key, apiVersion: "v1beta", httpOptions: { timeout: 240_000 } });
const log: unknown[] = [];
const dur = (f: string) => { try { return execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_name,sample_rate,channels", "-of", "json", f]).toString(); } catch (e) { return String(e); } };
const shape = (o: any) => JSON.stringify(o, (k, v) => (typeof v === "string" && v.length > 200 ? `<${v.length} chars>` : v)).slice(0, 1500);
const save = (name: string, b64: string, mime = "") => {
  const ext = /mp3|mpeg/.test(mime) ? "mp3" : /wav/.test(mime) ? "wav" : /ogg|opus/.test(mime) ? "ogg" : "raw";
  const f = path.join(out, `${name}.${ext}`); writeFileSync(f, Buffer.from(b64, "base64"));
  if (ext === "raw") { const w = f.replace(/raw$/, "wav"); try { execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", f, w]); return dur(w); } catch (e) { return String(e); } }
  return dur(f);
};
async function tryIt(name: string, fn: () => Promise<any>, pick: (r: any) => { data?: string; mime?: string } | undefined) {
  const t = Date.now();
  try {
    const r = await fn(); const a = pick(r);
    log.push({ name, ok: !!a?.data, ms: Date.now() - t, mime: a?.mime, probe: a?.data ? save(name, a.data, a.mime) : null, shape: shape(r) });
  } catch (e: any) { log.push({ name, ok: false, ms: Date.now() - t, error: String(e?.message ?? e).slice(0, 800) }); }
  console.log(JSON.stringify(log.at(-1)).slice(0, 600));
}
const LINE = "I tried selling my jacket on Reloop. Ten seconds, zero selling fee.";
const MUSIC = "Instrumental only, no vocals. Upbeat modern pop beat for a short vertical app ad, 120 bpm, bright synths, punchy drums, clean ending. 20 seconds.";
const fromInteraction = (r: any) => (r?.output_audio ? { data: r.output_audio.data, mime: r.output_audio.mime_type } : undefined);
const fromGenerate = (r: any) => { const p = r?.candidates?.[0]?.content?.parts?.find((x: any) => x.inlineData); return p ? { data: p.inlineData.data, mime: p.inlineData.mimeType } : undefined; };

for (const model of ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"]) {
  await tryIt(`tts-int-${model}`, () => (ai as any).interactions.create({ model, input: LINE, store: false, generation_config: { speech_config: [{ voice: "Puck", language: "en-US" }] }, response_format: { type: "audio", mime_type: "audio/wav" } }), fromInteraction);
  await tryIt(`tts-gen-${model}`, () => ai.models.generateContent({ model, contents: [{ role: "user", parts: [{ text: `Say in an upbeat, casual creator voice: ${LINE}` }] }], config: { responseModalities: ["AUDIO" as any], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Puck" } } } } }), fromGenerate);
}
for (const model of ["lyria-3-clip-preview", "lyria-3-pro-preview", "lyria-3.5", "lyria-4"]) {
  await tryIt(`music-int-${model}`, () => (ai as any).interactions.create({ model, input: MUSIC, store: false, response_format: { type: "audio", mime_type: "audio/mp3" } }), fromInteraction);
  await tryIt(`music-gen-${model}`, () => ai.models.generateContent({ model, contents: [{ role: "user", parts: [{ text: MUSIC }] }], config: { responseModalities: ["AUDIO" as any] } }), fromGenerate);
}
try { const v: any = await (ai as any).voices?.list?.(); log.push({ name: "voices", shape: shape(v) }); } catch (e: any) { log.push({ name: "voices", error: String(e?.message ?? e).slice(0, 400) }); }
writeFileSync(path.join(out, "results.json"), JSON.stringify(log, null, 2));
