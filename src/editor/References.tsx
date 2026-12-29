import React, { useState } from "react";
import { EFFECT_NAMES, SKINS, TEMPLATE_IDS, type Plan, type Skin, type TemplateId } from "../plan";
import type { ProjectView } from "../state";
import { TEMPLATES, template } from "../templates";
import { api, file, go, json, mb } from "./api";

export const SPECS = {
  screenshots: ["PNG, JPG or WebP", "Up to 200 MB each", "Portrait 9:16 works best, for example 1170 × 2532 or 1080 × 1920", "At least 720 px wide, so text stays sharp"],
  recordings: ["MP4, MOV or WebM", "Up to 200 MB each", "At least 2.4 s long; only the first 60 s are used", "Record in SDR; HDR colours can shift"],
  upload: ["Up to 10 files at a time", "3 to 5 screens, in the order a person uses them"],
  guidelines: ["A link to a public page or PDF", "Or a file: PDF, PNG, JPG, WebP, TXT or MD, up to 20 MB"],
  output: ["MP4, 1080 × 1920, 30 fps", "15 to 20 seconds"],
};

type Props = { p: ProjectView; plan: Plan | null; edit: (plan: Plan) => void; setProject: (p: ProjectView) => void; fail: (e: unknown) => void; flush: () => Promise<void> };

export function References({ p, plan, edit, setProject, fail, flush }: Props) {
  // formats-close: the "Check allowed formats" popover closes with Esc or a click elsewhere.
  React.useEffect(() => {
    const shut = (e: Event) => document.querySelectorAll<HTMLDetailsElement>("details.formats[open]").forEach((d) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) d.open = false;
    });
    addEventListener("keydown", shut); addEventListener("click", shut);
    return () => { removeEventListener("keydown", shut); removeEventListener("click", shut); };
  }, []);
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
  const [logoBusy, setLogoBusy] = useState(false);
  const logoFile = async (files: FileList | null) => {
    const f0 = files?.[0]; if (!f0) return;
    const f = new FormData(); f.append("file", f0);
    setLogoBusy(true);
    try { await flush(); setProject(await api<ProjectView>(`/api/projects/${p.id}/logo`, { method: "POST", body: f })); } catch (e) { fail(e); } finally { setLogoBusy(false); }
  };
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
      <div className="intro"><p className="kicker">Step 3 of 5</p><h2>Add your references</h2>
        <p>Template: <b>{template(p.template).name}</b>{" "}
          <select aria-label="Change template" value={p.template} onChange={(e) => setTemplate(e.target.value as TemplateId)}>{TEMPLATE_IDS.map((t) => <option key={t} value={t}>{TEMPLATES.find((x) => x.id === t)!.name}</option>)}</select></p>
      </div>

      <section className="block">
        <div className="block-head">
          <h3>App screens and recordings</h3>
          <details className="formats">
            <summary>Check allowed formats</summary>
            <section className="specs" aria-label="File requirements">
              {([["Screenshots", SPECS.screenshots], ["Screen recordings", SPECS.recordings], ["Each upload", SPECS.upload], ["Brand guidelines", SPECS.guidelines], ["Your video", SPECS.output]] as const).map(([h, list]) => (
                <div key={h}><h4>{h}</h4><ul>{list.map((x) => <li key={x}>{x}</li>)}</ul></div>
              ))}
            </section>
          </details>
        </div>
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
        <h3>Logo <small>Optional</small></h3>
        {plan?.brand.logo?.source === "upload" ? <div className="guide">
          <div className="logo-row"><img className="logo-thumb" src={file(plan.brand.logo.file)} alt="Your logo" />
            <div><b>Your logo</b><span>Placed on the end card exactly as uploaded, and checked by the audit.</span></div></div>
          <button className="btn small" onClick={() => api<ProjectView>(`/api/projects/${p.id}/logo`, { method: "DELETE" }).then(setProject).catch(fail)}>Remove</button>
        </div> : <div className="guide">
          <div className="logo-row">{plan?.brand.logo && <img className="logo-thumb" src={file(plan.brand.logo.file)} alt="Logo found on your screens" />}
          <div><b>{plan?.brand.logo ? "Found on your screens" : "No logo uploaded"}</b>
            <span>{plan?.brand.logo ? `Cropped from “${plan.brand.logo.from ?? "a screen"}”. Upload your logo to use the exact file instead.` : "Without one, Generate looks for your app's name on your screens and uses it as it appears there; if it isn't found, the end card writes the name."}</span></div></div>
          <label className="btn small file">{logoBusy ? "Uploading…" : "Upload logo"}<input type="file" accept=".png,.svg,.jpg,.jpeg,.webp" disabled={logoBusy} onChange={(e) => { logoFile(e.target.files); e.target.value = ""; }} /></label>
        </div>}
        <p className="note">PNG or SVG with a transparent background works best. It's never redrawn or recoloured.</p>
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
        <p className="note">The AI reads them for tone and voice. Their colours join the palette below.</p>
      </section>

      <section className="block">
        <h3>Your prompt</h3>
        <p>{p.brief ? <q>{p.brief}</q> : <span className="note">No prompt: the AI writes from your screens alone.</span>} · {p.seconds ?? 18}-second video{p.template === "in-use" && p.effect && p.effect !== "none" ? ` · ${EFFECT_NAMES[p.effect]}` : ""} · <a href={`#/p/${p.id}/brief`}>Edit</a></p>
      </section>

      {plan && <section className="block">
        <h3>Colours</h3>
        {p.palette?.length ? <>
          <div className="palette">{([["Brand", "primary"], ["Text panel", "ink"], ["Backdrop", "stage"], ["Button", "cta"]] as const).map(([label, k]) => {
            const cur = k === "cta" ? plan.cta.color : plan.brand[k];
            return <fieldset key={k}><legend>{label}</legend>
              {p.palette!.map((c) => <label key={c} className={`sw ${cur.toUpperCase() === c ? "on" : ""}`} title={c} style={{ background: c }}>
                <input type="radio" name={k} aria-label={`${label} ${c}`} checked={cur.toUpperCase() === c} onChange={() => k === "cta" ? patch("cta", { color: c }) : patch("brand", { [k]: c })} /></label>)}
            </fieldset>;
          })}</div>
          <p className="note">Read from your screens{g?.colors.length ? " and brand guidelines" : ""} and assigned by code. The video can use only these colours: pick another one for any role.</p>
        </> : <p className="note">Add a screen to read its colours.</p>}
        {p.template === "everyday" && <>
          <fieldset className="skins"><legend>Skin tone</legend>
            {(Object.keys(SKINS) as Skin[]).map((s) => <label key={s} className="skin"><input type="radio" name="skin" checked={plan.skin === s} onChange={() => edit({ ...plan, skin: s })} /><span style={{ background: SKINS[s][0] }} />{s[0].toUpperCase() + s.slice(1)}</label>)}
          </fieldset>
          <p className="note">{p.photosReady
            ? "The hands and phone are always the same real photo, chosen by skin tone. Gemini only changes the background to your app's world, and films the problem scenes. Your real screens are placed on the phone's green screen by code: Gemini never draws your app. No faces."
            : "This format needs a Gemini API key on the server (GEMINI_API_KEY) for its photos."}</p>
        </>}
      </section>}

      <div className="generate">
        <div><b>{assets.length ? `${assets.length} ${assets.length === 1 ? "file" : "files"} ready` : "Add at least one screen"}</b>
          <span>{p.agentReady ? `The agent writes the hook, captions, taps and end card${p.template === "everyday" && plan?.hands === "photo" ? ", then Veo films the opening scenes and Gemini makes the photos. Takes two to four minutes." : ". Takes about a minute."}` : "The agent is off: no API key on the server. Generate fills the template with placeholder copy."}</span></div>
        <button className="btn go big" disabled={!assets.length || starting || uploading} onClick={generate}>{starting ? "Starting…" : "Generate video"}</button>
      </div>
    </div>
  );
}
