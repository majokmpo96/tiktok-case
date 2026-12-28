/** The landing page: what the tool does, the three formats, how it works and recent videos. */
import React, { useRef, useState } from "react";
import type { Home as HomeData } from "../state";
import { TEMPLATES, template } from "../templates";
import { go, secs, when } from "./api";

const STEPS = [
  ["Choose a format", "How-to tutorial, creator review or problem-to-solution story."],
  ["Add your screens", "Screenshots or screen recordings, plus your brand guidelines."],
  ["Generate", "An agent writes the hook, captions, taps and end card in about a minute."],
  ["Audit and publish", "Every frame is checked against your files before the MP4 can leave."],
];
const PROMISES = [
  ["Your UI, untouched", "Screens are only moved and scaled, never redrawn. No AI model ever paints your interface."],
  ["A design audit on every video", "The finished MP4 is compared with your original files, tile by tile. A changed price, button or colour blocks the export."],
  ["Copy that can't invent", "Prices and claims must appear in your brief or on your screens, so the agent can't make them up."],
];

export function Home({ home }: { home: HomeData | null }) {
  const recent = home?.projects.slice(0, 4) ?? [];
  const heroVideo = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);
  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    const v = heroVideo.current;
    if (v) { v.muted = next; if (!next) v.play().catch(() => {}); }
  };
  return (
    <div className="home">
      <section className="hero">
        <div className="copy">
          <p className="kicker">Creative Studio for Apps</p>
          <h2>Turn your app screens into short-form video ads.</h2>
          <p className="lede">Upload screenshots or recordings and pick a format. An agent writes the ad, your interface stays exactly as you designed it, and every video passes a design audit before it can be published.</p>
          <div className="row">
            <button className="btn go big" onClick={() => go("/new")}>Create a video</button>
          </div>
          <p className="note">15 to 20 seconds · 1080 × 1920 · ready for vertical feeds</p>
        </div>
        <div className="hero-phone">
          <video ref={heroVideo} src="/previews/home.mp4" poster="/previews/home.jpg" autoPlay muted={muted} loop playsInline preload="auto" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          <button type="button" className="sound-toggle" onClick={toggleSound} aria-label={muted ? "Unmute video" : "Mute video"}>
            {muted ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
            )}
            <span>{muted ? "Sound on" : "Sound off"}</span>
          </button>
        </div>
      </section>

      <section className="band">
        <h3>Three formats that work in the feed</h3>
        <div className="formats">
          {TEMPLATES.map((t, i) => (
            <button key={t.id} className="format" onClick={() => go("/new")}>
              <span className="num">{i + 1}</span><b>{t.name}</b><span className="tag">{t.tagline}</span><span>{t.description}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="band">
        <h3>How it works</h3>
        <ol className="how">{STEPS.map(([h, d], i) => <li key={h}><span className="num">{i + 1}</span><b>{h}</b><span>{d}</span></li>)}</ol>
      </section>

      <section className="band dark">
        <h3>Built so the app is never misrepresented</h3>
        <div className="promises">{PROMISES.map(([h, d]) => <div key={h}><b>{h}</b><span>{d}</span></div>)}</div>
      </section>

      {recent.length > 0 && <section className="band">
        <div className="row spread"><h3>Recent videos</h3><button className="btn link" onClick={() => go("/history")}>See all</button></div>
        <div className="recent">{recent.map((p) => (
          <button key={p.id} className="card" onClick={() => go(`/history/${p.id}`)}>
            {p.thumb ? <img src={p.thumb} alt="" /> : <span className="ph" />}
            <div><b>{p.name}</b><span>{template(p.template).name} · {p.videoSeconds ? `${p.videoSeconds.toFixed(1)}s` : "draft"}</span><span>{when(p.updatedAt)} · made in {secs(p.generateSeconds + p.renderSeconds)}</span></div>
          </button>
        ))}</div>
      </section>}
    </div>
  );
}
