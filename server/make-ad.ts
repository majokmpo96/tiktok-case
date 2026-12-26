/** Runs the live agent on the sample app, renders the ad and checks it. Needs ANTHROPIC_API_KEY. Output: out/ */
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import express from "express";
import sharp from "sharp";
import { liveClient, runAgent, type LogEntry } from "./agent";
import { catalogOf } from "./lock";
import { DATA, abs, closeOcr, frameAt, ingest, verifyAssets } from "./media";
import { runQa } from "./qa";
import { render, storyboard } from "./render";
import { SAMPLE_FILES, samplePlan } from "./sample";

if (!process.env.ANTHROPIC_API_KEY) { console.error("Set ANTHROPIC_API_KEY first."); process.exit(1); }
await mkdir("out", { recursive: true });
const list = await Promise.all(SAMPLE_FILES.map(([f, m]) => ingest(path.resolve("demo/screens", f), f, m)));
const assets = Object.fromEntries(list.map((a) => [a.id, a]));
const base = samplePlan(list);
if (process.env.BRIEF) base.brief = process.env.BRIEF.slice(0, 2000);
const files = express().use("/files", express.static(DATA)).listen(0, "127.0.0.1");
await once(files, "listening");
const urls = Object.fromEntries(list.map((a) => [a.id, { ...a, url: `http://127.0.0.1:${(files.address() as { port: number }).port}/files/${a.master}` }]));
const catalog = catalogOf(assets, base.brief), log: LogEntry[] = [];
const images = Object.fromEntries(await Promise.all(catalog.screens.map(async (s) => [s.id, (await sharp(s.asset.kind === "image" ? abs(s.asset.master) : await frameAt(abs(s.asset.master), 0)).resize({ width: 900, height: 1100, fit: "inside" }).jpeg({ quality: 85 }).toBuffer()).toString("base64")])));
const { plan, note } = await runAgent({ client: liveClient(), catalog, base, images, request: (process.env.REQUEST ?? "").slice(0, 500), preview: (p) => storyboard({ plan: p, assets: urls }), log: (e) => { log.push(e); console.log(`[${e.kind}] ${e.text}`); e.violations?.forEach((v) => console.log(`    ${v.where}: ${v.message}`)); } });
await verifyAssets(list);
await mkdir(abs("make-ad"), { recursive: true });
await render({ plan, assets: urls }, "make-ad/ad.mp4", () => {});
const report = await runQa(abs("make-ad/ad.mp4"), plan, assets, "make-ad/evidence");
await writeFile("out/report.json", JSON.stringify({ note, log, plan, report }, null, 2));
console.log(`QA: ${report.status}`); report.findings.forEach((f) => console.log(`    ${f.where}: ${f.title}`));
// Same gate as the web app: a failed video never leaves.
if (report.status !== "fail") await copyFile(abs("make-ad/ad.mp4"), "out/ad.mp4");
await closeOcr(); files.close();
process.exit(report.status === "fail" ? 1 : 0);
