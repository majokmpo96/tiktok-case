/** Manual edits: hook, steps, reward and end card. */
import React, { useState } from "react";
import type { Asset, Plan, Step } from "../plan";
import { file } from "./api";

const Seconds: React.FC<{ value: number; min: number; max: number; on: (n: number) => void; label?: string }> = ({ value, min, max, on, label = "Duration" }) => (
  <label><span>{label} <small>{value.toFixed(1)}s</small></span><input type="range" min={min} max={max} step={0.1} value={value} onChange={(e) => on(Number(e.target.value))} /></label>
);

const Tapper: React.FC<{ asset: Asset; step: Step; set: (p: Partial<Step>) => void; zoom: boolean }> = ({ asset, step, set, zoom }) => {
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
        <p className="note">Click the screen to choose where the tap lands.</p>
        <button className="btn small" onClick={() => set({ tap: step.tap ? null : asset.suggestedTap ?? { x: 0.5, y: 0.5 } })}>{step.tap ? "Remove tap" : "Add tap"}</button>
        {zoom && <label>Motion<select value={step.motion} onChange={(e) => set({ motion: e.target.value as Step["motion"] })}><option value="zoom">Close-up on the tap</option><option value="still">Stay on full screen</option></select></label>}
      </div>
    </div>
  );
};

export function Scenes({ plan, assets, edit, onSelect }: { plan: Plan; assets: Record<string, Asset>; edit: (p: Plan) => void; onSelect: (key: string) => void }) {
  const [open, setOpen] = useState("hook");
  const patch = <K extends "hook" | "reward" | "cta">(k: K, v: Partial<Plan[K]>) => edit({ ...plan, [k]: { ...plan[k], ...v } });
  const setStep = (i: number, v: Partial<Step>) => edit({ ...plan, steps: plan.steps.map((s, n) => (n === i ? { ...s, ...v } : s)) });
  const move = (i: number, d: number) => { const s = [...plan.steps]; [s[i], s[i + d]] = [s[i + d], s[i]]; edit({ ...plan, steps: s }); };
  const limit = (s: Step) => { const d = assets[s.assetId]?.duration; return d == null ? 6 : Math.max(2.4, Math.min(6, Math.floor((d - s.trimStart) * 10) / 10)); };
  const select = (k: string) => { setOpen(k); onSelect(k); };
  const Head = ({ id, title, sum, time, img }: { id: string; title: string; sum: string; time?: number; img?: string }) => (
    <button aria-expanded={open === id} onClick={() => select(id)}>{img && <img src={img} alt="" />}<span className="txt"><b>{title}</b><span className="sum">{sum}</span></span>{time !== undefined && <span className="time">{time.toFixed(1)}s</span>}</button>
  );
  return (
    <div className="scenes">
      <div className={`scene ${open === "hook" ? "open" : ""}`}><Head id="hook" title="Hook" sum={plan.hook.text} time={plan.hook.duration} />
        {open === "hook" && <div className="body"><label>Opening line<textarea maxLength={80} value={plan.hook.text} onChange={(e) => patch("hook", { text: e.target.value })} /></label><Seconds value={plan.hook.duration} min={2} max={5} on={(duration) => patch("hook", { duration })} /></div>}
      </div>
      {plan.steps.map((s, i) => { const a = assets[s.assetId]; return a && (
        <div className={`scene ${open === s.id ? "open" : ""}`} key={s.id}><Head id={s.id} title={`Step ${i + 1}`} sum={s.caption} time={s.duration} img={file(a.thumb)} />
          {open === s.id && <div className="body">
            <label>Caption<input maxLength={60} value={s.caption} onChange={(e) => setStep(i, { caption: e.target.value })} /></label>
            <Tapper asset={a} step={s} set={(v) => setStep(i, v)} zoom={plan.template === "steps"} />
            <label>Screen<select value={s.assetId} onChange={(e) => { const n = assets[e.target.value]; setStep(i, { assetId: n.id, tap: n.suggestedTap, trimStart: 0, duration: Math.min(s.duration, n.duration ?? 6) }); }}>{Object.values(assets).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            {a.kind === "video" && <Seconds label="Start recording at" value={s.trimStart} min={0} max={Math.max(0, a.duration! - s.duration)} on={(trimStart) => setStep(i, { trimStart })} />}
            <Seconds value={s.duration} min={2.4} max={limit(s)} on={(duration) => setStep(i, { duration })} />
            <div className="row"><button className="btn small" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button><button className="btn small" disabled={i === plan.steps.length - 1} onClick={() => move(i, 1)}>Move down</button>
              <button className="btn small" disabled={plan.steps.length === 1} onClick={() => { edit({ ...plan, steps: plan.steps.filter((x) => x.id !== s.id) }); setOpen("hook"); }}>Remove step</button>
              <button className="btn small" disabled={plan.steps.length >= 5} onClick={() => { const id = "s" + Date.now(); edit({ ...plan, steps: [...plan.steps.slice(0, i + 1), { ...s, id, caption: "Describe this step" }, ...plan.steps.slice(i + 1)] }); setOpen(id); }}>Add step after</button></div>
          </div>}
        </div>); })}
      <div className={`scene ${open === "reward" ? "open" : ""}`}><Head id="reward" title="Reward" sum={plan.reward.text} time={plan.reward.duration} />
        {open === "reward" && <div className="body">
          <label>Reward line<input maxLength={30} value={plan.reward.text} onChange={(e) => patch("reward", { text: e.target.value })} /></label>
          <label>Supporting line<input maxLength={50} value={plan.reward.subtext} onChange={(e) => patch("reward", { subtext: e.target.value })} /></label>
          <div className="two"><label>Effect<select value={plan.reward.effect} onChange={(e) => patch("reward", { effect: e.target.value as Plan["reward"]["effect"] })}><option value="confetti">Confetti</option><option value="burst">Burst</option><option value="none">None</option></select></label>
            <label>Screen<select value={plan.reward.assetId ?? ""} onChange={(e) => patch("reward", { assetId: e.target.value || null })}><option value="">Hold last step</option>{Object.values(assets).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div>
          <Seconds value={plan.reward.duration} min={2} max={5} on={(duration) => patch("reward", { duration })} />
        </div>}
      </div>
      <div className={`scene ${open === "cta" ? "open" : ""}`}><Head id="cta" title="End card" sum={`${plan.cta.text} · ${plan.cta.button}`} time={plan.cta.duration} />
        {open === "cta" && <div className="body">
          <label>Closing line<input maxLength={60} value={plan.cta.text} onChange={(e) => patch("cta", { text: e.target.value })} /></label>
          <label>Button<input maxLength={24} value={plan.cta.button} onChange={(e) => patch("cta", { button: e.target.value })} /></label>
          <Seconds value={plan.cta.duration} min={2} max={5} on={(duration) => patch("cta", { duration })} />
        </div>}
      </div>
    </div>
  );
}
