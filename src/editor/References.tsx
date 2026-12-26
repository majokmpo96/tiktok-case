import React, { useState } from "react";
import { SKINS, TEMPLATE_IDS, type Plan, type Skin, type TemplateId } from "../plan";
import type { ProjectView } from "../state";
import { TEMPLATES, template } from "../templates";
import { api, go, json, mb } from "./api";

export const SPECS = {
  screenshots: ["PNG, JPG or WebP", "Up to 200 MB each", "Portrait 9:16 works best, for example 1170 × 2532 or 1080 × 1920", "At least 720 px wide, so text stays sharp"],
  recordings: ["MP4, MOV or WebM", "Up to 200 MB each", "At least 2.4 s long; only the first 60 s are used", "Record in SDR; HDR colours can shift"],
  upload: ["Up to 10 files at a time", "3 to 5 screens, in the order a person uses them"],
  guidelines: ["A link to a public page or PDF", "Or a file: PDF, PNG, JPG, WebP, TXT or MD, up to 20 MB"],
  output: ["MP4, 1080 × 1920, 30 fps", "15 to 20 seconds"],
};

type Props = { p: ProjectView; plan: Plan | null; edit: (plan: Plan) => void; setProject: (p: ProjectView) => void; fail: (e: unknown) => void; flush: () => Promise<void> };

export function References({ p, plan, edit, setProject, fail, flush }: Props) {
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState("");
  const [reading, setReading] = useState(false);
  const [starting, setStarting] = useState(false);
  const assets = Object.values(p.assets);
  const g = p.guidelines;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const f = new FormData(); [...files].forEach((x) => f.append("files", x));
    setUploading(true);
    try { const r = await api<{ project: ProjectView; errors: string[] }>(`/api/projects/${p.id}/assets`, { method: "POST", body: f }); setProject(r.project); if (r.errors.length) fail(new Error(r.errors.join(" "))); }
    catch (e) { fail(e); } finally { setUploading(false); }
  };
  const guide = async (body: () => Promise<ProjectView>) => { setReading(true); try { setProject(await body()); setLink(""); } catch (e) { fail(e); } finally { setReading(false); } };
  const guideFile = (files: FileList | null) => {
    const x = files?.[0]; if (!x) return;
    const f = new FormData(); f.append("file", x);
    guide(() => api(`/api/projects/${p.id}/guidelines`, { method: "POST", body: f }));
  };
  const patch = <K extends "brand" | "cta">(k: K, v: Partial<Plan[K]>) => plan && edit({ ...plan, [k]: { ...plan[k], ...v } });
  const setTemplate = async (t: TemplateId) => { try { await flush(); setProject(await api(`/api/projects/${p.id}`, json("PATCH", { template: t }))); } catch (e) { fail(e); } };
  const generate = async () => {
    setStarting(true);
    try { await flush(); await api(`/api/projects/${p.id}/generate`, json("POST", {})); go(`/p/${p.id}/review`); }
    catch (e) { fail(e); setStarting(false); }
  };

  return (
    <div className="page narrow">
      <div className="intro"><p className="kicker">Step 2 of 4</p><h2>Add your references</h2>
        <p>Template: <b>{template(p.template).name}</b>{" "}
          <select aria-label="Change template" value={p.template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>{TEMPLATE_IDS.map((t) => <option key={t} value={t}>{TEMPLATES.find((x) => x.id === t)!.name}</option>)}</select></p>
      </div>

      <section className="specs" aria-label="File requirements">
        {([["Screenshots", SPECS.screenshots], ["Screen recordings", SPECS.recordings], ["Each upload", SPECS.upload], ["Brand guidelines", SPECS.guidelines], ["Your video", SPECS.output]] as const).map(([h, list]) => (
          <div key={h}><h4>{h}</h4><ul>{list.map((x) => <li key={x}>{x}</li>)}</ul></div>
        ))}
      </section>

      <section className="block">
        <h3>App screens and recordings</h3>
        <label className={`drop ${over ? "over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
          <b>{uploading ? "Reading your screens…" : "Drop files here or click to choose"}</b>PNG, JPG, WebP, MP4, MOV or WebM · up to 200 MB each · up to 10 at a time
          <input type="file" multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm" disabled={uploading} onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        </label>
        {assets.length > 0 && <ul className="files">{assets.map((a) => (
          <li key={a.id}>
            <img src={`/files/${a.thumb}`} alt="" />
            <div><b>{a.name}</b>
              <span>{a.kind === "video" ? "Recording" : "Screenshot"} · {a.width} × {a.height}{a.duration != null ? ` · ${a.duration.toFixed(1)}s` : ""}{a.bytes ? ` · ${mb(a.bytes)}` : ""}</span>
              {a.warnings.map((w) => <span className="warn" key={w}>{w}</span>)}
            </div>
            <button className="btn small" onClick={() => api<ProjectView>(`/api/projects/${p.id}/assets/${a.id}`, { method: "DELETE" }).then(setProject).catch(fail)}>Remove</button>
          </li>))}</ul>}
      </section>

      <section className="block">
        <h3>Brand guidelines <small>Optional</small></h3>
        {g ? <div className="guide">
          <div><b>{g.name}</b><span>{g.source === "link" ? "Link" : "File"} · {g.kind.toUpperCase()}{g.text ? ` · ${g.text.length.toLocaleString("en-US")} characters read` : ""}</span>
            {g.colors.length > 0 && <div className="swatches" aria-label="Colours found">{g.colors.map((c) => <span key={c} title={c} style={{ background: c }} />)}</div>}
            {g.fonts.length > 0 && <span>Fonts: {g.fonts.join(", ")}</span>}
          </div>
          <button className="btn small" onClick={() => api<ProjectView>(`/api/projects/${p.id}/guidelines`, { method: "DELETE" }).then(setProject).catch(fail)}>Remove</button>
        </div> : <div className="two">
          <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); guide(() => api(`/api/projects/${p.id}/guidelines/link`, json("POST", { url: link }))); }}>
            <input type="url" required placeholder="https://brand.yourapp.com" aria-label="Link to brand guidelines" value={link} onChange={(e) => setLink(e.target.value)} disabled={reading} />
            <button className="btn" disabled={reading || !link}>{reading ? "Reading…" : "Add link"}</button>
          </form>
          <label className="btn file">{reading ? "Reading…" : "Upload a file"}<input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md" disabled={reading} onChange={(e) => { guideFile(e.target.files); e.target.value = ""; }} /></label>
        </div>}
        <p className="note">The agent reads them for tone and voice. Colours found here show up as suggestions in the colour pickers below.</p>
      </section>

      {plan && <section className="block">
        <h3>Brand and brief</h3>
        <label>App name<input maxLength={30} value={plan.brand.name} onChange={(e) => patch("brand", { name: e.target.value })} /></label>
        <label>Campaign brief<textarea maxLength={2000} value={plan.brief} placeholder="What the app does, who it's for and the offer. Prices and claims in the ad must appear here or on a screen." onChange={(e) => edit({ ...plan, brief: e.target.value })} /></label>
        <datalist id="guide-colors">{g?.colors.map((c) => <option key={c} value={c.toLowerCase()} />)}</datalist>
        <div className="four">
          {(["primary", "ink", "stage"] as const).map((k) => <label key={k}>{{ primary: "Brand colour", ink: "Text panel", stage: "Backdrop" }[k]}<input type="color" list="guide-colors" value={plan.brand[k]} onChange={(e) => patch("brand", { [k]: e.target.value })} /></label>)}
          <label>Button<input type="color" list="guide-colors" value={plan.cta.color} onChange={(e) => patch("cta", { color: e.target.value })} /></label>
        </div>
        {p.template === "everyday" && <>
          <fieldset className="skins"><legend>Hands</legend>
            <label className="skin"><input type="radio" name="hands" checked={plan.hands === "photo"} disabled={!p.photosReady} onChange={() => edit({ ...plan, hands: "photo" })} />Realistic photos (Gemini)</label>
            <label className="skin"><input type="radio" name="hands" checked={plan.hands === "illustrated"} onChange={() => edit({ ...plan, hands: "illustrated" })} />Illustrated</label>
          </fieldset>
          <fieldset className="skins"><legend>Skin tone</legend>
            {(Object.keys(SKINS) as Skin[]).map((s) => <label key={s} className="skin"><input type="radio" name="skin" checked={plan.skin === s} onChange={() => edit({ ...plan, skin: s })} /><span style={{ background: SKINS[s][0] }} />{s[0].toUpperCase() + s.slice(1)}</label>)}
          </fieldset>
          <p className="note">{p.photosReady
            ? "Gemini makes a photo of hands holding a phone with a blank green screen for each moment. Your real screens are placed on that green screen by code: Gemini never draws your app."
            : "Realistic photos need a Gemini API key on the server (GEMINI_API_KEY)."}</p>
        </>}
      </section>}

      <div className="generate">
        <div><b>{assets.length ? `${assets.length} ${assets.length === 1 ? "file" : "files"} ready` : "Add at least one screen"}</b>
          <span>{p.agentReady ? `The agent writes the hook, captions, taps and end card${p.template === "everyday" && plan?.hands === "photo" ? ", then Gemini makes the photos" : ""}. Takes about a minute.` : "The agent is off: no API key on the server. Generate fills the template with placeholder copy."}</span></div>
        <button className="btn go big" disabled={!assets.length || starting || uploading} onClick={generate}>{starting ? "Starting…" : "Generate video"}</button>
      </div>
    </div>
  );
}
