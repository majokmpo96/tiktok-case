import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import sharp from "sharp";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { planSchema, type Asset, type Plan } from "../src/plan";
import type { State, Version } from "../src/state";
import { AgentFailed, liveClient, runAgent, type LogEntry } from "./agent";
import { catalogOf, compile } from "./lock";
import { BadInput, DATA, Tampered, abs, frameAt, hashFile, ingest, verifyAssets } from "./media";
import { runQa } from "./qa";
import { prepare, render, storyboard } from "./render";
import { SAMPLE_FILES, samplePlan } from "./sample";
import { DAMAGES, damage, type Damage } from "./simulate";

// Hosted copies set REQUIRE_PASSWORD, so one can never go online open to anyone.
if (process.env.REQUIRE_PASSWORD && !process.env.APP_PASSWORD) { console.error("Set APP_PASSWORD before putting this app online."); process.exit(1); }
const PORT = Number(process.env.PORT ?? 4300);
await mkdir(DATA, { recursive: true });
let state: State = { assets: {}, plan: null, versions: [] };
try { state = JSON.parse(await readFile(abs("state.json"), "utf8")); } catch { /* first run */ }
for (const v of state.versions) if (v.stage !== "done" && v.stage !== "error") { v.stage = "error"; v.error = "The server restarted during this render. Run it again."; }

let writing: Promise<unknown> = Promise.resolve();
const save = () => (writing = writing.catch(() => {}).then(async () => {
  await writeFile(abs("state.tmp"), JSON.stringify(state));
  await rename(abs("state.tmp"), abs("state.json"));
}));

// The renderer reads screens from a loopback-only address, separate from the public app.
const loopback = express().use("/files", express.static(DATA)).listen(0, "127.0.0.1");
await once(loopback, "listening");
const internal = `http://127.0.0.1:${(loopback.address() as { port: number }).port}`;

const app = express();
app.use(express.json({ limit: "1mb" }));
// For the host's health check. It says nothing about the project.
app.get("/healthz", (_q, r) => { r.send("ok"); });
// Browsers resend a saved password with requests that other sites trigger, so those are refused.
app.use((q, r, next) => (q.method !== "GET" && q.headers["sec-fetch-site"] === "cross-site" ? void r.sendStatus(403) : next()));
// Set APP_PASSWORD when the app is reachable from the internet: every agent run spends the owner's API credit.
if (process.env.APP_PASSWORD) {
  const want = Buffer.from("Basic " + Buffer.from(`demo:${process.env.APP_PASSWORD}`).toString("base64"));
  app.use((q, r, next) => {
    const got = Buffer.from(q.headers.authorization ?? "");
    if (got.length === want.length && timingSafeEqual(got, want)) return next();
    r.set("WWW-Authenticate", 'Basic realm="Locked UI"').status(401).send("Sign in with the user name demo.");
  });
}
// Only screens and QA evidence are public. Finished videos leave through the gated download route alone.
app.use("/files", (q, r, next) => (/^\/assets\/[\w.-]+$|^\/versions\/[\w-]+\/\d+-\d+-(expected|actual)\.png$/.test(q.path) ? next() : void r.sendStatus(404)));
app.use("/files", express.static(DATA, { index: false, dotfiles: "deny", maxAge: "1h" }));
const upload = multer({ dest: path.join(tmpdir(), "ui-uploads"), limits: { fileSize: 200e6, files: 10 } });

const checkPlan = (body: unknown): Plan => {
  const plan = planSchema.parse(body);
  for (const id of [...plan.steps.map((s) => s.assetId), plan.reward.assetId]) if (id && !state.assets[id]) throw new BadInput("A step uses a screen that no longer exists.");
  for (const [i, s] of plan.steps.entries()) {
    const d = state.assets[s.assetId].duration;
    if (d !== null && s.trimStart + s.duration > d + 0.05) throw new BadInput(`Step ${i + 1} runs past the end of its ${d.toFixed(1)}s recording. Shorten it or start earlier.`);
  }
  return plan;
};
const blank = (accent = "#E8472B"): Plan => ({
  brand: { name: "Your app", primary: accent, ink: "#161616", stage: "#EDEDED" },
  hook: { text: "Your hook goes here", duration: 3 },
  steps: [], reward: { text: "Done!", subtext: "", effect: "confetti", assetId: null, duration: 3 },
  cta: { text: "Try it today", button: "Download", color: accent, duration: 3 }, brief: "",
});
const newStep = (a: Asset, n: number) => ({ id: `s${Date.now()}${n}`, assetId: a.id, caption: "Describe this step", duration: Math.max(2.4, Math.min(3.2, a.duration ?? 3.2)), tap: a.suggestedTap, motion: "zoom" as const, trimStart: 0 });

const view = () => ({ ...state, agent, agentReady: !!process.env.ANTHROPIC_API_KEY });
app.get("/api/state", (_q, r) => { r.json(view()); });

app.post("/api/assets", upload.array("files", 10), async (q, r) => {
  const errors: string[] = [], added: Asset[] = [];
  for (const f of (q.files as Express.Multer.File[]) ?? []) {
    try {
      const name = Buffer.from(f.originalname, "latin1").toString("utf8");
      // Some systems send recordings without a media type.
      const mime = /^(image|video)\//.test(f.mimetype) ? f.mimetype : /\.(mp4|mov|m4v|webm)$/i.test(name) ? "video/mp4" : /\.(png|jpe?g|webp)$/i.test(name) ? "image/png" : null;
      if (!mime) throw new BadInput(`${name}: upload an image or a screen recording.`);
      const a = await ingest(f.path, name, mime);
      if (a.duration !== null && a.duration < 2.4) throw new BadInput(`${name}: the recording is ${a.duration.toFixed(1)}s. A step needs at least 2.4s.`);
      state.assets[a.id] = a; added.push(a);
    } catch (e) {
      if (!(e instanceof BadInput)) console.error(e);
      errors.push(e instanceof BadInput ? e.message : `${f.originalname}: this file couldn't be processed.`);
    } finally { await unlink(f.path).catch(() => {}); }
  }
  if (added.length) {
    state.plan ??= blank(added.find((a) => a.accent)?.accent ?? undefined);
    for (const a of added) if (state.plan.steps.length < 4 && !state.plan.steps.some((s) => s.assetId === a.id)) state.plan.steps.push(newStep(a, state.plan.steps.length + 1));
  }
  await save();
  r.json({ state: view(), errors });
});

app.put("/api/plan", async (q, r) => { state.plan = checkPlan(q.body); await save(); r.json({ ok: true }); });

app.post("/api/sample", async (_q, r) => {
  const list = await Promise.all(SAMPLE_FILES.map(([f, m]) => ingest(path.resolve("demo/screens", f), f, m)));
  for (const a of list) state.assets[a.id] = a;
  state.plan = samplePlan(list);
  await save();
  r.json({ state: view(), errors: [] });
});

const urlsFor = (assets: Record<string, Asset>, swap?: { assetId: string; master: string } | null) =>
  Object.fromEntries(Object.values(assets).map((a) => [a.id, { ...a, url: `${internal}/files/${swap?.assetId === a.id ? swap.master : a.master}` }]));

const agent: { running: boolean; log: LogEntry[] } = { running: false, log: [] };
app.post("/api/agent", async (q, r) => {
  const { request } = z.strictObject({ request: z.string().max(500).default("") }).parse(q.body ?? {});
  if (!process.env.ANTHROPIC_API_KEY) throw new BadInput("The agent needs an API key. Set ANTHROPIC_API_KEY and restart the server.");
  if (!state.plan || !Object.keys(state.assets).length) throw new BadInput("Upload a screen first.");
  if (agent.running) throw new BadInput("The agent is already working.");
  agent.running = true; agent.log = [];
  r.json({ ok: true });
  try {
    const assets = structuredClone(state.assets), base = structuredClone(state.plan);
    await verifyAssets(Object.values(assets));
    const catalog = catalogOf(assets, base.brief);
    const images = Object.fromEntries(await Promise.all(catalog.screens.map(async (s) => [s.id, (await sharp(s.asset.kind === "image" ? abs(s.asset.master) : await frameAt(abs(s.asset.master), 0)).resize({ width: 900, height: 1100, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()).toString("base64")])));
    const { draft } = await runAgent({ client: liveClient(), catalog, base, images, request, log: (e) => agent.log.push(e), preview: (plan) => storyboard({ plan, assets: urlsFor(assets) }) });
    // Compiled again from the project as it is now, so protected values are the person's latest ones.
    state.plan = compile(draft, state.plan!, catalog);
    await save();
  } catch (e) {
    if (!(e instanceof AgentFailed || e instanceof Tampered)) console.error(e);
    agent.log.push({ kind: "error", text: e instanceof AgentFailed || e instanceof Tampered ? e.message
      : e instanceof Anthropic.AuthenticationError ? "The API key was rejected. Check ANTHROPIC_API_KEY."
      : e instanceof Anthropic.RateLimitError ? "The API rate limit was reached. Wait a minute and try again."
      : e instanceof Anthropic.APIConnectionError ? "The Claude API couldn't be reached. Check the server's network access."
      : "The agent stopped unexpectedly. Your ad wasn't changed." });
  } finally { agent.running = false; }
});

let queue: Promise<unknown> = Promise.resolve();
async function produce(v: Version, assets: Record<string, Asset>) {
  try {
    const dir = `versions/${v.id}`;
    await mkdir(abs(dir), { recursive: true });
    v.stage = "rendering";
    await verifyAssets(Object.values(assets));
    const swap = v.simulate ? await damage(v.simulate as Damage, v.plan, assets, `${dir}/ui`) : null;
    if (swap) v.damaged = swap.what;
    // The QA is never told about the damage: it only gets the MP4 and the original uploads.
    await render({ plan: v.plan, assets: urlsFor(assets, swap) }, `${dir}/ad.mp4`, (p) => { v.progress = p; });
    v.stage = "checking";
    v.report = await runQa(abs(`${dir}/ad.mp4`), v.plan, assets, dir);
    v.file = `${dir}/ad.mp4`;
    v.stage = "done";
  } catch (e) {
    console.error(e);
    v.stage = "error";
    v.error = e instanceof Tampered || (e instanceof Error && /No (price|text)/.test(e.message)) ? e.message : "The render failed. Try again; if it repeats, check the screens in this version.";
  }
  await save();
}
app.post("/api/render", async (q, r) => {
  if (!state.plan) throw new BadInput("Upload a screen first.");
  const { simulate } = z.object({ simulate: z.enum(DAMAGES).nullable().default(null) }).parse(q.body ?? {});
  if (state.versions.some((v) => v.stage !== "done" && v.stage !== "error")) throw new BadInput("A render is already running.");
  const n = (state.versions[0]?.n ?? 0) + 1;
  const v: Version = { id: `v${n}-${Date.now().toString(36)}`, n, createdAt: new Date().toISOString(), plan: checkPlan(state.plan), simulate, stage: "queued", progress: 0, approved: false };
  state.versions.unshift(v);
  queue = queue.then(() => produce(v, structuredClone(state.assets)));
  await save();
  r.json({ id: v.id });
});

const find = (q: Request) => { const v = state.versions.find((x) => x.id === q.params.id); if (!v) throw new BadInput("That version doesn't exist."); return v; };
app.post("/api/versions/:id/approve", async (q, r) => {
  const v = find(q);
  if (v.simulate) throw new BadInput("A version with simulated damage can't be approved.");
  if (v.report?.status !== "review") throw new BadInput("Only versions marked for review can be approved.");
  v.approved = true; await save(); r.json({ ok: true });
});
app.get("/api/versions/:id/download", async (q, r) => {
  const v = find(q);
  if (v.simulate) throw new BadInput("A version with simulated damage can't be downloaded.");
  if (!v.file || !(v.report?.status === "pass" || (v.report?.status === "review" && v.approved))) throw new BadInput("This version hasn't passed QA, so it can't be downloaded.");
  if ((await hashFile(abs(v.file))) !== v.report!.sha256) throw new BadInput("This file changed after it was checked. Render it again.");
  r.download(abs(v.file), `${v.plan.brand.name.replace(/[^\w-]+/g, "-")}-v${v.n}.mp4`);
});

app.use(express.static("dist"));
app.use((e: any, _q: Request, r: Response, _n: NextFunction) => {
  if (e instanceof z.ZodError) { const i = e.issues[0]; r.status(400).json({ error: `${i.path.join(" › ")}: ${i.message}` }); return; }
  if (e instanceof BadInput || e instanceof multer.MulterError) { r.status(400).json({ error: e.message }); return; }
  console.error(e);
  r.status(500).json({ error: "Something went wrong on the server." });
});
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
prepare().catch(console.error);
