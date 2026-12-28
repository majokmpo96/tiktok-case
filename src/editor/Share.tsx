/** The page a preview link opens: the video in the browser, with no editor and no password. */
import { Player } from "@remotion/player";
import React, { useEffect, useState } from "react";
import { FPS, H, W, totalSeconds } from "../plan";
import type { Shared } from "../state";
import { totalFrames } from "../timeline";
import { Ad } from "../video/Ad";
import { Loader } from "./Mark";

export function SharePage({ token }: { token: string }) {
  const [d, setD] = useState<Shared | "missing" | null>(null);
  useEffect(() => {
    fetch(`/api/share/${encodeURIComponent(token)}`).then((r) => (r.ok ? r.json() : "missing")).then(setD).catch(() => setD("missing"));
  }, [token]);
  useEffect(() => { if (d && d !== "missing") document.title = `${d.plan.brand.name} · video preview`; }, [d]);
  // The editor's opening screen goes as soon as there is something to show.
  useEffect(() => { if (!d) return; const el = document.getElementById("splash"); if (!el) return; el.classList.add("gone"); const t = setTimeout(() => el.remove(), 600); return () => clearTimeout(t); }, [d]);
  if (!d) return <main className="share"><Loader label="Loading the video…" /></main>;
  if (d === "missing") return <main className="share"><div className="share-info"><h1>This link isn’t active</h1><p>Sharing was stopped, or the video is no longer on the server. Ask for a new link.</p></div></main>;
  return <main className="share">
    <div className="share-video">
      <Player component={Ad} inputProps={{ plan: d.plan, assets: d.assets, stock: d.stock, files: `/s/${token}/files/` }} durationInFrames={totalFrames(d.plan)} fps={FPS}
        compositionWidth={W} compositionHeight={H} style={{ width: "100%", height: "100%" }} controls loop clickToPlay acknowledgeRemotionLicense />
    </div>
    <div className="share-info">
      <p className="kicker">Video preview for approval</p>
      <h1>{d.plan.brand.name}</h1>
      <p>{d.name} · {totalSeconds(d.plan).toFixed(1)} s · shared {new Date(d.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</p>
      <p className="note">Press play to watch with sound. This preview plays in your browser; the final MP4 is rendered and checked against the original app screens before it is published.</p>
      <p className="note">Independent concept, not a TikTok product.</p>
    </div>
  </main>;
}
