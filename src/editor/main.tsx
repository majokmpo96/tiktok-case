import "./app.css";
import { Player, type PlayerRef } from "@remotion/player";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FPS, H, W, planSchema, totalSeconds, type Asset, type Plan, type Step } from "../plan";
import type { State, Version } from "../state";
import { scenes, stepBeats, totalFrames } from "../timeline";
import { Ad } from "../video/Ad";

const api = async (url: string, init?: RequestInit) => {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? "The server didn't respond.");
  return body;
};
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const file = (rel: string) => "/files/" + rel;
const busy = (v?: Version) => !!v && v.stage !== "done" && v.stage !== "error";

const Seconds: React.FC<{ value: number; min: number; max: number; on: (n: number) => void; label?: string }> = ({ value, min, max, on, label = "Duration" }) => (
  <label><span>{label} <small>{value.toFixed(1)}s</small></span><input type="range" min={min} max={max} step={0.1} value={value} onChange={(e) => on(Number(e.target.value))} /></label>
);

const Tapper: React.FC<{ asset: Asset; step: Step; set: (p: Partial<Step>) => void }> = ({ asset, step, set }) => {
  const at = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const c = (n: number) => Math.min(1, Math.max(0, n));
    set({ tap: { x: c((e.clientX - r.left) / r.width), y: c((e.clientY - r.top) / r.height) } });
  };
  return (
    <div className="tapper">
      <div className="screen" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); at(e); }} onPointerMove={(e) => e.buttons && at(e)}>
        <img src={file(asset.thumb)} alt={`Screen ${asset.name}`} />
        {step.tap && <span className="dot" style={{ left: `${step.tap.x * 100}%`, top: `${step.tap.y * 100}%` }} />}
      </div>
      <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
        <p className="note">Click the screen to choose where the finger taps.</p>
        <button className="btn small" onClick={() => set({ tap: step.tap ? null : asset.suggestedTap ?? { x: 0.5, y: 0.5 } })}>{step.tap ? "Remove tap" : "Add tap"}</button>
        <label>Motion<select value={step.motion} onChange={(e) => set({ motion: e.target.value as Step["motion"] })}><option value="zoom">Close-up on the tap</option><option value="still">Stay on full screen</option></select></label>
      </div>
    </div>
  );
};

const VERDICT = {
  pass: ["UI preserved", "Every checked frame matches your uploads."],
  review: ["Needs your eye", "No confirmed UI damage, but something should be checked by a person."],
  fail: ["UI altered", "The video doesn't match your uploads, so it can't be downloaded."],
} as const;

function Report({ v, onRestore, onApprove }: { v: Version; onRestore: () => void; onApprove: () => void }) {
  if (busy(v)) {
    const p = v.stage === "rendering" ? v.progress * 0.88 : v.stage === "checking" ? 0.92 : 0;
    return <div className="verdict busy" role="status"><h3>{v.stage === "checking" ? "Checking the video" : "Rendering"}</h3><p>{v.stage === "checking" ? "Comparing frames with your original uploads." : `Version ${v.n}, ${Math.round(v.progress * 100)}%`}</p><div className="bar"><div style={{ width: `${p * 100}%` }} /></div></div>;
  }
  if (v.stage === "error" || !v.report) return <div className="verdict fail"><h3>Render stopped</h3><p>{v.error}</p></div>;
  const r = v.report, [title, sub] = VERDICT[r.status];
  const open = !v.simulate && (r.status === "pass" || (r.status === "review" && v.approved));
  return (
    <>
      <div className={`verdict ${r.status}`}>
        <h3>{v.approved ? "Approved by you" : title}</h3><p>{sub}</p>
        {v.damaged && <p className="sim"><b>Simulated hallucination:</b> {v.damaged}. The QA wasn't told.</p>}
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        {open && <a className="btn black" href={`/api/versions/${v.id}/download`}>Download MP4</a>}
        {r.status === "review" && !v.simulate && !v.approved && <button className="btn black" onClick={onApprove}>Approve this version</button>}
        <button className="btn" onClick={onRestore}>Edit from this version</button>
      </div>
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
        <p className="note" style={{ marginTop: 8 }}>0 to 255, worst 12px tile. Review from 11, fail from 18.</p>
      </details>
    </>
  );
}

function App() {
  const [state, setState] = useState<State | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [open, setOpen] = useState("hook");
  const [shown, setShown] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [ask, setAsk] = useState("");
  const [sim, setSim] = useState("price");
  const player = useRef<PlayerRef>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const refresh = useCallback(async () => { const s: State = await api("/api/state"); setState(s); return s; }, []);
  useEffect(() => { refresh().then((s) => setPlan(s.plan)).catch(fail); }, [refresh]);
  const thinking = !!state?.agent?.running;
  const running = busy(state?.versions[0]) || thinking;
  const wasThinking = useRef(false);
  useEffect(() => { if (wasThinking.current && !thinking && state?.agent?.log.at(-1)?.kind === "done") { setPlan(state.plan); setAsk(""); } wasThinking.current = thinking; }, [thinking, state]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => refresh().catch(() => {}), 1000);
    return () => clearInterval(t);
  }, [running, refresh]);

  const edit = (next: Plan) => {
    setPlan(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => api("/api/plan", json("PUT", next)).then(() => setError(null)).catch(fail), 450);
  };
  const patch = <K extends "brand" | "hook" | "reward" | "cta">(k: K, v: Partial<Plan[K]>) => plan && edit({ ...plan, [k]: { ...plan[k], ...v } });
  const setStep = (i: number, v: Partial<Step>) => plan && edit({ ...plan, steps: plan.steps.map((s, n) => (n === i ? { ...s, ...v } : s)) });
  const move = (i: number, d: number) => { if (!plan) return; const s = [...plan.steps]; [s[i], s[i + d]] = [s[i + d], s[i]]; edit({ ...plan, steps: s }); };

  const accept = (r: { state: State; errors: string[] }) => { setState(r.state); setPlan(r.state.plan); if (r.errors.length) setError(r.errors.join(" ")); };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const f = new FormData(); [...files].forEach((x) => f.append("files", x));
    setUploading(true);
    try { accept(await api("/api/assets", { method: "POST", body: f })); } catch (e) { fail(e); } finally { setUploading(false); }
  };
  const sample = async () => { setUploading(true); try { accept(await api("/api/sample", { method: "POST" })); setOpen("hook"); } catch (e) { fail(e); } finally { setUploading(false); } };
  const render = async (simulate: string | null) => {
    if (!plan) return;
    try {
      clearTimeout(timer.current);
      await api("/api/plan", json("PUT", plan));
      const { id } = await api("/api/render", json("POST", { simulate }));
      setShown(id); setError(null); await refresh();
    } catch (e) { fail(e); }
  };

  const runAgent = async () => {
    if (!plan) return;
    try { clearTimeout(timer.current); await api("/api/plan", json("PUT", plan)); await api("/api/agent", json("POST", { request: ask })); setError(null); await refresh(); } catch (e) { fail(e); }
  };

  const assets = state?.assets ?? {};
  const valid = plan && planSchema.safeParse(plan).success && plan.steps.every((s) => assets[s.assetId]);
  const frames = valid ? totalFrames(plan) : 1;
  const inputProps = useMemo(() => ({ plan: plan!, assets: Object.fromEntries(Object.values(assets).map((a) => [a.id, { ...a, url: file(a.master) }])) }), [plan, assets]);
  const select = (key: string) => {
    setOpen(key);
    if (!valid) return;
    const s = scenes(plan).find((x) => (x.type === "step" ? x.step.id : x.type) === key);
    if (s) player.current?.seekTo(s.from + (s.type === "step" ? stepBeats(s.step).tap - 2 : Math.min(s.frames - 1, 40)));
  };
  const Scene = ({ id, title, sum, time, img }: { id: string; title: string; sum: string; time?: number; img?: string }) => (
    <button aria-expanded={open === id} onClick={() => select(id)}>{img && <img src={img} alt="" />}<span className="txt"><b>{title}</b><span className="sum" style={{ display: "block" }}>{sum}</span></span>{time !== undefined && <span className="time">{time.toFixed(1)}s</span>}</button>
  );
  const secs = plan ? totalSeconds(plan) : 0;
  const current = state?.versions.find((v) => v.id === shown) ?? state?.versions[0];
  const limit = (s: Step) => { const d = assets[s.assetId]?.duration; return d == null ? 6 : Math.max(2.4, Math.min(6, Math.floor((d - s.trimStart) * 10) / 10)); };

  return (
    <div className="app">
      <header>
        <h1>Locked UI</h1><p>App ads that keep the real interface. Independent concept, not a TikTok product.</p>
        <button className="btn dark" onClick={sample} disabled={uploading || running}>Load sample app</button>
        <button className="btn go" onClick={() => render(null)} disabled={!valid || running}>{running ? "Working…" : "Render and check"}</button>
      </header>

      <div className="col left">
        {plan && <section className="agent"><h2>Creative agent</h2>
          <label>Campaign brief<textarea maxLength={2000} value={plan.brief} disabled={thinking} placeholder="What the app does, who it's for, the offer" onChange={(e) => edit({ ...plan, brief: e.target.value })} /></label>
          <label>Change request <small>Optional</small><input maxLength={500} value={ask} disabled={thinking} placeholder="Make the hook more direct" onChange={(e) => setAsk(e.target.value)} /></label>
          <button className="btn black" onClick={runAgent} disabled={running || !state?.agentReady || !valid}>{thinking ? "Writing your ad…" : "Write the ad"}</button>
          {!state?.agentReady && <p className="note">Set ANTHROPIC_API_KEY on the server to turn the agent on. Everything else works without it.</p>}
          {!!state?.agent?.log.length && <ol className="log" aria-live="polite">{state.agent.log.map((e, i) => <li key={i} className={e.kind}><b>{e.text}</b>{e.violations?.map((v, n) => <span key={n}>{v.message}</span>)}</li>)}</ol>}
          <p className="note">The agent writes copy and picks taps. Code owns the screens, colours, timing and every claim check.</p>
        </section>}
        {plan && <fieldset disabled={thinking}>
          <div className={`scene ${open === "hook" ? "open" : ""}`}>{Scene({ id: "hook", title: "Hook", sum: plan.hook.text, time: plan.hook.duration })}
            {open === "hook" && <div className="body"><label>Opening line<textarea maxLength={80} value={plan.hook.text} onChange={(e) => patch("hook", { text: e.target.value })} /></label><Seconds value={plan.hook.duration} min={2} max={5} on={(duration) => patch("hook", { duration })} /></div>}
          </div>
          {plan.steps.map((s, i) => { const a = assets[s.assetId]; return a && (
            <div className={`scene ${open === s.id ? "open" : ""}`} key={s.id}>{Scene({ id: s.id, title: `Step ${i + 1}`, sum: s.caption, time: s.duration, img: file(a.thumb) })}
              {open === s.id && <div className="body">
                <label>Caption<input maxLength={60} value={s.caption} onChange={(e) => setStep(i, { caption: e.target.value })} /></label>
                <Tapper asset={a} step={s} set={(v) => setStep(i, v)} />
                <label>Screen<select value={s.assetId} onChange={(e) => { const n = assets[e.target.value]; setStep(i, { assetId: n.id, tap: n.suggestedTap, trimStart: 0, duration: Math.min(s.duration, n.duration ?? 6) }); }}>{Object.values(assets).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                {a.kind === "video" && <Seconds label="Start recording at" value={s.trimStart} min={0} max={Math.max(0, a.duration! - s.duration)} on={(trimStart) => setStep(i, { trimStart })} />}
                <Seconds value={s.duration} min={2.4} max={limit(s)} on={(duration) => setStep(i, { duration })} />
                {a.warnings.map((w) => <p className="warn" key={w}>{w}</p>)}
                <div className="row"><button className="btn small" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button><button className="btn small" disabled={i === plan.steps.length - 1} onClick={() => move(i, 1)}>Move down</button><button className="btn small" disabled={plan.steps.length === 1} onClick={() => { edit({ ...plan, steps: plan.steps.filter((x) => x.id !== s.id) }); setOpen("hook"); }}>Remove step</button></div>
              </div>}
            </div>); })}
          <div className={`scene ${open === "reward" ? "open" : ""}`}>{Scene({ id: "reward", title: "Reward", sum: plan.reward.text, time: plan.reward.duration })}
            {open === "reward" && <div className="body">
              <label>Reward line<input maxLength={30} value={plan.reward.text} onChange={(e) => patch("reward", { text: e.target.value })} /></label>
              <label>Supporting line<input maxLength={50} value={plan.reward.subtext} onChange={(e) => patch("reward", { subtext: e.target.value })} /></label>
              <div className="two"><label>Effect<select value={plan.reward.effect} onChange={(e) => patch("reward", { effect: e.target.value as Plan["reward"]["effect"] })}><option value="confetti">Confetti</option><option value="burst">Burst</option><option value="none">None</option></select></label>
                <label>Screen<select value={plan.reward.assetId ?? ""} onChange={(e) => patch("reward", { assetId: e.target.value || null })}><option value="">Hold last step</option>{Object.values(assets).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div>
              <p className="note">The effect plays behind the phone, so it never covers the interface.</p>
              <Seconds value={plan.reward.duration} min={2} max={5} on={(duration) => patch("reward", { duration })} />
            </div>}
          </div>
          <div className={`scene ${open === "cta" ? "open" : ""}`}>{Scene({ id: "cta", title: "End card", sum: `${plan.cta.text} · ${plan.cta.button}`, time: plan.cta.duration })}
            {open === "cta" && <div className="body">
              <label>Closing line<input maxLength={60} value={plan.cta.text} onChange={(e) => patch("cta", { text: e.target.value })} /></label>
              <div className="two"><label>Button<input maxLength={24} value={plan.cta.button} onChange={(e) => patch("cta", { button: e.target.value })} /></label><label>Button colour<input type="color" value={plan.cta.color} onChange={(e) => patch("cta", { color: e.target.value })} /></label></div>
              <Seconds value={plan.cta.duration} min={2} max={5} on={(duration) => patch("cta", { duration })} />
            </div>}
          </div>
          <div className={`scene ${open === "brand" ? "open" : ""}`}>{Scene({ id: "brand", title: "Brand", sum: plan.brand.name })}
            {open === "brand" && <div className="body">
              <label>App name<input maxLength={30} value={plan.brand.name} onChange={(e) => patch("brand", { name: e.target.value })} /></label>
              <div className="three">{(["primary", "ink", "stage"] as const).map((k) => <label key={k}>{{ primary: "Brand", ink: "Text panel", stage: "Backdrop" }[k]}<input type="color" value={plan.brand[k]} onChange={(e) => patch("brand", { [k]: e.target.value })} /></label>)}</div>
            </div>}
          </div>
        </fieldset>}
        <div className="screens">
          <h2>Screens</h2>
          <label className={`drop ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
            <b>{uploading ? "Reading your screens…" : "Add screenshots or recordings"}</b>PNG, JPG, WebP, MP4, MOV or WebM
            <input type="file" multiple accept="image/*,video/*" disabled={uploading} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
          </label>
          {plan && Object.keys(assets).length > 0 && <><p className="note">{plan.steps.length < 5 ? "Click a screen to add it as a step." : "Five steps is the maximum."}</p>
            <div className="tray">{Object.values(assets).map((a) => <button key={a.id} disabled={plan.steps.length >= 5} title={`Add ${a.name} as a step`} onClick={() => {
              if (plan.steps.length >= 5) return;
              const id = "s" + Date.now();
              edit({ ...plan, steps: [...plan.steps, { id, assetId: a.id, caption: "Describe this step", duration: Math.min(3.2, a.duration ?? 3.2), tap: a.suggestedTap, motion: "zoom", trimStart: 0 }] }); setOpen(id);
            }}><img src={file(a.thumb)} alt="" /><span>{a.name}</span></button>)}</div></>}
        </div>
      </div>

      <main className="stage">
        {valid ? <>
          <div className="fit"><div><Player ref={player} component={Ad} inputProps={inputProps} durationInFrames={frames} fps={FPS} compositionWidth={W} compositionHeight={H} style={{ width: "100%", height: "100%" }} controls loop initialFrame={40} acknowledgeRemotionLicense /></div></div>
          <p className={`meta ${secs < 15 || secs > 20 ? "off" : ""}`}>{secs.toFixed(1)}s{secs < 15 ? ", add time to reach 15s" : secs > 20 ? ", trim to 20s or less" : ", within 15 to 20s"}</p>
        </> : state && <div className="empty"><h2>Your UI goes in. The same UI comes out.</h2><p>Add three or four app screens to build a 15 to 20 second ad. Your pixels are never redrawn, and the finished video is checked against your originals.</p><button className="btn go" onClick={sample} disabled={uploading}>Load sample app</button></div>}
      </main>

      <div className="col right">
        <section aria-live="polite"><h2>Versions</h2>
          {state?.versions.length ? <>
            <div className="tabs">{state.versions.map((v) => <button key={v.id} aria-pressed={v.id === current?.id} onClick={() => setShown(v.id)}><i className={v.stage === "error" ? "fail" : v.report?.status ?? ""} />v{v.n}</button>)}</div>
            {current && <Report v={current} onRestore={() => { edit(current.plan); setOpen("hook"); }} onApprove={() => api(`/api/versions/${current.id}/approve`, { method: "POST" }).then(refresh).catch(fail)} />}
          </> : <p className="note">Render the ad to get an MP4 and a fidelity report. Each render is kept as a version.</p>}
        </section>
        {valid && <section><h2>Test the QA</h2><p className="note" style={{ marginBottom: 10 }}>Damage a copy of a screen on purpose, the way an AI model might, and see if the check catches it.</p>
          <div className="row" style={{ flexWrap: "nowrap" }}><select aria-label="Type of damage" value={sim} onChange={(e) => setSim(e.target.value)}><option value="price">Change a price</option><option value="button">Move a button</option><option value="colour">Change a button colour</option><option value="text">Garble some text</option></select><button className="btn" disabled={running} onClick={() => render(sim)}>Simulate</button></div>
        </section>}
      </div>
      {error && <div className="toast" role="alert"><span>{error}</span><button onClick={() => setError(null)}>Dismiss</button></div>}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
