import "./app.css";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Plan } from "../plan";
import type { Home, ProjectView } from "../state";
import { Detail, History } from "./History";
import { Home as HomePage } from "./Home";
import { Brief } from "./Brief";
import { Loader, Mark } from "./Mark";
import { References } from "./References";
import { Review } from "./Review";
import { SharePage } from "./Share";
import { Templates } from "./Templates";
import { api, go, json, onBeforeReload } from "./api";

const useRoute = () => {
  const [hash, setHash] = useState(location.hash.slice(1) || "/");
  useEffect(() => { const on = () => setHash(location.hash.slice(1) || "/"); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  // The page knows the header's real height, so the review's video column fills exactly the space below it.
  useEffect(() => {
    const h = document.querySelector("header"); if (!h) return;
    const set = () => document.documentElement.style.setProperty("--head", `${h.getBoundingClientRect().height}px`);
    const o = new ResizeObserver(set); o.observe(h); set(); return () => o.disconnect();
  }, [hash]);
  // A new step starts at the top, not where the last one was scrolled to (most noticeable on phones).
  const viewKey = hash.split("/").filter(Boolean).slice(0, 3).join("/");
  useEffect(() => { scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }); }, [viewKey]);
  return hash.split("/").filter(Boolean);
};

function ProjectPage({ id, page, fail }: { id: string; page: string; fail: (e: unknown) => void }) {
  const [p, setP] = useState<ProjectView | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<Plan | null>(null);
  const setProject = useCallback((x: ProjectView) => { setP(x); if (!pending.current) setPlan(x.plan); }, []);
  const refresh = useCallback(async () => setProject(await api<ProjectView>(`/api/projects/${id}`)), [id, setProject]);
  useEffect(() => { setP(null); refresh().catch(fail); }, [refresh, fail]);
  const working = !!p && ((p.job && !p.job.finishedAt) || p.versions.some((v) => v.stage !== "done" && v.stage !== "error"));
  useEffect(() => { if (!working) return; const t = setInterval(() => refresh().catch(() => {}), 1000); return () => clearInterval(t); }, [working, refresh]);
  // When the agent finishes, show its plan.
  const was = useRef(false);
  useEffect(() => { if (was.current && p && !(p.job && !p.job.finishedAt)) setPlan(p.plan); was.current = !!(p?.job && !p.job.finishedAt); }, [p]);

  useEffect(() => onBeforeReload(() => flushRef.current()), []);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const next = pending.current; pending.current = null;
    if (next) await api(`/api/projects/${id}/plan`, json("PUT", next));
  }, [id]);
  flushRef.current = flush;
  const edit = (next: Plan) => {
    setPlan(next); pending.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush().catch(fail), 450);
  };
  if (!p) return <Loader label="Opening your video…" />;
  if (page === "brief") return <Brief p={p} setProject={setProject} fail={fail} />;
  if (page === "references") return <References p={p} plan={plan} edit={edit} setProject={setProject} fail={fail} flush={flush} />;
  return <Review p={p} plan={plan} edit={edit} setProject={setProject} fail={fail} flush={flush} refresh={refresh} />;
}

function App() {
  const route = useRoute();
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => {
    // The server restarted without saved storage, so the video is gone: start over instead of failing on every click.
    if (e instanceof Error && (e as Error & { gone?: boolean }).gone) {
      setError("This video is no longer on the server: it restarted and cleared its videos. Pick a template to start again.");
      go("/new"); return;
    }
    setError(e instanceof Error ? e.message : String(e));
  }, []);
  const loadHome = useCallback(() => api<Home>("/api/home").then(setHome).catch(fail), [fail]);
  // The opening animation stays at least a moment, then fades once the first data is in.
  useEffect(() => {
    const el = document.getElementById("splash"); if (!el) return;
    const t = setTimeout(() => { el.classList.add("gone"); setTimeout(() => el.remove(), 600); }, home || error ? Math.max(0, 1300 - performance.now()) : 6000);
    return () => clearTimeout(t);
  }, [home, error]);
  useEffect(() => { loadHome(); }, [route[0], route[1], route[2], loadHome]);
  const [section, id, sub] = route;
  const finished = !!home?.projects.some((p) => p.status === "exported" || p.status === "published");
  const steps = [["new", "Template"], ["brief", "Prompt"], ["references", "References"], ["generate", "Generate"], ["review", "Review"]];
  const at = section === "new" ? 0 : section === "p" ? (sub === "brief" ? 1 : sub === "references" ? 2 : 4) : -1;
  return (
    <div className="shell">
      <header>
        <h1><a href="#/" aria-label="Creative Studio for Apps, home"><Mark />Creative Studio <span>for Apps</span></a></h1>
        {at >= 0 && <ol className="stepper" aria-label="Progress">{steps.map(([k, label], i) => <li key={k} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>{i + 1}. {label}</li>)}</ol>}
        <nav>
          {/* Offered once a video is finished, to start the next one. */}
          {finished && section !== "new" && section !== undefined && <button className="btn go" onClick={() => go("/new")}>New video</button>}
          {/* Inside the studio only, not on the home page. */}
          {section !== undefined && <button className={`btn ${section === "history" ? "light" : "dark"}`} onClick={() => go("/history")}>History</button>}
        </nav>
      </header>
      {/* Each view slides in when the route changes. */}
      <div className="content view" key={route.slice(0, 3).join("/")}>
        {section === "p" && id ? <ProjectPage key={id} id={id} page={sub ?? "review"} fail={fail} />
          : section === "history" && id ? <DetailPage id={id} fail={fail} />
          : section === "history" ? <History home={home} setIntegration={(integration) => setHome((h) => h && { ...h, integration })} onDeleted={(id) => setHome((h) => h && { ...h, projects: h.projects.filter((x) => x.id !== id) })} fail={fail} />
          : section === "new" ? <Templates home={home} fail={fail} />
          : <HomePage home={home} />}
      </div>
      <footer>Independent concept, not a TikTok product. App UI is never redrawn: every video is checked against your original files.</footer>
      {error && <div className="toast" role="alert"><span>{error}</span><button onClick={() => setError(null)}>Dismiss</button></div>}
    </div>
  );
}

function DetailPage({ id, fail }: { id: string; fail: (e: unknown) => void }) {
  const [p, setP] = useState<ProjectView | null>(null);
  useEffect(() => { api<ProjectView>(`/api/projects/${id}`).then(setP).catch(fail); }, [id, fail]);
  return p ? <Detail p={p} fail={fail} setProject={setP} /> : <Loader />;
}

const shared = /^\/s\/([\w-]{24})\/?$/.exec(location.pathname);
createRoot(document.getElementById("root")!).render(shared ? <SharePage token={shared[1]} /> : <App />);
