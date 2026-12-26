import { Player } from "@remotion/player";
import React, { useEffect, useState } from "react";
import { FPS, H, W, type TemplateId } from "../plan";
import type { Home } from "../state";
import { TEMPLATES } from "../templates";
import { totalFrames } from "../timeline";
import { Ad } from "../video/Ad";
import { api, go, json } from "./api";

export function Templates({ home, fail, reload }: { home: Home | null; fail: (e: unknown) => void; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  // The story preview's Gemini photos are made once on the server; check back until they are ready.
  const waiting = !!home?.photosReady && !home.photosError && !!home.sample && !home.sample.plans.everyday.photos.length;
  useEffect(() => { if (!waiting) return; const t = setInterval(reload, 5000); return () => clearInterval(t); }, [waiting, reload]);
  const start = async (template: TemplateId, sample: boolean) => {
    setBusy(template + sample);
    try { const { id } = await api<{ id: string }>("/api/projects", json("POST", { template, sample })); go(`/p/${id}/references`); }
    catch (e) { fail(e); setBusy(null); }
  };
  return (
    <div className="page">
      <div className="intro"><p className="kicker">Step 1 of 4</p><h2>Choose a template</h2><p>Each one tells the story of your app in 15 to 20 seconds, in its own style. Play the previews, then pick one.</p></div>
      <div className="templates">
        {TEMPLATES.map((t) => {
          const plan = home?.sample?.plans[t.id];
          const noPhotos = t.id === "everyday" && plan && !plan.photos.length;
          return (
            <article className="template" key={t.id}>
              <div className="preview">{noPhotos ? <div className="loading center">{home?.photosError ? `Gemini couldn't make the preview: ${home.photosError}` : home?.photosReady ? "Making a realistic preview with Gemini… about a minute" : "This format needs a Gemini API key on the server (GEMINI_API_KEY)."}</div> : plan && home?.sample ? <Player component={Ad} inputProps={{ plan, assets: home.sample.assets }} durationInFrames={totalFrames(plan)} fps={FPS} compositionWidth={W} compositionHeight={H}
                style={{ width: "100%", height: "100%" }} controls loop autoPlay initiallyMuted acknowledgeRemotionLicense /> : <div className="loading">Loading preview…</div>}</div>
              <div className="info">
                <h3>{t.name}</h3><p className="tagline">{t.tagline}</p><p>{t.description}</p>
                <ul>{t.style.map((s) => <li key={s}>{s}</li>)}</ul>
                <p className="note">Best for {t.bestFor.toLowerCase()}.</p>
                <div className="row">
                  <button className="btn go" disabled={!!busy} onClick={() => start(t.id, false)}>{busy === t.id + "false" ? "Opening…" : "Use this template"}</button>
                  <button className="btn" disabled={!!busy} onClick={() => start(t.id, true)}>{busy === t.id + "true" ? "Opening…" : "Try with sample app"}</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <p className="note center">Previews use Reloop, a fictional app. Your screens replace it in the next step. The story format\u2019s photos are made with Gemini and contain no app UI.</p>
    </div>
  );
}
