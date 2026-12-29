import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import sharp from "sharp";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { EFFECTS, MUSIC_MOODS, NO_AUDIO, NO_CREATOR, TEMPLATE_IDS, VOICES, planSchema, totalSeconds, type Asset, type Plan, type TemplateId } from "../src/plan";
import { audioReady } from "../src/sound";
import { AudioFailed, audioFor } from "./audio";
import { CreatorFailed, creatorFor } from "./creator";
import { spendClaude, tally } from "./costs";
import type { Home, Integration, Iteration, Job, Project, ProjectView, Status, Summary, Version, Shared } from "../src/state";
import { template as templateInfo } from "../src/templates";
import { AgentFailed, liveClient, runAgent } from "./agent";
import { GUIDE_LIMIT_MB, fromFile, fromLink } from "./guidelines";
import { logoFromFile, logoFromScreens } from "./logo";
import { catalogOf, compile } from "./lock";
import { BadInput, DATA, Gone, Tampered, abs, frameAt, hashFile, ingest, verifyAssets } from "./media";
import { demoMetrics } from "./metrics";
import { PhotoFailed, geminiKey, photosFor } from "./photos";
import { paletteOf } from "./palette";
import { runQa } from "./qa";
import { prepare, render, storyboard } from "./render";
import { makeCancelSignal } from "@remotion/renderer";
import { SAMPLE_FILES, samplePlan } from "./sample";
import { DAMAGES, damage, type Damage } from "./simulate";

// Hosted copies set REQUIRE_PASSWORD, so one can never go online open to anyone.
if (process.env.REQUIRE_PASSWORD && !process.env.APP_PASSWORD) { console.error("Set APP_PASSWORD before putting this app online."); process.exit(1); }
const PORT = Number(process.env.PORT ?? 3000);
await mkdir(DATA, { recursive: true });

type Saved = { projects: Project[]; integration: Integration };
let db: Saved = { projects: [], integration: { connected: false, account: null, connectedAt: null, lastImport: null } };
try {
  const raw = JSON.parse(await readFile(abs("state.json"), "utf8"));
  if (raw.projects) db = { ...db, ...raw };
  else if (raw.assets) {
    // A project from before history existed becomes the first entry.
    const now = new Date().toISOString();
    db.projects.push({ id: "p-first", name: raw.plan?.brand?.name ?? "First video", template: "steps", createdAt: now, updatedAt: now, assets: raw.assets, guidelines: null,
      plan: raw.plan && planSchema.parse(raw.plan), iterations: [], versions: [], job: null, publication: null });
  }
} catch { /* first run */ }
for (const p of db.projects) {
  for (const v of p.versions) if (v.stage !== "done" && v.stage !== "error") { v.stage = "error"; v.error = "The server restarted during this render. Run it again."; }
  if (p.job && !p.job.finishedAt) { p.job.finishedAt = new Date().toISOString(); p.job.error = "The server restarted while the agent was writing. Generate again."; }
}

let writing: Promise<unknown> = Promise.resolve();
const save = () => (writing = writing.catch(() => {}).then(async () => {
  await writeFile(abs("state.tmp"), JSON.stringify(db));
  await rename(abs("state.tmp"), abs("state.json"));
}));

// The renderer reads screens from a loopback-only address, separate from the public app.
/** Media made once with Gemini and Veo by the "Make preview media" workflow and committed: stock backdrops and the sample's photos. */
const STOCK_DIR = path.resolve("demo/media");
const STOCK = existsSync(STOCK_DIR) ? readdirSync(STOCK_DIR).filter((f) => /^bg-[\w-]+\.jpg$/.test(f)) : [];
const loopback = express().use("/files/stock", express.static(STOCK_DIR)).use("/files", express.static(DATA)).listen(0, "127.0.0.1");
await once(loopback, "listening");
const internal = `http://127.0.0.1:${(loopback.address() as { port: number }).port}`;

const app = express();
app.use(express.json({ limit: "1mb" }));
// For a host's health check. It says nothing about the projects.
/** The editor build this server serves (its script's hashed name), so a tab left open across a deploy knows to reload. */
const BUILD = (() => { try { return /src="(\/assets\/[^"]+\.js)"/.exec(readFileSync("dist/index.html", "utf8"))?.[1] ?? ""; } catch { return ""; } })();
app.use("/api", (_q, r, n) => { if (BUILD) r.setHeader("x-editor-build", BUILD); n(); });
app.get("/healthz", (_q, r) => { r.send("ok"); });
/* ---------- Preview links: open without the password, each to one copy of one video and its own files. ---------- */
const sharedBy = (token: string) => (/^[\w-]{24}$/.test(token) ? db.projects.find((p) => p.share?.token === token) ?? null : null);
/** The files a shared video plays: its screens, photos and clips, voice and music, and the template's backdrop. Nothing else. */
function sharedFiles(p: Project, plan: Plan) {
  const said = new Set<string>(), files = new Set<string>();
  const walk = (x: unknown) => { if (typeof x === "string") said.add(x); else if (x && typeof x === "object") Object.values(x).forEach(walk); };
  walk(plan);
  for (const x of said) if (/^(photos|audio)\/[\w.-]+$/.test(x)) files.add(x);
  const assets = Object.values(p.assets).filter((a) => said.has(a.id));
  for (const a of assets) files.add(a.master);
  for (const f of STOCK) files.add(`stock/${f}`);
  if (plan.brand.logo) files.add(plan.brand.logo.file);
  return { files, assets };
}
const noIndex = (r: Response) => r.set("X-Robots-Tag", "noindex, nofollow").set("Referrer-Policy", "no-referrer");
app.get("/api/share/:token", (q, r) => {
  const p = sharedBy(q.params.token);
  if (!p?.share) return void noIndex(r).status(404).json({ error: "This preview link isn't active." });
  const { assets } = sharedFiles(p, p.share.plan), base = `/s/${p.share.token}/files/`;
  const out: Shared = { name: p.name, at: p.share.at, plan: p.share.plan, stock: STOCK, assets: Object.fromEntries(assets.map((a) => [a.id, { ...a, url: base + a.master }])) };
  noIndex(r).json(out);
});
app.get("/s/:token/files/*rest", (q, r) => {
  const p = sharedBy(q.params.token), rel = ([] as string[]).concat((q.params as { rest?: string | string[] }).rest ?? []).join("/");
  if (!p?.share || !sharedFiles(p, p.share.plan).files.has(rel)) return void r.sendStatus(404);
  noIndex(r).sendFile(rel.startsWith("stock/") ? path.join(STOCK_DIR, rel.slice(6)) : path.join(DATA, rel), { maxAge: "1h", dotfiles: "deny" });
});
app.get("/s/:token", (q, r) => {
  if (!sharedBy(q.params.token)?.share) return void noIndex(r).status(404).send("This preview link isn't active.");
  noIndex(r).sendFile(path.resolve("dist/index.html"));
});
// The editor's code and fonts, which the preview page needs too. Projects and the API stay behind the password.
app.use("/assets", express.static("dist/assets", { index: false, maxAge: "1y", immutable: true }));

// Browsers resend a saved password with requests that other sites trigger, so those are refused.
app.use((q, r, next) => (q.method !== "GET" && q.headers["sec-fetch-site"] === "cross-site" ? void r.sendStatus(403) : next()));
// Set APP_PASSWORD when the app is reachable from the internet: every agent run spends the owner's API credit.
if (process.env.APP_PASSWORD) {
  const want = Buffer.from("Basic " + Buffer.from(`demo:${process.env.APP_PASSWORD}`).toString("base64"));
  app.use((q, r, next) => {
    const got = Buffer.from(q.headers.authorization ?? "");
    if (got.length === want.length && timingSafeEqual(got, want)) return next();
    r.set("WWW-Authenticate", 'Basic realm="Creative Studio"').status(401).send("Sign in with the user name demo.");
  });
}
// Only screens and audit evidence are public. Finished videos leave through the gated download route alone.
app.use("/files", (q, r, next) => (/^\/assets\/[\w.-]+$|^\/photos\/[\w-]+\.(jpg|mp4)$|^\/stock\/[\w-]+\.(jpg|mp4)$|^\/audio\/(music|voice)-[\w-]+\.(mp3|wav)$|^\/versions\/[\w-]+\/\d+-\d+-(expected|actual)\.png$/.test(q.path) ? next() : void r.sendStatus(404)));
app.use("/files/stock", express.static(STOCK_DIR, { index: false, dotfiles: "deny", maxAge: "1h" }));
app.use("/files", express.static(DATA, { index: false, dotfiles: "deny", maxAge: "1h" }));

export const LIMITS = { fileMB: 200, files: 10, minRecording: 2.4, maxRecording: 60 };
const upload = multer({ dest: path.join(tmpdir(), "ui-uploads"), limits: { fileSize: LIMITS.fileMB * 1e6, files: LIMITS.files } });
const guideUpload = multer({ dest: path.join(tmpdir(), "ui-uploads"), limits: { fileSize: GUIDE_LIMIT_MB * 1e6, files: 1 } });

/* ---------- Sample app, used for template previews and the "try with the sample app" start. ---------- */
let sample: Asset[] | null = null;
const loadSample = async () => (sample ??= await Promise.all(SAMPLE_FILES.map(([f, m]) => ingest(path.resolve("demo/screens", f), f, m))));
// With a Gemini key, the story template's preview uses real-looking photos. Made once; kept on disk.
/** The story sample's clips and photos, made once by the workflow and committed (demo/media/sample.json). */
const samplePhotos = ((): Pick<Plan, "photos" | "story"> | null => {
  try {
    const m = planSchema.pick({ photos: true, story: true }).parse(JSON.parse(readFileSync(path.join(STOCK_DIR, "sample.json"), "utf8")));
    mkdirSync(abs("photos"), { recursive: true });
    for (const { file } of [...m.photos, ...m.story]) if (!existsSync(abs(file))) copyFileSync(path.join(STOCK_DIR, path.basename(file)), abs(file));
    return m;
  } catch { return null; }
})();
/** Templates with a pre-rendered preview video, so the pages show it at once. */
const PREVIEWS = TEMPLATE_IDS.filter((t) => ["dist", "public"].some((d) => existsSync(path.resolve(d, "previews", `${t}.mp4`))));
const samplePlans = (list: Asset[]) => Object.fromEntries(TEMPLATE_IDS.map((t) => {
  const plan = samplePlan(list, t);
  return [t, t === "everyday" && samplePhotos ? { ...plan, hands: "photo", ...samplePhotos } : plan];
})) as Record<TemplateId, Plan>;
const withUrl = (a: Asset) => ({ ...a, url: `/files/${a.master}` });

/* ---------- Helpers ---------- */
const now = () => new Date().toISOString();
const find = (raw: unknown) => { const id = String(raw); const p = db.projects.find((x) => x.id === id); if (!p) throw new Gone("This video is no longer on the server."); return p; };
const inFlight = (v: Version) => v.stage !== "done" && v.stage !== "error";
// A render made ahead in the background never blocks the person: it is dropped when they change anything.
const busy = (p: Project) => (p.job && !p.job.finishedAt) || p.versions.some((v) => inFlight(v) && !v.ahead);
const same = (a: Plan | null, b: Plan | null) => JSON.stringify(a) === JSON.stringify(b);
const screens = (p: Project) => Object.values(p.assets);
const blank = (name: string, template: TemplateId, accent?: string | null): Plan => ({
  template, skin: "medium", hands: "photo", photos: [], story: [],
  brand: { name: name.slice(0, 30), primary: accent ?? "#E8472B", ink: "#161616", stage: "#EDEDED", logo: null },
  hook: { text: "Your hook goes here", duration: 3 },
  steps: [], reward: { text: "Done!", subtext: "", effect: "confetti", assetId: null, duration: 3 },
  cta: { text: "Try it today", button: "Download", color: accent ?? "#E8472B", duration: 3 }, brief: "", seconds: 18, audio: { ...NO_AUDIO }, creator: { ...NO_CREATOR }, cast: null, effect: "none",
});
/** Brand colours come only from the person's files: the palette read from screens and guidelines. */
async function applyPalette(p: Project) {
  const pal = await paletteOf(Object.values(p.assets), p.guidelines).catch(() => null);
  p.palette = pal?.colors ?? [];
  if (pal && p.plan) p.plan = { ...p.plan, brand: { ...p.plan.brand, primary: pal.primary, ink: pal.ink, stage: pal.stage }, cta: { ...p.plan.cta, color: pal.primary } };
}
const newStep = (a: Asset, n: number) => ({ id: `s${Date.now()}${n}`, assetId: a.id, caption: "Describe this step", duration: Math.max(2.4, Math.min(3.2, a.duration ?? 3.2)), tap: a.suggestedTap, motion: "zoom" as const, trimStart: 0 });

const checkPlan = (p: Project, body: unknown): Plan => {
  const parsed = planSchema.parse(body);
  // The person picks the music and voice; the files are only ever the ones the server made.
  const audio = { ...parsed.audio, bed: p.plan?.audio.bed ?? null, lines: p.plan?.audio.lines ?? [] };
  const creator = p.plan?.creator ?? { ...NO_CREATOR }, cast = p.plan?.cast ?? null;
  const plan = { ...parsed, audio, creator, cast, brief: p.brief ?? p.plan?.brief ?? "", seconds: p.seconds ?? p.plan?.seconds ?? 18, effect: p.effect ?? p.plan?.effect ?? "none" };
  if (plan.template !== p.template) throw new BadInput("Change the template from the template picker.");
  if (p.palette?.length) for (const c of [plan.brand.primary, plan.brand.ink, plan.brand.stage, plan.cta.color]) if (!p.palette.includes(c.toUpperCase())) throw new BadInput("Pick colours from your screens and brand guidelines.");
  for (const id of [...plan.steps.map((s) => s.assetId), plan.reward.assetId]) if (id && !p.assets[id]) throw new BadInput("A step uses a screen that no longer exists.");
  for (const [i, s] of plan.steps.entries()) {
    const d = p.assets[s.assetId].duration;
    if (d !== null && s.trimStart + s.duration > d + 0.05) throw new BadInput(`Step ${i + 1} runs past the end of its ${d.toFixed(1)}s recording. Shorten it or start earlier.`);
  }
  return plan;
};

const status = (p: Project): Status => {
  const ok = (v: Version) => v.stage === "done" && !v.simulate && (v.report?.status === "pass" || (v.report?.status === "review" && v.approved));
  if (p.publication) return "published";
  if (p.versions.some((v) => v.exportedAt)) return "exported";
  if (p.versions.some(ok)) return "audited";
  return p.iterations.length ? "generated" : "draft";
};
const metricsOf = (p: Project) => (p.publication ? demoMetrics(p.id, p.publication.publishedAt) : null);
const summary = (p: Project): Summary => {
  const finalV = p.publication && p.versions.find((v) => v.id === p.publication!.versionId);
  const plan = finalV?.plan ?? p.plan;
  const first = plan?.steps[0] && p.assets[plan.steps[0].assetId];
  return {
    id: p.id, name: p.name, template: p.template, createdAt: p.createdAt, updatedAt: p.updatedAt, thumb: first ? `/files/${first.thumb}` : null, status: status(p),
    videoSeconds: plan && plan.steps.length ? totalSeconds(plan) : null,
    generateSeconds: p.iterations.reduce((n, i) => n + i.seconds, 0), renderSeconds: p.versions.reduce((n, v) => n + (v.seconds ?? 0), 0),
    iterations: p.iterations.length, renders: p.versions.filter((v) => !v.simulate).length, publication: p.publication, metrics: metricsOf(p),
    cost: p.costs?.length ? p.costs.reduce((n, s) => n + s.usd, 0) : null,
  };
};
const view = (p: Project): ProjectView => ({ ...p, metrics: metricsOf(p), agentReady: !!process.env.ANTHROPIC_API_KEY, photosReady: !!geminiKey(), integration: db.integration, stock: STOCK });
const touch = async (p: Project) => { p.updatedAt = now(); await save(); };

/* ---------- Home and projects ---------- */
app.get("/api/home", async (_q, r) => {
  const list = await loadSample().catch(() => null);
  const home: Home = {
    projects: [...db.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summary), integration: db.integration, agentReady: !!process.env.ANTHROPIC_API_KEY, photosReady: !!geminiKey(), previews: PREVIEWS, stock: STOCK,
    sample: list && { assets: Object.fromEntries(list.map((a) => [a.id, withUrl(a)])), plans: samplePlans(list) },
  };
  r.json(home);
});

app.post("/api/projects", async (q, r) => {
  const { template, sample: useSample } = z.strictObject({ template: z.enum(TEMPLATE_IDS), sample: z.boolean().default(false) }).parse(q.body);
  const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at = now();
  const p: Project = { id, name: "Untitled video", template, createdAt: at, updatedAt: at, assets: {}, guidelines: null, plan: null, iterations: [], versions: [], job: null, publication: null };
  if (useSample) {
    const list = await loadSample();
    for (const a of list) p.assets[a.id] = a;
    const plan = samplePlan(list, template);
    p.name = "Reloop sample";
    // The sample starts from the brand and brief only: Generate writes the copy.
    p.brief = plan.brief; p.seconds = 18;
    p.plan = { ...blank(plan.brand.name, template), brand: plan.brand, brief: plan.brief, cta: { ...plan.cta, text: "Try it today", button: "Download" }, steps: list.slice(0, 3).map((a, i) => newStep(a, i)) };
    await applyPalette(p);
  }
  db.projects.push(p);
  await save();
  r.json({ id });
});

app.get("/api/projects/:id", (q, r) => { r.json(view(find(q.params.id))); });
/** Deletes a video from History with its renders. Not while the agent or a render is working on it. */
app.delete("/api/projects/:id", async (q, r) => {
  const p = find(q.params.id);
  if (busy(p)) throw new BadInput("Wait for the current job to finish, then delete it.");
  dropAhead(p);
  clearTimeout(later.get(p.id)); later.delete(p.id);
  db.projects = db.projects.filter((x) => x !== p);
  await save();
  await Promise.all(p.versions.map((v) => rm(abs(`versions/${v.id}`), { recursive: true, force: true })));
  r.json({ ok: true });
});

/** A preview link for the video as it is now. The same link shows the newer copy when it is made again. */
app.post("/api/projects/:id/share", async (q, r) => {
  const p = find(q.params.id), plan = p.plan && planSchema.safeParse(p.plan);
  if (!plan?.success) throw new BadInput("There is no video to share yet.");
  p.share = { token: p.share?.token ?? randomBytes(18).toString("base64url"), plan: plan.data, at: now() };
  await touch(p);
  r.json(view(p));
});
app.delete("/api/projects/:id/share", async (q, r) => {
  const p = find(q.params.id);
  p.share = null;
  await touch(p);
  r.json(view(p));
});

app.patch("/api/projects/:id", async (q, r) => {
  const p = find(q.params.id);
  const body = z.strictObject({ name: z.string().trim().min(1).max(60).optional(), template: z.enum(TEMPLATE_IDS).optional(), brief: z.string().max(2000).optional(), seconds: z.number().int().min(15).max(20).optional(), effect: z.enum(EFFECTS).optional() }).parse(q.body);
  if (busy(p)) throw new BadInput("Wait for the current job to finish.");
  dropAhead(p);
  if (body.name) p.name = body.name;
  if (body.brief !== undefined) { p.brief = body.brief.trim(); if (p.plan) p.plan = { ...p.plan, brief: p.brief }; }
  if (body.seconds !== undefined) { p.seconds = body.seconds; if (p.plan) p.plan = { ...p.plan, seconds: body.seconds }; }
  if (body.effect !== undefined) { p.effect = body.effect; if (p.plan) p.plan = { ...p.plan, effect: body.effect }; }
  if (body.template) { p.template = body.template; if (p.plan) p.plan = { ...p.plan, template: body.template }; }
  await touch(p); r.json(view(p));
});

/* ---------- References: screens, recordings and brand guidelines ---------- */
app.post("/api/projects/:id/assets", upload.array("files", LIMITS.files), async (q, r) => {
  const p = find(q.params.id);
  const errors: string[] = [], added: Asset[] = [];
  for (const f of (q.files as Express.Multer.File[]) ?? []) {
    try {
      const name = Buffer.from(f.originalname, "latin1").toString("utf8");
      // Some systems send recordings without a media type.
      const mime = /^(image|video)\//.test(f.mimetype) ? f.mimetype : /\.(mp4|mov|m4v|webm)$/i.test(name) ? "video/mp4" : /\.(png|jpe?g|webp)$/i.test(name) ? "image/png" : null;
      if (!mime) throw new BadInput(`${name}: upload PNG, JPG or WebP screenshots, or MP4, MOV or WebM recordings.`);
      const a = await ingest(f.path, name, mime);
      if (a.duration !== null && a.duration < LIMITS.minRecording) throw new BadInput(`${name}: the recording is ${a.duration.toFixed(1)}s. It needs at least ${LIMITS.minRecording}s.`);
      p.assets[a.id] = a; added.push(a);
    } catch (e) {
      if (!(e instanceof BadInput)) console.error(e);
      errors.push(e instanceof BadInput ? e.message : `${f.originalname}: this file couldn't be processed.`);
    } finally { await unlink(f.path).catch(() => {}); }
  }
  if (added.length) {
    if (p.name === "Untitled video") p.name = added[0].name.replace(/\.[^.]+$/, "").slice(0, 60);
    p.plan ??= { ...blank("Your app", p.template, added.find((a) => a.accent)?.accent), brief: p.brief ?? "", seconds: p.seconds ?? 18, effect: p.effect ?? "none" };
    for (const a of added) if (p.plan.steps.length < 4 && !p.plan.steps.some((s) => s.assetId === a.id)) p.plan.steps.push(newStep(a, p.plan.steps.length + 1));
  }
  await applyPalette(p);
  await touch(p);
  r.json({ project: view(p), errors });
});

app.delete("/api/projects/:id/assets/:aid", async (q, r) => {
  const p = find(q.params.id);
  if (busy(p)) throw new BadInput("Wait for the current job to finish.");
  dropAhead(p);
  const aid = String(q.params.aid);
  delete p.assets[aid];
  if (p.plan) {
    p.plan.steps = p.plan.steps.filter((s) => s.assetId !== aid);
    if (p.plan.reward.assetId === aid) p.plan.reward.assetId = null;
  }
  await applyPalette(p);
  await touch(p); r.json(view(p));
});

/** The logo: an uploaded file always wins over one found on the screens. */
app.post("/api/projects/:id/logo", guideUpload.single("file"), async (q, r) => {
  const p = find(q.params.id);
  if (!q.file) throw new BadInput("Choose a file.");
  if (!p.plan) throw new BadInput("Choose a template first.");
  const name = Buffer.from(q.file.originalname, "latin1").toString("utf8");
  if (!/\.(png|jpe?g|webp|svg)$/i.test(name)) { await unlink(q.file.path).catch(() => {}); throw new BadInput("Upload the logo as PNG, SVG, JPG or WebP."); }
  try { p.plan = { ...p.plan, brand: { ...p.plan.brand, logo: await logoFromFile(q.file.path, name) } }; }
  catch { throw new BadInput("This logo file couldn't be read."); }
  finally { await unlink(q.file.path).catch(() => {}); }
  dropAhead(p);
  await touch(p); r.json(view(p));
});
app.delete("/api/projects/:id/logo", async (q, r) => {
  const p = find(q.params.id);
  if (p.plan) p.plan = { ...p.plan, brand: { ...p.plan.brand, logo: null } };
  dropAhead(p);
  await touch(p); r.json(view(p));
});

app.post("/api/projects/:id/guidelines", guideUpload.single("file"), async (q, r) => {
  const p = find(q.params.id);
  if (!q.file) throw new BadInput("Choose a file.");
  try { p.guidelines = await fromFile(q.file.path, Buffer.from(q.file.originalname, "latin1").toString("utf8")); }
  finally { await unlink(q.file.path).catch(() => {}); }
  await applyPalette(p);
  await touch(p); r.json(view(p));
});
app.post("/api/projects/:id/guidelines/link", async (q, r) => {
  const p = find(q.params.id);
  const { url } = z.strictObject({ url: z.string().max(2000) }).parse(q.body);
  p.guidelines = await fromLink(url);
  await applyPalette(p);
  await touch(p); r.json(view(p));
});
app.delete("/api/projects/:id/guidelines", async (q, r) => { const p = find(q.params.id); p.guidelines = null; await applyPalette(p); await touch(p); r.json(view(p)); });

app.put("/api/projects/:id/plan", async (q, r) => {
  const p = find(q.params.id);
  if (p.job && !p.job.finishedAt) throw new BadInput("The agent is writing. Wait for it to finish.");
  const next = checkPlan(p, q.body), changed = !same(p.plan, next);
  p.plan = next;
  if (changed) { dropAhead(p); renderAheadSoon(p); }
  await touch(p); r.json({ ok: true });
});

/** Everyday template with realistic hands: one Gemini photo per moment. On failure, illustrated hands. */
async function withPhotos(plan: Plan, job: Job): Promise<Plan> {
  if (plan.template !== "everyday" || plan.hands !== "photo") return plan;
  if (!geminiKey()) { job.log.push({ kind: "info", text: "No Gemini key on the server, so the hands are illustrated." }); return { ...plan, hands: "illustrated", photos: [], story: [] }; }
  job.log.push({ kind: "info", text: `Filming 2 scenes with Veo and making ${plan.steps.length + 1} photos with Gemini…` });
  // Realistic hands were asked for: they are never swapped for illustrated ones. Photos already made are kept on disk,
  // so the second try only makes the ones that failed.
  let why = "";
  for (const attempt of [1, 2]) {
    try {
      const { photos, story } = await photosFor(plan, (n, of) => job.log.push({ kind: "info", text: `Photo ${n} of ${of} ready` }));
      return planSchema.parse({ ...plan, photos, story });
    } catch (e) {
      if (!(e instanceof PhotoFailed)) console.error(e);
      why = e instanceof PhotoFailed ? e.message : "the photos failed.";
      // Each photo already had four tries at a clean screen: another round would only pay for the same misses.
      const again = attempt === 1 && !/upright phone screen|refused|rejected|402|spending cap|billing|quota/i.test(why);
      job.log.push({ kind: "info", text: again ? `Photos: ${why} Trying once more…` : `Photos: ${why}` });
      if (!again) break;
    }
  }
  throw new PhotoFailed(`The realistic photos couldn't be made: ${why} Try again, or turn off realistic hands in References.`);
}

/** Creator review: an AI-generated creator says the hook and the verdict. On failure, the review has no creator. */
async function withCreator(plan: Plan, log: (text: string) => void): Promise<Plan> {
  if (plan.template !== "in-use" || !geminiKey()) return plan;
  log("Filming the creator with Gemini (2 to 4 minutes)…");
  try { return await creatorFor(plan, log); }
  catch (e) {
    if (!(e instanceof CreatorFailed)) console.error(e);
    log(`No creator: ${e instanceof CreatorFailed ? e.message : "the clips failed."}`);
    return { ...plan, creator: { ...NO_CREATOR } };
  }
}

/** Music and voiceover for the plan's current copy. On failure the video stays silent and the log says why. */
async function withAudio(plan: Plan, log: (text: string) => void): Promise<Plan> {
  if (audioReady(plan)) return plan;
  log("Making music with Lyria and a voiceover with Gemini…");
  try { return await audioFor(plan, log); }
  catch (e) {
    if (!(e instanceof AudioFailed)) console.error(e);
    log(`No audio: ${e instanceof AudioFailed ? e.message : "the music and voiceover failed."}`);
    return { ...plan, audio: { ...plan.audio, bed: null, lines: [] } };
  }
}

/* ---------- Generate: the agent writes the ad, or the template's placeholders fill it without a key ---------- */
const GUIDANCE: Record<TemplateId, string> = {
  steps: "The hook promises a result in the form 'How to <result>', for example 'How to sell clothes you never wear'. Captions are short instructions, like 'Snap a photo'. Use 3 steps when the screens allow it.",
  "in-use": "A creator reviewing the app on their own screen: first person, lower case, casual, for example hook 'i tried selling my jacket on this app' and captions 'two quick pics', 'set it at $45'. Show the whole flow, using every useful screen. The reward is the verdict, for example 'ok this actually worked'. Never invent ratings, numbers or claims.",
  everyday: "A short story: the hook names an everyday problem people recognise, for example 'Closet full. Nothing to wear.' Captions then tell how the app solved it, for example 'So I sold what I never wear'.",
};
const jpegOf = async (a: Asset) => (await sharp(a.kind === "image" ? abs(a.master) : await frameAt(abs(a.master), 0)).resize({ width: 900, height: 1100, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()).toString("base64");
const files = `${internal}/files/`;
const urlsFor = (assets: Record<string, Asset>, swap?: { assetId: string; master: string } | null) =>
  Object.fromEntries(Object.values(assets).map((a) => [a.id, { ...a, url: `${internal}/files/${swap?.assetId === a.id ? swap.master : a.master}` }]));

app.post("/api/projects/:id/generate", async (q, r) => {
  const p = find(q.params.id);
  const { request } = z.strictObject({ request: z.string().trim().max(500).default("") }).parse(q.body ?? {});
  if (!p.plan || !screens(p).length) throw new BadInput("Upload at least one screen first.");
  if (busy(p)) throw new BadInput("Wait for the current job to finish.");
  dropAhead(p);
  const started = Date.now(), job: Job = (p.job = { kind: "generate", startedAt: now(), log: [] });
  const record = async (written: Plan, byAgent: boolean, note?: string) => {
    // Without an uploaded logo, the app's name as one of the screens writes it; else the name in text.
    const draft = written.brand.logo?.source === "upload" ? written
      : { ...written, brand: { ...written.brand, logo: await logoFromScreens(written.brand.name, screens(p)).catch(() => null) } };
    // Also in the server log, so the hosting logs tell the whole story of a generation.
    const say = (text: string) => { job.log.push({ kind: "info", text }); console.log(`[${p.id}] ${text}`); };
    const plan = await withAudio(await withCreator(await withPhotos(draft, job), say), say);
    const extra = plan.hands !== draft.hands ? " Realistic hands couldn't be made, so this version uses illustrated hands." : "";
    const it: Iteration = { n: p.iterations.length + 1, at: now(), kind: p.iterations.length ? (request ? "changes" : "generated") : "generated", request: request || undefined, plan, seconds: (Date.now() - started) / 1000, byAgent, note: (note ?? "") + extra || undefined };
    p.iterations.push(it); p.plan = plan;
  };
  r.json({ ok: true });
  await save();
  // Everything this generation makes with an AI service is charged to the project.
  const first = p.plan;
  await tally((p.costs ??= []), async () => { try {
    if (!process.env.ANTHROPIC_API_KEY) {
      // No key: the template's structure with placeholder copy, for the person to write.
      const base = first;
      const plan = planSchema.parse({ ...base, steps: base.steps.length ? base.steps : screens(p).slice(0, 4).map((a, i) => newStep(a, i)) });
      await record(plan, false, "The agent is off because the server has no Anthropic API key. The template is filled with placeholder copy for you to edit.");
      return;
    }
    const assets = structuredClone(p.assets), base = structuredClone(first);
    await verifyAssets(Object.values(assets));
    // The person's own files are the sources: the brief, the screens and the brand guidelines' text.
    const catalog = catalogOf(assets, [base.brief, p.guidelines?.text?.slice(0, 15000) ?? ""].filter(Boolean).join("\n"));
    const images = Object.fromEntries(await Promise.all(catalog.screens.map(async (s) => [s.id, await jpegOf(s.asset)])));
    const g = p.guidelines, info = templateInfo(p.template);
    const context = `<template name="${info.name}">${info.description} ${GUIDANCE[p.template]}</template>`
      + (g?.text ? `\n<brand_guidelines source="${g.source === "link" ? g.url : g.name}">\n${g.text.slice(0, 15000)}\n</brand_guidelines>` : "");
    const contextImage = g?.image ? (await readFile(abs(g.image))).toString("base64") : undefined;
    const out = await runAgent({ client: liveClient(), catalog, base, images, request, context, contextImage, log: (e) => job.log.push(e), preview: (plan) => storyboard({ plan, assets: urlsFor(assets), files, stock: STOCK }), usage: spendClaude });
    // Compiled again from the project as it is now, so protected values are the person's latest ones.
    await record(compile(out.draft, p.plan!, catalog), true, out.note);
  } catch (e) {
    if (!(e instanceof AgentFailed || e instanceof Tampered || e instanceof PhotoFailed)) console.error(e);
    job.error = e instanceof AgentFailed || e instanceof Tampered || e instanceof PhotoFailed ? e.message
      : e instanceof Anthropic.AuthenticationError ? "The API key was rejected. Check ANTHROPIC_API_KEY."
      : e instanceof Anthropic.RateLimitError ? "The API rate limit was reached. Wait a minute and try again."
      : e instanceof Anthropic.APIConnectionError ? "The Claude API couldn't be reached. Check the server's network access."
      : e instanceof Anthropic.APIError && /credit balance/i.test(e.message) ? "The Anthropic account is out of credit. Add credit in the Claude Console (Billing), then generate again."
      : e instanceof Anthropic.APIError && e.status ? `The Claude API refused the request (${e.status}). Your ad wasn't changed. Try again; if it repeats, check the Anthropic account.`
      : "The agent stopped unexpectedly. Your ad wasn't changed.";
    job.log.push({ kind: "error", text: job.error });
  } finally {
    job.finishedAt = now(); await touch(p);
    if (!job.error) renderAhead(p).catch(console.error);
  } });
});

/* ---------- Design audit and export: render, then compare the video with the uploads ---------- */
let queue: Promise<unknown> = Promise.resolve();
const stops = new Map<string, () => void>();

/** Drops background renders the person no longer needs: all of them, or all but the one for `keep`. */
function dropAhead(p: Project, keep: Plan | null = null) {
  for (const v of p.versions.filter((x) => x.ahead && inFlight(x) && !(keep && same(x.plan, keep)))) {
    stops.get(v.id)?.();
    p.versions = p.versions.filter((x) => x !== v);
  }
}

/**
 * Renders and audits the current plan in the background as soon as it is ready, so Design audit and export are
 * instant when nothing changed. One at a time, after anything the person asked for.
 */
async function renderAhead(p: Project) {
  if (!p.plan?.steps.length || busy(p) || !Object.keys(p.assets).length) return;
  let plan: Plan;
  try {
    if (!audioReady(p.plan)) {
      // Only a complete soundtrack is kept; if it can't be made now, the render waits for the person to ask.
      const was = p.plan, next = await tally((p.costs ??= []), () => withAudio(was, (t) => console.log(`[${p.id}] ${t}`)));
      if (!audioReady(next) || p.plan !== was) return;
      p.plan = next;
    }
    if (busy(p)) return;
    plan = checkPlan(p, p.plan);
  } catch { return; }
  if (p.versions.some((v) => !v.simulate && same(v.plan, plan) && (inFlight(v) || v.stage === "done"))) return;
  dropAhead(p, plan);
  const n = (p.versions[0]?.n ?? 0) + 1;
  const v: Version = { id: `${p.id}-v${n}-${Date.now().toString(36)}`, n, iteration: p.iterations.length, createdAt: now(), plan, purpose: "audit", simulate: null, stage: "queued", progress: 0, approved: false, ahead: true };
  p.versions.unshift(v);
  queue = queue.then(() => produce(p, v, structuredClone(p.assets)));
  await touch(p);
}
const later = new Map<string, NodeJS.Timeout>();
/** After hand edits, wait for the person to pause before rendering ahead. */
function renderAheadSoon(p: Project, ms = 5000) {
  clearTimeout(later.get(p.id));
  later.set(p.id, setTimeout(() => { later.delete(p.id); renderAhead(p).catch(console.error); }, ms));
}

async function produce(p: Project, v: Version, assets: Record<string, Asset>) {
  // Dropped while it waited its turn.
  if (!p.versions.includes(v)) return;
  const started = Date.now();
  const cancel = makeCancelSignal(); stops.set(v.id, cancel.cancel);
  try {
    const dir = `versions/${v.id}`;
    await mkdir(abs(dir), { recursive: true });
    v.stage = "rendering"; v.startedAt = now();
    await verifyAssets(Object.values(assets));
    const swap = v.simulate ? await damage(v.simulate as Damage, v.plan, assets, `${dir}/ui`) : null;
    if (swap) v.damaged = swap.what;
    // The audit is never told about the damage: it only gets the MP4 and the original uploads.
    const t0 = Date.now();
    await render({ plan: v.plan, assets: urlsFor(assets, swap), files, stock: STOCK }, `${dir}/ad.mp4`, (n) => { v.progress = n; }, cancel.cancelSignal);
    const t1 = Date.now();
    v.stage = "checking";
    v.report = await runQa(abs(`${dir}/ad.mp4`), v.plan, assets, dir);
    console.log(`Version ${v.n} of ${p.id}: rendered in ${((t1 - t0) / 1000).toFixed(0)}s, audited in ${((Date.now() - t1) / 1000).toFixed(0)}s`);
    v.file = `${dir}/ad.mp4`;
    v.stage = "done";
  } catch (e) {
    if (!p.versions.includes(v)) { stops.delete(v.id); await rm(abs(`versions/${v.id}`), { recursive: true, force: true }); return; }
    console.error(e);
    v.stage = "error";
    const msg = e instanceof Error ? e.message : String(e);
    v.error = e instanceof Tampered || /No (price|text)/.test(msg) ? msg
      : /memory|SIGKILL|crash|Target closed|Session closed|exited with signal/i.test(msg) ? "The server ran out of memory while rendering. Try again; on a server with more memory it goes through."
      : /timeout|timed out|delayRender/i.test(msg) ? "The server was too slow to read the video clips in time. Try again."
      : `The render failed (${msg.split("\n")[0].replace(/https?:\/\/\S+/g, "").slice(0, 140)}). Try again; if it repeats, check the screens in this version.`;
  }
  v.seconds = (Date.now() - started) / 1000;
  await touch(p);
}
const cleared = (v: Version) => v.stage === "done" && !v.simulate && (v.report?.status === "pass" || (v.report?.status === "review" && v.approved));

app.post("/api/projects/:id/audio", async (q, r) => {
  const p = find(q.params.id);
  const { music, voice } = z.strictObject({ music: z.enum(MUSIC_MOODS), voice: z.enum(VOICES) }).parse(q.body ?? {});
  if (!p.plan || !p.plan.steps.length) throw new BadInput("Generate the video first.");
  if (busy(p)) throw new BadInput("Wait for the current job to finish.");
  const notes: string[] = [];
  dropAhead(p);
  const asked = { ...p.plan, audio: { ...p.plan.audio, music, voice } };
  p.plan = await tally((p.costs ??= []), () => withAudio(asked, (t) => notes.push(t)));
  await touch(p);
  renderAheadSoon(p, 1500);
  const failed = notes.filter((n) => /^No (audio|music|voice)/.test(n)).join(" ");
  r.json({ ...view(p), audioNote: failed || null });
});

app.post("/api/projects/:id/render", async (q, r) => {
  const p = find(q.params.id);
  const { purpose, simulate } = z.strictObject({ purpose: z.enum(["audit", "export"]), simulate: z.enum(DAMAGES).nullable().default(null) }).parse(q.body ?? {});
  if (!p.plan || !p.plan.steps.length) throw new BadInput("Generate the video first.");
  // A render of this exact plan that is still running is picked up, not refused.
  if (!simulate && audioReady(p.plan)) {
    const current = checkPlan(p, p.plan), running = p.versions.find((v) => inFlight(v) && !v.simulate && same(v.plan, current));
    if (running) {
      if (running.ahead) {
        const last = p.iterations.at(-1);
        if (!last || !same(last.plan, current)) p.iterations.push({ n: p.iterations.length + 1, at: now(), kind: "edit", plan: current, seconds: 0, byAgent: false });
        running.ahead = false; running.iteration = p.iterations.length;
      }
      await touch(p); r.json({ id: running.id, reused: true }); return;
    }
  }
  if (busy(p)) throw new BadInput("Wait for the current job to finish.");
  clearTimeout(later.get(p.id)); later.delete(p.id);
  // Copy edited by hand since the audio was made gets its voiceover made again (cached lines come back at once).
  if (!audioReady(p.plan)) { const was = p.plan; p.plan = await tally((p.costs ??= []), () => withAudio(was, (t) => console.log(`[${p.id}] ${t}`))); await touch(p); }
  const plan = checkPlan(p, p.plan);
  // A render of exactly this plan, made ahead or asked for earlier, is used as it is, finished or still running:
  // the audit shows its result, and export uses it once it has passed.
  // Manual edits since the last iteration become an iteration of their own.
  const last = p.iterations.at(-1);
  if (!last || !same(last.plan, plan)) p.iterations.push({ n: p.iterations.length + 1, at: now(), kind: "edit", plan, seconds: 0, byAgent: false });
  const ready = !simulate && p.versions.find((v) => same(v.plan, plan) && !v.simulate && (inFlight(v) || cleared(v) || (purpose === "audit" && v.stage === "done")));
  if (ready) { if (ready.ahead) { ready.ahead = false; ready.iteration = p.iterations.length; } await touch(p); r.json({ id: ready.id, reused: true }); return; }
  dropAhead(p);
  const n = (p.versions[0]?.n ?? 0) + 1;
  const v: Version = { id: `${p.id}-v${n}-${Date.now().toString(36)}`, n, iteration: p.iterations.length, createdAt: now(), plan, purpose: simulate ? "simulation" : purpose, simulate, stage: "queued", progress: 0, approved: false };
  p.versions.unshift(v);
  queue = queue.then(() => produce(p, v, structuredClone(p.assets)));
  await touch(p);
  r.json({ id: v.id, reused: false });
});

const version = (p: Project, raw: unknown) => { const id = String(raw); const v = p.versions.find((x) => x.id === id); if (!v) throw new BadInput("That version doesn't exist."); return v; };
app.post("/api/projects/:id/versions/:vid/approve", async (q, r) => {
  const p = find(q.params.id), v = version(p, q.params.vid);
  if (v.simulate) throw new BadInput("A version with simulated damage can't be approved.");
  if (v.report?.status !== "review") throw new BadInput("Only versions marked for review can be approved.");
  v.approved = true; await touch(p); r.json(view(p));
});
app.get("/api/projects/:id/versions/:vid/download", async (q, r) => {
  const p = find(q.params.id), v = version(p, q.params.vid);
  if (v.simulate) throw new BadInput("A version with simulated damage can't be downloaded.");
  if (!v.file || !cleared(v)) throw new BadInput("This version hasn't passed the design audit, so it can't be exported.");
  if ((await hashFile(abs(v.file))) !== v.report!.sha256) throw new BadInput("This file changed after it was checked. Render it again.");
  v.exportedAt ??= now(); await touch(p);
  r.download(abs(v.file), `${v.plan.brand.name.replace(/[^\w-]+/g, "-")}-v${v.n}.mp4`);
});

/* ---------- Publishing and performance (demo integration) ---------- */
app.post("/api/projects/:id/publish", async (q, r) => {
  const p = find(q.params.id);
  const body = z.strictObject({
    versionId: z.string(), via: z.enum(["tiktok-business", "manual"]),
    platform: z.enum(["TikTok", "Instagram Reels", "YouTube Shorts", "Other"]).default("TikTok"),
    url: z.string().trim().max(500).url().refine((u) => /^https?:\/\//i.test(u), "Use an http or https link").nullable().default(null),
  }).parse(q.body);
  const v = version(p, body.versionId);
  if (!cleared(v)) throw new BadInput("Only a version that passed the design audit can be published.");
  if (body.via === "tiktok-business" && !db.integration.connected) throw new BadInput("Connect TikTok Business first.");
  p.publication = { versionId: v.id, platform: body.via === "tiktok-business" ? "TikTok" : body.platform, url: body.url, publishedAt: now(), via: body.via };
  v.exportedAt ??= now();
  await touch(p); r.json(view(p));
});
app.post("/api/integrations/tiktok", async (q, r) => {
  const { connect, account } = z.strictObject({ connect: z.boolean(), account: z.string().trim().max(40).optional() }).parse(q.body);
  db.integration = connect ? { connected: true, account: account || "Demo Business account", connectedAt: now(), lastImport: now() } : { connected: false, account: null, connectedAt: null, lastImport: null };
  await save(); r.json(db.integration);
});
app.post("/api/integrations/tiktok/import", async (_q, r) => {
  if (!db.integration.connected) throw new BadInput("Connect TikTok Business first.");
  db.integration.lastImport = now(); await save(); r.json(db.integration);
});

app.use(express.static("dist"));
app.use((e: any, _q: Request, r: Response, _n: NextFunction) => {
  if (e instanceof z.ZodError) { const i = e.issues[0]; r.status(400).json({ error: `${i.path.join(" › ") || "Request"}: ${i.message}` }); return; }
  if (e instanceof Gone) { r.status(404).json({ error: e.message, gone: true }); return; }
  if (e instanceof BadInput || e instanceof multer.MulterError) { r.status(400).json({ error: e instanceof multer.MulterError && e.code === "LIMIT_FILE_SIZE" ? "A file is over the size limit." : e.message }); return; }
  console.error(e);
  r.status(500).json({ error: "Something went wrong on the server." });
});
app.listen(PORT, "0.0.0.0", () => console.log(`http://0.0.0.0:${PORT}`));
prepare().catch(console.error);
loadSample().catch(console.error);
