import { Player, type PlayerRef } from "@remotion/player";
import React, { useMemo, useRef, useState } from "react";
import { FPS, H, MUSIC_MOODS, VOICES, W, planSchema, totalSeconds, type Plan } from "../plan";
import { autoOf, musicOf, voiceOf, hasTake } from "../sound";
import type { ProjectView, Version } from "../state";
import { template } from "../templates";
import { scenes, stepBeats, totalFrames } from "../timeline";
import { Ad } from "../video/Ad";
import { Connect } from "./Connect";
import { Elapsed, api, file, go, json, secs, when } from "./api";
import { Scenes } from "./Scenes";

const VERDICT = {
  pass: ["UI preserved", "Every checked frame matches your uploads."],
  review: ["Needs your eye", "No confirmed UI damage, but a person should check what's listed below."],
  fail: ["UI altered", "The video doesn't match your uploads, so it can't be exported."],
} as const;
const running = (v?: Version) => !!v && v.stage !== "done" && v.stage !== "error";
const cleared = (v: Version) => v.stage === "done" && !v.simulate && (v.report?.status === "pass" || (v.report?.status === "review" && v.approved));

function Progress({ v }: { v: Version }) {
  const p = v.stage === "rendering" ? v.progress * 0.88 : v.stage === "checking" ? 0.93 : 0.02;
  const label = v.stage === "queued" ? "Waiting for the renderer" : v.stage === "rendering" ? `Rendering the MP4 · ${Math.round(v.progress * 100)}%` : "Design audit · comparing frames with your uploads";
  return <div className="job" role="status"><div className="row spread"><b>{v.purpose === "export" ? "Rendering for export" : v.purpose === "simulation" ? "Testing the audit" : "Running the design audit"}</b><Elapsed since={v.createdAt} /></div>
    <p>{label}</p><div className="bar"><div style={{ width: `${p * 100}%` }} /></div></div>;
}

function Audit({ p, v, onApprove }: { p: ProjectView; v: Version; onApprove: () => void }) {
  if (v.stage === "error" || !v.report) return <div className="verdict fail"><h3>Render stopped</h3><p>{v.error}</p></div>;
  const r = v.report, [title, sub] = VERDICT[r.status];
  return <div className="audit">
    <div className={`verdict ${r.status}`}><h3>{v.approved ? "Approved by you" : title}</h3><p>{sub}</p>
      <p className="small">Version {v.n} · iteration {v.iteration} · rendered and checked in {secs(v.seconds)}</p>
      {v.damaged && <p className="sim"><b>Simulated damage:</b> {v.damaged}. The audit wasn't told.</p>}
    </div>
    {r.status === "review" && !v.simulate && !v.approved && <button className="btn black" onClick={onApprove}>Approve this version</button>}
    {r.findings.map((f, i) => (
      <article className="finding" key={i}>
        <div className={`tag ${f.status}`}>{f.status === "fail" ? "Fail" : "Review"} · {f.where}</div>
        <h4>{f.title}</h4><p>{f.detail}</p>
        {f.expected && f.actual && <div className="pair">
          <figure><figcaption>Your upload</figcaption><img src={file(f.expected)} alt="The area in your upload" /></figure>
          <figure><figcaption>In the video</figcaption><img src={file(f.actual)} alt="The same area in the video" /></figure>
        </div>}
      </article>
    ))}
    <details><summary>{r.checkpoints.length} frames checked in {r.seconds.toFixed(0)}s</summary>
      <table><thead><tr><th>Moment</th><th>Largest difference</th></tr></thead><tbody>{r.checkpoints.map((c, i) => <tr key={i}><td>{c.label} ({c.time.toFixed(1)}s)</td><td>{c.worst.toFixed(1)}</td></tr>)}</tbody></table>
      <p className="note">0 to 255, worst 12 px tile. Review from 11, fail from 18.</p>
    </details>
    <p className="note">{template(p.template).name}: {r.checkpoints.length} key moments compared against the original files.</p>
  </div>;
}

const MOOD_LABEL: Record<string, string> = { upbeat: "Upbeat pop", chill: "Chill lo-fi", cinematic: "Cinematic", off: "No music" };
const VOICE_LABEL: Record<string, string> = { creator: "Creator's own voice", upbeat: "Upbeat", friendly: "Friendly", warm: "Warm", off: "No voiceover" };

/** Music mood and voice. "Auto" follows the template. Files are made on the server for the current copy. */
function SoundPanel({ p, plan, working, setProject, fail, flush }: { p: ProjectView; plan: Plan; working: boolean; setProject: (x: ProjectView) => void; fail: (e: unknown) => void; flush: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null);
  const auto = autoOf(plan.template);
  const pick = async (music: string, voice: string) => {
    setBusy(true); setNote(null);
    try { await flush(); const r = await api<ProjectView & { audioNote: string | null }>(`/api/projects/${p.id}/audio`, json("POST", { music, voice })); setProject(r); setNote(r.audioNote); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const own = hasTake(plan);
  const autoVoice = own ? "creator" : auto.voice;
  const has = !!plan.audio.bed || plan.audio.lines.length > 0 || (own && voiceOf(plan) === "creator");
  const said = voiceOf(plan) === "creator"
    ? `the creator's own voice${plan.audio.lines.length ? `, with a similar voice on ${plan.audio.lines.length} line${plan.audio.lines.length > 1 ? "s" : ""} not said on camera` : ""}`
    : voiceOf(plan) ? `${plan.audio.lines.length} voiceover lines` : "no voiceover";
  return <section className="block sound">
    <h3>Music and voiceover</h3>
    <div className="two">
      <label>Music<select value={plan.audio.music} disabled={busy || working} onChange={(e) => pick(e.target.value, plan.audio.voice)}>
        {MUSIC_MOODS.map((m) => <option key={m} value={m}>{m === "auto" ? `Auto · ${MOOD_LABEL[auto.music]}` : MOOD_LABEL[m]}</option>)}</select></label>
      <label>Voice<select value={plan.audio.voice} disabled={busy || working} onChange={(e) => pick(plan.audio.music, e.target.value)}>
        {VOICES.filter((v) => v !== "creator" || own).map((v) => <option key={v} value={v}>{v === "auto" ? `Auto · ${VOICE_LABEL[autoVoice]}` : VOICE_LABEL[v]}</option>)}</select></label>
    </div>
    <p className="note">{busy ? "Making the music and voiceover…"
      : note ?? (has ? `${musicOf(plan) ? MOOD_LABEL[musicOf(plan)!] : "No music"} · ${said}. Unmute the preview to hear it. The voice says your on-screen copy, word for word.`
      : musicOf(plan) || voiceOf(plan) ? "Not made yet: it's made when you render, or pick a mood or voice now." : "This video is silent.")}</p>
  </section>;
}

function Publish({ p, v, setProject, fail }: { p: ProjectView; v: Version; setProject: (x: ProjectView) => void; fail: (e: unknown) => void }) {
  const [platform, setPlatform] = useState("TikTok");
  const [url, setUrl] = useState("");
  const pub = p.publication;
  const send = (via: "tiktok-business" | "manual") => api<ProjectView>(`/api/projects/${p.id}/publish`, json("POST", { versionId: v.id, via, platform, url: url || null })).then(setProject).catch(fail);
  return <div className="export">
    <div className="verdict pass"><h3>Ready to export</h3><p>Version {v.n} passed the design audit. 1080 × 1920 MP4, {totalSeconds(v.plan).toFixed(1)}s.</p></div>
    {v.plan.hands === "photo" && v.plan.photos.length > 0 && <p className="demo">This video has AI-generated photos (the hands and settings). Turn on the AI-generated content label when you post it.</p>}
    <a className="btn black big" href={`/api/projects/${p.id}/versions/${v.id}/download`} onClick={() => setTimeout(() => api<ProjectView>(`/api/projects/${p.id}`).then(setProject), 1500)}>Download MP4</a>
    {pub ? <div className="published"><b>Published on {pub.platform}</b><span>{when(pub.publishedAt)}{pub.via === "tiktok-business" ? " · through TikTok Business (demo)" : ""}</span>{pub.url && <a href={pub.url} target="_blank" rel="noopener noreferrer">Open the post</a>}
      <button className="btn small" onClick={() => go(`/history/${p.id}`)}>See performance</button></div>
      : <div className="publish">
        <h4>Publish</h4>
        <div className="row">{p.integration.connected ? <button className="btn go" onClick={() => send("tiktok-business")}>Publish to TikTok</button> : <Connect integration={p.integration} onChange={() => api<ProjectView>(`/api/projects/${p.id}`).then(setProject)} fail={fail} />}</div>
        <details><summary>Published it somewhere else?</summary>
          <div className="two"><label>Platform<select value={platform} onChange={(e) => setPlatform(e.target.value)}>{["TikTok", "Instagram Reels", "YouTube Shorts", "Other"].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label>Link to the post <small>Optional</small><input type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></label></div>
          <button className="btn" onClick={() => send("manual")}>Mark as published</button>
        </details>
      </div>}
  </div>;
}

type Props = { p: ProjectView; plan: Plan | null; edit: (plan: Plan) => void; setProject: (p: ProjectView) => void; fail: (e: unknown) => void; flush: () => Promise<void>; refresh: () => Promise<void> };

/** A link to watch the video in the browser, for approval before it is rendered. */
function SharePanel({ p, plan, working, setProject, fail, flush }: { p: ProjectView; plan: Plan; working: boolean; setProject: (p: ProjectView) => void; fail: (e: unknown) => void; flush: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
  const link = p.share ? `${location.origin}/s/${p.share.token}` : null;
  const old = !!p.share && JSON.stringify(p.share.plan) !== JSON.stringify(plan);
  const call = async (method: "POST" | "DELETE") => {
    setBusy(true); setCopied(false);
    try { await flush(); setProject(await api<ProjectView>(`/api/projects/${p.id}/share`, { method })); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const copy = async () => { if (!link) return; try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } };
  return <section className="block share-link">
    <h3>Preview link</h3>
    {!link ? <>
      <p className="note">Share the video for approval before it is rendered. Anyone with the link can watch it in their browser, without the password; it opens nothing else of this project.</p>
      <button className="btn" disabled={busy || working} onClick={() => call("POST")}>{busy ? "Making the link…" : "Create a preview link"}</button>
    </> : <>
      <div className="row nowrap"><input readOnly value={link} aria-label="Preview link" onFocus={(e) => e.currentTarget.select()} /><button className="btn" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>
      <p className="note">{old ? "You changed the video after sharing it: the link still shows the earlier copy." : `Shows the video as it was on ${new Date(p.share!.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.`} It plays in the browser and isn't the audited export.</p>
      <div className="row">
        {old && <button className="btn" disabled={busy || working} onClick={() => call("POST")}>Show this version on the link</button>}
        <button className="btn link" disabled={busy} onClick={() => call("DELETE")}>Stop sharing</button>
      </div>
    </>}
  </section>;
}

export function Review({ p, plan, edit, setProject, fail, flush, refresh }: Props) {
  const player = useRef<PlayerRef>(null);
  const [ask, setAsk] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [sim, setSim] = useState("price");
  const job = p.job, generating = !!job && !job.finishedAt;
  // Renders made ahead in the background stay out of sight until the person asks for an audit or export.
  const mine = p.versions.filter((x) => !x.ahead), pre = p.versions.find((x) => x.ahead);
  const latest = mine[0], working = generating || running(latest);
  const v = mine.find((x) => x.id === shown) ?? latest;
  const it = p.iterations.at(-1);
  const valid = plan && planSchema.safeParse(plan).success && plan.steps.length > 0 && plan.steps.every((s) => p.assets[s.assetId]);
  // Until a generation has finished, the plan is the template's placeholder copy: it is never shown as the video.
  const made = p.iterations.length > 0;
  const inputProps = useMemo(() => ({ plan: plan!, assets: Object.fromEntries(Object.values(p.assets).map((a) => [a.id, { ...a, url: file(a.master) }])), stock: p.stock }), [plan, p.assets, p.stock]);
  const seek = (key: string) => {
    if (!valid) return;
    const s = scenes(plan).find((x) => (x.type === "step" ? x.step.id : x.type) === key);
    if (s) player.current?.seekTo(s.from + (s.type === "step" ? stepBeats(s.step, plan.template).tap - 2 : Math.min(s.frames - 1, 40)));
  };
  // The version shown with the export screen. Export reuses an audited version of the same plan, which keeps purpose "audit".
  const [exporting, setExporting] = useState<string | null>(null);
  const renderAs = async (purpose: "audit" | "export", simulate: string | null = null) => {
    try {
      await flush();
      const r = await api<{ id: string }>(`/api/projects/${p.id}/render`, json("POST", { purpose, simulate }));
      setExporting(purpose === "export" ? r.id : null); setShown(r.id); await refresh();
    } catch (e) { fail(e); }
  };
  const again = async () => { try { await flush(); await api(`/api/projects/${p.id}/generate`, json("POST", { request: ask })); setAsk(""); await refresh(); } catch (e) { fail(e); } };

  return (
    <div className="review">
      <main className="stage">
        {valid && !generating && made ? <>
          <div className="fit"><div><Player ref={player} component={Ad} inputProps={inputProps} durationInFrames={totalFrames(plan)} fps={FPS} compositionWidth={W} compositionHeight={H} style={{ width: "100%", height: "100%" }} controls loop autoPlay initiallyMuted acknowledgeRemotionLicense /></div></div>
          <p className="meta">{template(p.template).name} · {totalSeconds(plan).toFixed(1)}s · preview</p>
        </> : <div className="generating" role="status">
          <p className="kicker">Step 4 of 5</p>
          <h2>{job?.error ? "Generation stopped" : generating || !plan ? "Generating your video" : !made ? "Your video hasn't been generated yet" : "This video can't be shown"}</h2>
          {!generating && plan && made && !job?.error && <p className="note">This page has an older version of the editor. <button className="btn link" onClick={() => location.reload()}>Reload the page</button></p>}
          {job && <Elapsed since={job.startedAt} until={job.finishedAt} />}
          {job && <ol className="stages">
            <li className="done">Screens read</li>
            <li className={job?.log.some((e) => e.kind === "accepted") ? "done" : "now"}>Writing the copy · every claim checked against your files</li>
            <li className={job?.log.some((e) => e.kind === "done" || e.kind === "info") ? "done" : job?.log.some((e) => e.kind === "accepted") ? "now" : ""}>Reviewing the storyboard</li>
            {(plan?.hands === "photo" || job?.log.some((e) => /^(Filming|Photo \d|Realistic hands|No Gemini key on the server, so the hands)/.test(e.text))) && <li className={job?.finishedAt || job?.log.some((e) => /^Making music/.test(e.text)) ? "done" : job?.log.some((e) => /^(Filming|Photo \d|Realistic hands|No Gemini key on the server, so the hands)/.test(e.text)) ? "now" : ""}>Filming scenes with Veo and making photos with Gemini{(() => { const m = [...(job?.log ?? [])].reverse().find((e) => /^Photo \d/.test(e.text)); return m ? ` · ${m.text.toLowerCase()}` : ""; })()}</li>}
            {job?.log.some((e) => /^Filming the creator/.test(e.text)) && <li className={job?.finishedAt || job?.log.some((e) => /^Making music/.test(e.text)) ? "done" : "now"}>Filming the creator with Gemini{(() => { const m = [...(job?.log ?? [])].reverse().find((e) => /filmed$/.test(e.text)); return m ? ` · ${m.text.toLowerCase()}` : ""; })()}</li>}
            {job?.log.some((e) => /^Making music/.test(e.text)) && <li className={job?.finishedAt ? "done" : "now"}>Making music with Lyria and a voiceover with Gemini</li>}
          </ol>}
          {job?.error && <><p className="error">{job.error}</p><button className="btn go" onClick={again}>Try again</button></>}
          {!job && !made && plan && <button className="btn go" onClick={again}>Generate</button>}
        </div>}
      </main>

      <aside className="panel">
        <p className="kicker">Step 5 of 5</p>
        <h2>Review</h2>
        {it && <p className="note">Iteration {it.n}{it.byAgent ? " by the agent" : ""} · generated in {secs(it.seconds)}</p>}
        {it?.note && <p className="agent-note">{it.note}</p>}
        {made && job?.error && !generating && <div className="error-box"><p className="error">The last generation stopped: {job.error}</p><p className="note">The video below is the previous version.</p></div>}
        {plan?.template === "everyday" && plan.hands === "photo" && !plan.photos.length && <p className="warn">Realistic hands are on, but no photos were made yet. Generate a new iteration to make them; until then the preview shows illustrated hands.</p>}
        {!!job?.log.length && <details className="log-box" open={generating}><summary>Agent log ({job.log.length})</summary>
          <ol className="log" aria-live="polite">{job.log.map((e, i) => <li key={i} className={e.kind}><b>{e.text}</b>{e.violations?.map((x, n) => <span key={n}>{x.message}</span>)}</li>)}</ol></details>}

        <div className="actions">
          <button className="action" disabled={working || !valid} onClick={() => renderAs("audit")}><span className="n">1</span><b>Design audit</b><span>Render the video and compare every key frame with your original files.</span></button>
          <button className="action" disabled={working || !valid} onClick={() => renderAs("export")}><span className="n">2</span><b>Render and export</b><span>Get the MP4, then publish it. Only a version that passes the audit can leave.</span></button>
        </div>

        {valid && <SharePanel p={p} plan={plan!} working={working} setProject={setProject} fail={fail} flush={flush} />}

        {latest && running(latest) && <Progress v={latest} />}
        {!working && pre && <p className="note ahead">{running(pre) ? `Rendering ahead in the background · ${pre.stage === "rendering" ? `${Math.round(pre.progress * 100)}%` : pre.stage === "checking" ? "checking" : "waiting"}. The audit and export will be ready sooner; editing starts it again.` : pre.stage === "done" ? "Rendered ahead: the design audit and export are ready." : null}</p>}
        {v && !running(v) && ((v.purpose === "export" || v.id === exporting) && cleared(v) ? <Publish p={p} v={v} setProject={setProject} fail={fail} /> : <Audit p={p} v={v} onApprove={() => api<ProjectView>(`/api/projects/${p.id}/versions/${v.id}/approve`, { method: "POST" }).then(setProject).catch(fail)} />)}
        {v && !running(v) && v.purpose !== "export" && v.id !== exporting && cleared(v) && <button className="btn" onClick={() => renderAs("export")}>Export this version</button>}
        {mine.length > 1 && <div className="tabs" aria-label="Versions">{mine.map((x) => <button key={x.id} aria-pressed={x.id === v?.id} onClick={() => setShown(x.id)}><i className={x.stage === "error" ? "fail" : x.report?.status ?? ""} />v{x.n}{x.simulate ? " test" : ""}</button>)}</div>}

        {valid && <SoundPanel p={p} plan={plan!} working={working} setProject={setProject} fail={fail} flush={flush} />}

        <section className="block">
          <h3>Ask for changes</h3>
          <textarea maxLength={500} value={ask} disabled={working} placeholder={p.agentReady ? "Make the hook more direct, and end on the price" : "The agent needs an API key on the server."} onChange={(e) => setAsk(e.target.value)} />
          <button className="btn black" disabled={working || !p.agentReady || !ask.trim()} onClick={again}>Generate a new iteration</button>
          {p.iterations.length > 1 && <div className="iterations"><span className="note">Iterations</span>{p.iterations.map((x) => <button key={x.n} className="chip" title={x.request ?? x.kind} onClick={() => edit({ ...x.plan, template: p.template })}>{x.n}</button>)}</div>}
        </section>

        {valid && <details className="block"><summary>Edit manually</summary><fieldset disabled={working}><Scenes plan={plan} assets={p.assets} edit={edit} onSelect={seek} /></fieldset></details>}
        {valid && <details className="block"><summary>Test the audit</summary>
          <p className="note">Damage a copy of one screen on purpose, the way an AI model might, and see whether the design audit catches it.</p>
          <div className="row nowrap"><select aria-label="Type of damage" value={sim} onChange={(e) => setSim(e.target.value)}><option value="price">Change a price</option><option value="button">Move a button</option><option value="colour">Change a button colour</option><option value="text">Garble some text</option></select>
            <button className="btn" disabled={working} onClick={() => renderAs("audit", sim)}>Simulate</button></div>
        </details>}
        <button className="btn link" onClick={() => go(`/p/${p.id}/references`)}>Back to references</button>
      </aside>
    </div>
  );
}
