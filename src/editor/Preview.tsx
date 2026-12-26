/** A format's preview: the pre-rendered video when the server has one, so it plays at once; else the live player. */
import { Player } from "@remotion/player";
import React from "react";
import { FPS, H, W, type TemplateId } from "../plan";
import type { Home } from "../state";
import { totalFrames } from "../timeline";
import { Ad } from "../video/Ad";
import { Loader } from "./Mark";

export function Preview({ home, id, controls = true }: { home: Home | null; id: TemplateId; controls?: boolean }) {
  if (home?.previews.includes(id)) {
    return <video src={`/previews/${id}.mp4`} poster={`/previews/${id}.jpg`} autoPlay muted loop playsInline controls={controls} preload="auto" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />;
  }
  const plan = home?.sample?.plans[id];
  if (!home || !plan || !home.sample) return <Loader label="Loading preview…" />;
  // The story format is made of Gemini clips and photos; without them there is nothing honest to show.
  if (id === "everyday" && !plan.photos.length) return <div className="loading center">The preview for this format hasn't been made yet.</div>;
  return <Player component={Ad} inputProps={{ plan, assets: home.sample.assets, stock: home.stock }} durationInFrames={totalFrames(plan)} fps={FPS} compositionWidth={W} compositionHeight={H}
    style={{ width: "100%", height: "100%" }} controls={controls} loop autoPlay initiallyMuted acknowledgeRemotionLicense />;
}
