import React, { useState } from "react";
import type { TemplateId } from "../plan";
import type { Home } from "../state";
import { TEMPLATES } from "../templates";
import { api, go, json } from "./api";
import { Preview } from "./Preview";

export function Templates({ home, fail }: { home: Home | null; fail: (e: unknown) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const start = async (template: TemplateId, sample: boolean) => {
    setBusy(template + sample);
    try { const { id } = await api<{ id: string }>("/api/projects", json("POST", { template, sample })); go(`/p/${id}/brief`); }
    catch (e) { fail(e); setBusy(null); }
  };
  return (
    <div className="page">
      <div className="intro"><p className="kicker">Step 1 of 5</p><h2>Choose a template</h2><p>Each one tells the story of your app in 15 to 20 seconds, in its own style. Play the previews, then pick one.</p></div>
      <div className="templates">
        {TEMPLATES.map((t) => {
          return (
            <article className="template" key={t.id}>
              <div className="preview"><Preview home={home} id={t.id} /></div>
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
      <p className="note center">Previews use Reloop, a fictional app, as a style reference only. Every generated video is built from scratch with your screens and must pass the design audit before export.</p>
    </div>
  );
}
