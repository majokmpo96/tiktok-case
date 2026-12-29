import React from "react";
import { totalSeconds } from "../plan";
import type { Home, Integration, ProjectView, Status, Summary } from "../state";
import { template } from "../templates";
import { Connect } from "./Connect";
import { api, go, num, secs, usd, when } from "./api";
import type { SpendPart } from "../state";

const LABEL: Record<Status, string> = { draft: "Draft", generated: "Generated", audited: "Audited", exported: "Exported", published: "Published" };
const inter = (m: Summary["metrics"]) => (m ? m.likes + m.comments + m.shares + m.saves : 0);
const rate = (m: Summary["metrics"]) => (m && m.views ? `${((inter(m) / m.views) * 100).toFixed(1)}%` : "–");

function DemoNote({ integration }: { integration: Integration }) {
  return <p className="demo">Performance numbers are sample data{integration.connected ? `, imported through the demo TikTok Business connection on ${when(integration.lastImport!)}` : ""}. A real connection would import them from TikTok.</p>;
}

const PART: Record<SpendPart, string> = { agent: "Writing the ad (Claude)", video: "Video clips", photos: "Photos", music: "Music", voice: "Voiceover", checks: "Listening checks" };
function CostNote() {
  return <p className="demo">AI cost is measured on every call (tokens, seconds of video, images, music) at published rates; reused work costs nothing. Your provider bills are the exact figure; hosting is not included.</p>;
}
/** What this video cost, by part, from each AI call it made. */
function Costs({ p }: { p: ProjectView }) {
  const list = p.costs ?? [];
  if (!list.length) return null;
  const total = list.reduce((n, s) => n + s.usd, 0);
  const parts = (Object.keys(PART) as SpendPart[]).map((k) => {
    const xs = list.filter((s) => s.part === k);
    return { k, xs, usd: xs.reduce((n, s) => n + s.usd, 0) };
  }).filter((x) => x.xs.length).sort((a, b) => b.usd - a.usd);
  const amount = (xs: typeof list) => {
    const by = new Map<string, number>();
    for (const s of xs) by.set(s.unit, (by.get(s.unit) ?? 0) + s.amount);
    return [...by].map(([u, n]) => u === "tokens" ? `${num(Math.round(n))} tokens` : u === "image" || u === "clip" ? `${n} ${u}${n === 1 ? "" : "s"}` : `${n.toFixed(0)}${u}`).join(", ");
  };
  return (
    <section className="block">
      <h3>What it cost</h3>
      <div className="tiles small">
        <div><span>AI cost</span><b>{usd(total)}</b></div>
        <div><span>Per iteration</span><b>{p.iterations.length ? usd(total / p.iterations.length) : "–"}</b></div>
        <div><span>AI calls</span><b>{list.length}</b></div>
      </div>
      <table className="costs"><tbody>{parts.map((x) => (
        <tr key={x.k}><td><b>{PART[x.k]}</b><span>{amount(x.xs)} · {[...new Set(x.xs.map((s) => s.model))].join(", ")}</span></td><td>{usd(x.usd)}</td></tr>
      ))}</tbody></table>
      <CostNote />
    </section>
  );
}

export function History({ home, setIntegration, onDeleted, fail }: { home: Home | null; setIntegration: (i: Integration) => void; onDeleted: (id: string) => void; fail: (e: unknown) => void }) {
  const remove = async (id: string, name: string) => {
    if (!confirm(`Delete “${name}”? Its renders and history go too. This can't be undone.`)) return;
    try { await api(`/api/projects/${id}`, { method: "DELETE" }); onDeleted(id); } catch (e) { fail(e); }
  };
  if (!home) return <div className="page"><p className="note">Loading…</p></div>;
  const list = home.projects, pub = list.filter((p) => p.metrics);
  const views = pub.reduce((n, p) => n + p.metrics!.views, 0), ints = pub.reduce((n, p) => n + inter(p.metrics), 0);
  const gen = list.filter((p) => p.iterations).map((p) => p.generateSeconds + p.renderSeconds);
  const costs = list.flatMap((p) => (p.cost == null ? [] : [p.cost]));
  return (
    <div className="page">
      <div className="intro row spread"><div><h2>History</h2><p>Every video you've generated, how long it took and how the published ones perform.</p></div>
        <div className="row">{home.integration.connected && <button className="btn" onClick={() => api<Integration>("/api/integrations/tiktok/import", { method: "POST" }).then(setIntegration).catch(fail)}>Import now</button>}
          <Connect integration={home.integration} onChange={setIntegration} fail={fail} /></div></div>
      <div className="tiles">
        <div><span>Videos</span><b>{list.length}</b></div><div><span>Published</span><b>{pub.length}</b></div>
        <div><span>Views</span><b>{num(views)}</b></div><div><span>Interactions</span><b>{num(ints)}</b></div>
        <div><span>Engagement</span><b>{views ? `${((ints / views) * 100).toFixed(1)}%` : "–"}</b></div>
        <div><span>Average production time</span><b>{gen.length ? secs(gen.reduce((a, b) => a + b, 0) / gen.length) : "–"}</b></div>
        <div><span>Average AI cost</span><b>{costs.length ? usd(costs.reduce((a, b) => a + b, 0) / costs.length) : "–"}</b></div>
      </div>
      {costs.length > 0 && <CostNote />}
      {pub.length > 0 && <DemoNote integration={home.integration} />}
      {list.length ? <div className="table-wrap"><table className="history">
        <thead><tr><th>Video</th><th>Status</th><th>Length</th><th>Production time</th><th>AI cost</th><th>Iterations</th><th>Views</th><th>Interactions</th><th>Engagement</th><th>Updated</th><th><span className="sr-only">Delete</span></th></tr></thead>
        <tbody>{list.map((p) => (
          <tr key={p.id} tabIndex={0} onClick={() => go(`/history/${p.id}`)} onKeyDown={(e) => e.key === "Enter" && go(`/history/${p.id}`)}>
            <td><div className="vid">{p.thumb ? <img src={p.thumb} alt="" /> : <span className="ph" />}<div><b>{p.name}</b><span>{template(p.template).name}</span></div></div></td>
            <td><span className={`badge ${p.status}`}>{LABEL[p.status]}</span></td>
            <td>{p.videoSeconds ? `${p.videoSeconds.toFixed(1)}s` : "–"}</td>
            <td title={`Generating ${secs(p.generateSeconds)}, rendering and audit ${secs(p.renderSeconds)}`}>{secs(p.generateSeconds + p.renderSeconds)}</td>
            <td>{usd(p.cost)}</td>
            <td>{p.iterations}</td>
            <td>{p.metrics ? num(p.metrics.views) : "–"}</td><td>{p.metrics ? num(inter(p.metrics)) : "–"}</td><td>{rate(p.metrics)}</td>
            <td>{when(p.updatedAt)}</td>
            <td><button className="btn small" aria-label={`Delete ${p.name}`} onClick={(e) => { e.stopPropagation(); remove(p.id, p.name); }} onKeyDown={(e) => e.stopPropagation()}>Delete</button></td>
          </tr>))}</tbody>
      </table></div> : <div className="empty-state"><p>No videos yet.</p><button className="btn go" onClick={() => go("/new")}>Create your first video</button></div>}
    </div>
  );
}

export function Detail({ p, fail, setProject }: { p: ProjectView; fail: (e: unknown) => void; setProject: (p: ProjectView) => void }) {
  const m = p.metrics, pub = p.publication;
  const finalV = pub ? p.versions.find((v) => v.id === pub.versionId) : p.versions.find((v) => v.exportedAt);
  type Ev = { at: string; title: string; detail: string; tag?: string; final?: boolean };
  const events: Ev[] = [
    ...p.iterations.map((i): Ev => ({ at: i.at, title: `Iteration ${i.n}`, detail: [i.kind === "generated" ? (i.byAgent ? "Generated by the agent" : "Generated from the template") : i.kind === "changes" ? `Change request: “${i.request}”` : "Manual edits", i.seconds ? `in ${secs(i.seconds)}` : ""].filter(Boolean).join(" · ") })),
    ...p.versions.map((v): Ev => ({ at: v.createdAt, title: `Version ${v.n}${v.simulate ? " (audit test)" : ""}`, detail: `${v.purpose === "export" ? "Render for export" : "Design audit"} of iteration ${v.iteration} · ${v.stage === "error" ? "failed" : v.report ? v.report.status : v.stage}${v.seconds ? ` · ${secs(v.seconds)}` : ""}${v.plan ? ` · ${totalSeconds(v.plan).toFixed(1)}s video` : ""}`, tag: v.stage === "error" ? "fail" : v.report?.status, final: v.id === finalV?.id })),
    ...(p.versions.filter((v) => v.exportedAt).map((v): Ev => ({ at: v.exportedAt!, title: `Exported version ${v.n}`, detail: "MP4 downloaded or published" }))),
    ...(pub ? [{ at: pub.publishedAt, title: `Published on ${pub.platform}`, detail: pub.via === "tiktok-business" ? "Through TikTok Business (demo)" : pub.url ?? "Marked by hand" }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const rename = (name: string) => name.trim() && name !== p.name && fetch(`/api/projects/${p.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }).then((r) => r.json()).then(setProject).catch(fail);
  return (
    <div className="page narrow">
      <button className="btn link" onClick={() => go("/history")}>← History</button>
      <div className="intro row spread"><div><input className="title" defaultValue={p.name} aria-label="Video name" maxLength={60} onBlur={(e) => rename(e.target.value)} /><p>{template(p.template).name} · created {when(p.createdAt)}</p></div>
        <button className="btn go" onClick={() => go(`/p/${p.id}/review`)}>Open in editor</button></div>
      {m && pub && <section className="block">
        <h3>Performance</h3>
        <div className="tiles">
          <div><span>Views</span><b>{num(m.views)}</b></div><div><span>Likes</span><b>{num(m.likes)}</b></div><div><span>Comments</span><b>{num(m.comments)}</b></div>
          <div><span>Shares</span><b>{num(m.shares)}</b></div><div><span>Saves</span><b>{num(m.saves)}</b></div>
          <div><span>Engagement</span><b>{m.views ? `${(((m.likes + m.comments + m.shares + m.saves) / m.views) * 100).toFixed(1)}%` : "–"}</b></div>
        </div>
        <p className="note">Published {when(pub.publishedAt)} on {pub.platform}{pub.url ? <> · <a href={pub.url} target="_blank" rel="noopener noreferrer">open the post</a></> : null} · updated {when(m.updatedAt)}</p>
        <DemoNote integration={p.integration} />
      </section>}
      <Costs p={p} />
      <section className="block">
        <h3>From first draft to final</h3>
        <div className="tiles small">
          <div><span>Iterations</span><b>{p.iterations.length}</b></div>
          <div><span>Generating</span><b>{secs(p.iterations.reduce((n, i) => n + i.seconds, 0))}</b></div>
          <div><span>Rendering and audit</span><b>{secs(p.versions.reduce((n, v) => n + (v.seconds ?? 0), 0))}</b></div>
          <div><span>Final length</span><b>{finalV ? `${totalSeconds(finalV.plan).toFixed(1)}s` : "–"}</b></div>
        </div>
        {events.length ? <ol className="timeline">{events.map((e, i) => <li key={i} className={e.final ? "final" : ""}><time>{when(e.at)}</time><div><b>{e.title}{e.final ? " · final" : ""}</b><span>{e.detail}</span></div>{e.tag && <i className={e.tag} />}</li>)}</ol> : <p className="note">Nothing generated yet.</p>}
      </section>
    </div>
  );
}
