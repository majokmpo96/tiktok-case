/** Renders one clean ad and one per damage type, then prints what the QA said. Exits 1 on a miss or false alarm. */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { SAMPLE_FILES, samplePlan } from "./sample";
import { abs, closeOcr, ingest } from "./media";
import { runQa } from "./qa";
import { prepare, render } from "./render";
import { DAMAGES, damage } from "./simulate";
import express from "express";
import { DATA } from "./media";

const t0 = Date.now();
await mkdir(abs("eval"), { recursive: true });
const files = express().use("/files", express.static(DATA)).listen(0);
const base = `http://localhost:${(files.address() as any).port}/files/`;
const [list] = await Promise.all([Promise.all(SAMPLE_FILES.map(([f, m]) => ingest(path.resolve("demo/screens", f), f, m))), prepare()]);
for (const a of list) console.log(a.name, `${a.width}x${a.height}`, "tap", a.suggestedTap && [a.suggestedTap.x.toFixed(2), a.suggestedTap.y.toFixed(2)].join(","), a.words.length + " words", a.warnings.join(" "));
const assets = Object.fromEntries(list.map((a) => [a.id, a]));
// A template name among the arguments picks the template; the rest are cases.
const args = process.argv.slice(2);
const tpl = (["steps", "in-use", "everyday"] as const).find((t) => args.includes(t)) ?? "steps";
const plan = samplePlan(list, tpl);
console.log("template:", tpl);
const cases = ["clean", ...DAMAGES] as const;
let bad = 0;
const one = async (c: (typeof cases)[number]) => {
  const d = c === "clean" ? null : await damage(c, plan, assets, `eval/${c}`);
  const urls = Object.fromEntries(list.map((a) => [a.id, { ...a, url: base + (d?.assetId === a.id ? d.master : a.master) }]));
  const s = Date.now();
  await render({ plan, assets: urls }, `eval/${c}.mp4`, () => {});
  const r = Date.now();
  const q = await runQa(abs(`eval/${c}.mp4`), plan, assets, `eval/${c}-evidence`);
  const ok = c === "clean" ? q.status === "pass" : q.status === "fail";
  if (!ok) bad++;
  console.log(`\n${ok ? "OK  " : "MISS"} ${c}: ${q.status} (render ${((r - s) / 1000).toFixed(0)}s, qa ${q.seconds.toFixed(0)}s) ${d?.what ?? ""}`);
  console.log("  worst tile:", q.checkpoints.map((x) => `${x.label} ${x.worst}`).join(" | "));
  for (const f of q.findings) console.log(`  [${f.status}] ${f.where}: ${f.title}`);
};
const only = args.filter((a) => a !== tpl);
for (const c of cases) if (!only.length || only.includes(c)) await one(c);
await closeOcr(); files.close();
console.log(`\n${bad ? bad + " wrong" : "all correct"} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(bad ? 1 : 0);
