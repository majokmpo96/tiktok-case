/** Step 2: the length and the main prompt, before any screens. The AI writes the video's copy from these and the screens. */
import React, { useState } from "react";
import type { ProjectView } from "../state";
import { template } from "../templates";
import { EFFECTS, EFFECT_NAMES, type Effect } from "../plan";
import { api, go, json } from "./api";

export const LENGTHS = [15, 18, 20] as const;
const EFFECT_HINT: Record<Effect, string> = {
  none: "Straight to the point",
  "millennial-pause": "A silent beat to camera before the hook",
  "genz-shake": "The creator props the phone up: it wobbles into place, then they talk",
};

export function Brief({ p, setProject, fail }: { p: ProjectView; setProject: (p: ProjectView) => void; fail: (e: unknown) => void }) {
  const [seconds, setSeconds] = useState(p.seconds ?? 18);
  const [brief, setBrief] = useState(p.brief ?? "");
  const [effect, setEffect] = useState<Effect>(p.effect ?? "none");
  const review = p.template === "in-use";
  const [saving, setSaving] = useState(false);
  const next = async () => {
    setSaving(true);
    try { setProject(await api(`/api/projects/${p.id}`, json("PATCH", review ? { seconds, brief, effect } : { seconds, brief }))); go(`/p/${p.id}/references`); }
    catch (e) { fail(e); setSaving(false); }
  };
  return (
    <div className="page narrow">
      <div className="intro"><p className="kicker">Step 2 of 5</p><h2>Length and prompt</h2>
        <p>Template: <b>{template(p.template).name}</b> · <a href="#/new">Change</a></p></div>

      <section className="block">
        <h3>How long should the video be?</h3>
        <div className="lengths" role="radiogroup" aria-label="Video length">
          {LENGTHS.map((s) => <button key={s} role="radio" aria-checked={seconds === s} className={`length ${seconds === s ? "on" : ""}`} onClick={() => setSeconds(s)}><b>{s}s</b><span>{s === 15 ? "Fast, one idea" : s === 18 ? "Balanced" : "Room for every step"}</span></button>)}
        </div>
      </section>

      {review && <section className="block">
        <h3>Creator effect <small>Optional</small></h3>
        <div className="lengths effects" role="radiogroup" aria-label="Creator effect">
          {EFFECTS.map((e) => <button key={e} role="radio" aria-checked={effect === e} className={`length ${effect === e ? "on" : ""}`} onClick={() => setEffect(e)}><b>{EFFECT_NAMES[e]}</b><span>{EFFECT_HINT[e]}</span></button>)}
        </div>
        <p className="note">Filmed into the creator's opening shot. Your app screens never move, so the design audit stays exact.</p>
      </section>}

      <section className="block">
        <h3>Prompt <small>Optional</small></h3>
        <textarea className="prompt" maxLength={2000} rows={6} value={brief} onChange={(e) => setBrief(e.target.value)}
          placeholder="What the app does, who it's for, the offer and the tone. For example: Reloop lets you sell clothes you never wear in under a minute. For students and young professionals. Zero selling fee. Playful, quick." />
        <p className="note">The AI writes the hook, captions, payoff and end card from this prompt and from the text on your screens. Prices and claims in the ad must appear here or on a screen; anything else is blocked.</p>
      </section>

      <div className="generate">
        <div><b>{seconds}-second video{review && effect !== "none" ? ` · ${EFFECT_NAMES[effect]}` : ""}</b><span>Next: add your app's screens and brand guidelines.</span></div>
        <button className="btn go big" disabled={saving} onClick={next}>{saving ? "Saving…" : "Continue"}</button>
      </div>
    </div>
  );
}
