/** Uses a running server the way a person would: template, generate, design audit, export, publish, history.
 *  APP_URL and APP_PASSWORD say which server. Stands in for the Claude API on port 4999 (first a draft with an
 *  invented price, then a valid one) and for Gemini on port 4998 (a photo with a green phone screen). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const url = process.env.APP_URL ?? "http://127.0.0.1:4300", t0 = Date.now();
const headers = { "content-type": "application/json", authorization: "Basic " + Buffer.from(`demo:${process.env.APP_PASSWORD ?? ""}`).toString("base64") };
const secs = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const wait = async <T,>(what: string, limit: number, f: () => Promise<T | false>, booting = false): Promise<T> => {
  for (const end = Date.now() + limit * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) { const v = await f().catch((e) => { if (!booting) throw new Error(`The server stopped responding during ${what} at ${secs()}`, { cause: e }); return false as const; }); if (v) return v; }
  throw new Error(`Timed out waiting for ${what}`);
};

let calls = 0;
const step = (n: number, caption: string) => ({ screen: `screen_${n}`, caption, tap: `screen_${n}.button`, motion: "zoom", pace: "normal" });
const draft = (second: string) => ({ hook: "Somewhere in your closet is $45.", steps: [step(1, "Take a few photos"), step(2, second), step(3, "Publish it")], reward: { text: "Sold for $45", subtext: "Zero selling fee", effect: "burst", screen: "screen_4" }, cta: { text: "Clear a hanger. Get paid.", button: "Get Reloop" }, creator: { gender: "woman", person: "a woman in her thirties who resells the clothes she never wears", place: "her bright bedroom with a clothes rail" } });
const api = http.createServer((q, r) => { q.resume().on("end", () => {
  calls++;
  const content = calls < 3 ? [{ type: "tool_use", id: `t${calls}`, name: "propose_ad", input: draft(calls === 1 ? "Now only $19" : "Pick your price") }] : [{ type: "text", text: "Done." }];
  r.setHeader("content-type", "application/json");
  r.end(JSON.stringify({ id: `m${calls}`, type: "message", role: "assistant", model: "stand-in", content, stop_reason: calls < 3 ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
}); }).listen(4999, "127.0.0.1");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><rect width="1080" height="1920" fill="#7a6a5a"/><rect x="230" y="560" width="620" height="1100" rx="60" fill="#c58f6c"/><rect x="270" y="420" width="540" height="1180" rx="56" fill="#111"/><rect x="300" y="450" width="480" height="1120" rx="40" fill="#00ff00"/></svg>`;
const photo = (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
// Stand-ins for the speech model (raw 16-bit PCM, as some models send it) and the music model (MP3).
const tmp = mkdtempSync(path.join(tmpdir(), "smoke-"));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=220:d=1.2", "-ar", "24000", "-ac", "1", "-f", "s16le", path.join(tmp, "v.pcm")]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=25", "-c:a", "libmp3lame", path.join(tmp, "m.mp3")]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=24:d=6", "-f", "lavfi", "-i", "sine=f=300:d=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(tmp, "c.mp4")]);
const speech = readFileSync(path.join(tmp, "v.pcm")).toString("base64"), music = readFileSync(path.join(tmp, "m.mp3")).toString("base64"), clip = readFileSync(path.join(tmp, "c.mp4")).toString("base64");
// The video model "says" the line it was asked for; the stand-in transcription hears the last such line.
// A take says each line as its own tone, with silence between: the stand-in listener knows a line by its tone.
let filmed = 0, paused = false, propped = false;
const tones: { hz: number; text: string }[] = [];
function takeClip(lines: string[], lead: number) {
  const parts = lines.map((text) => { const hz = 300 + 60 * tones.length; tones.push({ hz, text }); return hz; });
  const dur = lead + lines.length * 1.6 + 0.6, f = path.join(tmp, `take${filmed}.mp4`);
  const expr = parts.map((hz, i) => `between(t\\,${(lead + i * 1.6).toFixed(2)}\\,${(lead + i * 1.6 + 0.8).toFixed(2)})*sin(2*PI*${hz}*t)`).join("+");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc2=s=720x1280:r=24:d=${dur}`, "-f", "lavfi", "-i", `aevalsrc=0.5*(${expr}):s=24000:d=${dur}`, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", f]);
  return readFileSync(f).toString("base64");
}
/** The tones in a WAV (48 kHz mono 16-bit), one per loud stretch, from their zero crossings: a whole take has several. */
function tonesOf(b64: string) {
  const buf = Buffer.from(b64, "base64"), at = buf.indexOf("data") + 8, rate = buf.readUInt32LE(24);
  const x: number[] = []; for (let i = at; i + 1 < buf.length; i += 2) x.push(buf.readInt16LE(i));
  const loud = x.map((v, i) => (Math.abs(v) > 2000 ? i : -1)).filter((i) => i >= 0);
  const runs: [number, number][] = [];
  for (const i of loud) { const r = runs[runs.length - 1]; if (r && i - r[1] < rate * 0.2) r[1] = i; else runs.push([i, i]); }
  return runs.filter(([a, b]) => b - a > rate * 0.1).map(([a, b]) => {
    let n = 0; for (let i = a + 1; i <= b; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++;
    return n / 2 / ((b - a) / rate);
  });
}
let photos = 0, voiced = 0, scored = 0;
const gemini = http.createServer((q, r) => { let body = ""; q.on("data", (c) => (body += c)).on("end", () => {
  r.setHeader("content-type", "application/json");
  // Speech comes through the interactions API, with the tone in speech_metadata (never in the text that is read).
  if (/\/interactions/.test(q.url ?? "") && /omni/.test(body)) {
    const req = JSON.parse(body), text = typeof req.input === "string" ? req.input : req.input.find((x: any) => x.type === "text").text;
    assert.match(text, /the camera IS her phone, so no phone/, "no phone is ever in the creator's shot");
    if (/looks silently into the lens/.test(text)) paused = true;
    if (/steps back from the camera into frame/.test(text)) propped = true;
    const lines = [...text.matchAll(/\d+\. "([^"]*)"/g)].map((m) => m[1]);
    filmed++;
    const data = lines.length ? takeClip(lines, /silently|steps back from the camera/.test(text) ? 1.3 : 0.3) : clip;
    r.end(JSON.stringify({ id: `c${filmed}`, status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data }] }] }));
    return;
  }
  if (/Transcribe the speech/.test(body)) {
    const said = tonesOf(JSON.parse(body).contents[0].parts[1].inlineData.data).map((hz) => tones.find((t) => Math.abs(t.hz - hz) < 20)?.text ?? "").join(" ");
    r.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: `CLEAN\n${said}` }] } }] })); return;
  }
  if (/Is a phone, smartphone or camera visible/.test(body)) { r.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "NO PHONE" }] } }] })); return; }
  if (/Is there any singing/.test(body)) { r.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "NO VOICE" }] } }] })); return; }
  if (/\/interactions/.test(q.url ?? "")) {
    const req = JSON.parse(body || "{}"), input = req.input?.[0];
    assert.ok(input?.annotations?.[0]?.type === "speech_metadata" && !/read this|creator/i.test(input.text), `speech request: ${body.slice(0, 300)}`);
    voiced++;
    r.end(JSON.stringify({ id: `i${voiced}`, status: "completed", steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/L16;codec=pcm;rate=24000", data: speech }] }] }));
    return;
  }
  const part = /tts/.test(q.url ?? "") ? (voiced++, { mimeType: "audio/L16;codec=pcm;rate=24000", data: speech })
    : /lyria/.test(q.url ?? "") ? (scored++, { mimeType: "audio/mpeg", data: music })
    : (photos++, { mimeType: "image/png", data: photo });
  r.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: part }] } }] }));
}); }).listen(4998, "127.0.0.1");

const get = async (p: string): Promise<any> => (await fetch(url + p, { headers })).json();
const post = async (p: string): Promise<any> => { const r = await fetch(url + p, { method: "POST", headers, body: "{}" }); const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j; };

const send = async (method: string, p: string, body: unknown = {}): Promise<any> => { const r = await fetch(url + p, { method, headers, body: JSON.stringify(body) }); const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j; };

await wait("the server", 60, async () => (await fetch(url + "/healthz")).ok, true);
if (process.env.APP_PASSWORD) for (const p of ["/", "/api/home", "/files/state.json"]) assert.equal((await fetch(url + p)).status, 401, `${p} without a password`);
assert.equal((await fetch(url + "/api/projects", { method: "POST", headers: { ...headers, "sec-fetch-site": "cross-site" }, body: "{}" })).status, 403);
console.log("up and locked", secs());
const home = await wait("template previews", 120, async () => { const h = await get("/api/home"); return h.sample && h; });
assert.deepEqual(Object.keys(home.sample.plans).sort(), ["everyday", "in-use", "steps"]);
const { id: pid } = await send("POST", "/api/projects", { template: "everyday", sample: true });
const P = `/api/projects/${pid}`;
const fresh = await get(P);
assert.equal(fresh.plan.hands, process.env.EXPECT_PHOTOS === "0" ? "illustrated" : "photo"); console.log("project created", secs());
await send("POST", `${P}/generate`, {});
const job = await wait("generation", 240, async () => { const x = await get(P); return x.job?.finishedAt && x; });
assert.equal(job.job.error, undefined, job.job.error);
const kinds = job.job.log.map((e: any) => e.kind);
assert.deepEqual(kinds.slice(0, 3), ["blocked", "accepted", "done"], JSON.stringify(job.job.log));
if (fresh.plan.hands === "photo") { assert.equal(job.plan.photos.length, job.plan.steps.length + 1, JSON.stringify(job.job.log)); assert.ok(photos >= job.plan.photos.length); }
assert.equal(job.iterations.length, 1); assert.ok(job.iterations[0].seconds > 0); console.log("generated", job.plan.photos.length, "photos", secs());
if (process.env.EXPECT_PHOTOS !== "0") {
  // Music and one voiceover line per scene, made for the copy the agent wrote.
  assert.match(job.plan.audio.bed ?? "", /^audio\/music-cinematic-/, JSON.stringify(job.job.log));
  assert.equal(job.plan.audio.lines.length, job.plan.steps.length + 3, JSON.stringify(job.plan.audio));
  assert.ok(job.plan.audio.lines.every((l: any) => /^audio\/voice-warm-/.test(l.file) && l.seconds > 0.5));
  assert.equal((await fetch(`${url}/files/${job.plan.audio.lines[0].file}`, { headers })).status, 200);
  const quiet = await send("POST", `${P}/audio`, { music: "upbeat", voice: "off" });
  assert.equal(quiet.plan.audio.lines.length, 0); assert.match(quiet.plan.audio.bed, /^audio\/music-upbeat-/);
  const back = await send("POST", `${P}/audio`, { music: "auto", voice: "auto" });
  assert.equal(back.plan.audio.lines.length, job.plan.steps.length + 3); assert.equal(voiced, job.plan.steps.length + 3, "voice lines are cached");
  console.log("music and voiceover", scored, "tracks", voiced, "lines", secs());
}
const { id } = await send("POST", `${P}/render`, { purpose: "audit" });
const v = await wait("the design audit", 420, async () => { const x = (await get(P)).versions.find((y: any) => y.id === id); return (x.stage === "done" || x.stage === "error") && x; });
assert.equal(v.stage, "done", v.error); assert.equal(v.report.status, "pass", JSON.stringify(v.report.findings)); console.log("rendered and audited", secs());
const again = await send("POST", `${P}/render`, { purpose: "export" });
assert.deepEqual(again, { id, reused: true });
const video = await fetch(`${url}${P}/versions/${id}/download`, { headers });
assert.equal(video.status, 200);
const mp4 = Buffer.from(await video.arrayBuffer()); assert.ok(mp4.byteLength > 200_000);
if (process.env.EXPECT_PHOTOS !== "0") {
  execFileSync("sh", ["-c", `cat > ${tmp}/out.mp4`], { input: mp4 });
  const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", `${tmp}/out.mp4`]).toString();
  assert.match(streams, /audio/, "the exported MP4 has sound");
}
console.log("exported", secs());
await send("POST", "/api/integrations/tiktok", { connect: true });
const pub = await send("POST", `${P}/publish`, { versionId: id, via: "tiktok-business" });
assert.equal(pub.publication.platform, "TikTok"); assert.equal(pub.metrics.demo, true);
const row = (await get("/api/home")).projects.find((x: any) => x.id === pid);
assert.equal(row.status, "published"); assert.ok(row.videoSeconds >= 15 && row.renders === 1 && row.iterations >= 1);
console.log("published and listed", secs());

if (process.env.EXPECT_PHOTOS !== "0") {
  // Creator review: takes of the creator saying every line, played whole as her voice; the steps keep the real screens.
  calls = 0;
  const { id: rid } = await send("POST", "/api/projects", { template: "in-use", sample: true });
  const R = `/api/projects/${rid}`;
  await send("PATCH", R, { effect: "millennial-pause" });
  await send("POST", `${R}/generate`, {});
  const g = await wait("the creator review", 300, async () => { const x = await get(R); return x.job?.finishedAt && x; });
  assert.equal(g.job.error, undefined, g.job.error);
  const c = g.plan.creator;
  assert.ok(c.hook && c.verdict && c.broll && c.face, JSON.stringify(g.job.log));
  assert.equal(g.plan.effect, "millennial-pause"); assert.ok(paused, "the hook was filmed with the silent beat");
  const heard = c.voice.flatMap((v: any) => v.lines);
  assert.equal(c.lines.length, 0, "her voice is never cut into lines");
  assert.deepEqual(heard.map((l: any) => l.scene), [...Array(g.plan.steps.length + 3).keys()], `every line is in her own voice: ${JSON.stringify(g.job.log)}`);
  assert.ok(c.voice.every((v: any) => /^audio\/voice-creator-/.test(v.file) && /^photos\/creator-take/.test(v.take)));
  assert.equal(c.voice[0].at, 0); assert.equal(c.voice[0].from, 0, "take 1 plays from its start, in step with the hook shot");
  assert.equal(g.plan.audio.lines.length, 0, "no stock voice is needed");
  assert.ok(heard[0].start > 1, `her hook starts after the pause (${heard[0].start})`);
  assert.ok(g.plan.hook.duration >= heard[0].start + 0.5, `the hook holds the pause and her line (${g.plan.hook.duration})`);
  const second = heard[1].start - c.voice[0].from + c.voice[0].at;
  assert.ok(Math.abs(g.plan.hook.duration - (second - 0.12)) < 0.1, `the first step comes in as she starts its line (${g.plan.hook.duration} vs ${second})`);
  // The finished plan starts rendering ahead on its own; the audit picks that render up instead of starting another.
  const pre = await wait("a render ahead", 30, async () => (await get(R)).versions.find((x: any) => x.ahead));
  const { id: rv, reused } = await send("POST", `${R}/render`, { purpose: "audit" });
  assert.ok(reused && rv === pre.id, "the audit uses the render made ahead");
  const done = await wait("the creator review audit", 420, async () => { const x = (await get(R)).versions.find((y: any) => y.id === rv); return (x.stage === "done" || x.stage === "error") && x; });
  assert.equal(done.stage, "done", done.error); assert.equal(done.report.status, "pass", JSON.stringify(done.report.findings));
  assert.ok(!done.report.checkpoints.some((k: any) => k.label === "Hook"), "the creator hook shows no screen to check");
  // Every AI call the creator review made is on its bill: the agent, her filmed take and the b-roll at least.
  const bill = (await get(R)).costs ?? [];
  assert.ok(bill.some((x: any) => x.part === "agent") && bill.filter((x: any) => x.part === "video").length >= 2 && bill.every((x: any) => x.usd >= 0), "the costs record the agent and the filmed clips");
  const home = await get("/api/home");
  assert.ok(home.projects.find((x: any) => x.cost > 0), "History shows what the video cost");
  console.log("creator review filmed", filmed, "clips, audited", secs());
  // Gen Z shake is filmed: she props the phone up before she talks. The screens still pass the audit untouched.
  await send("PATCH", R, { effect: "genz-shake" });
  calls = 0;
  await send("POST", `${R}/generate`, {});
  const g2 = await wait("the propped-up creator review", 300, async () => { const x = await get(R); return x.job?.finishedAt && x.job.startedAt !== g.job.startedAt && x; });
  assert.equal(g2.job.error, undefined, g2.job.error); assert.ok(propped, "the take opens with the phone being propped up");
  const own2 = g2.plan.creator.voice.flatMap((v: any) => v.lines).length, said2 = g2.plan.steps.length + 3;
  assert.equal(own2, said2, `with the Gen Z shake too, every line is in her own voice (${own2} of ${said2})`);
  const { id: rs } = await send("POST", `${R}/render`, { purpose: "audit" });
  const { id: re, reused: again } = await send("POST", `${R}/render`, { purpose: "export" });
  assert.ok(again && re === rs, "export of the same plan uses the same render, even while it runs");
  const shook = await wait("the shaken creator review", 420, async () => { const x = (await get(R)).versions.find((y: any) => y.id === rs); return (x.stage === "done" || x.stage === "error") && x; });
  assert.equal(shook.stage, "done", shook.error); assert.equal(shook.report.status, "pass", JSON.stringify(shook.report.findings));
  console.log("Gen Z shake audited", secs());
}
api.close(); gemini.close(); process.exit(0);
