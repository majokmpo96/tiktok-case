import React, { useEffect, useState } from "react";

/** The editor build running in this tab: the hashed name of its own script. */
const mine = (() => { try { return new URL((document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null)?.src ?? "").pathname; } catch { return ""; } })();
let beforeReload: () => Promise<void> = async () => {};
/** Saves pending edits before the tab reloads into a newer editor. */
export const onBeforeReload = (f: () => Promise<void>) => { beforeReload = f; };
let reloading = false;
/** After a deploy, an open tab still runs the old editor, which can't read plans the new server writes: it reloads, once per build. */
function checkBuild(r: Response) {
  const theirs = r.headers.get("x-editor-build");
  if (!mine || !theirs || theirs === mine || reloading || sessionStorage.getItem("reloadedFor") === theirs) return;
  reloading = true; sessionStorage.setItem("reloadedFor", theirs);
  beforeReload().catch(() => {}).finally(() => location.reload());
}

export const api = async <T = any,>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init);
  checkBuild(r);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error ?? "The server didn't respond."), { gone: !!body.gone });
  return body;
};
export const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const file = (rel: string) => "/files/" + rel;
export const go = (hash: string) => { location.hash = hash; };

/** 75 → "1:15". */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const secs = (s: number | null | undefined) => (s == null ? "–" : s < 60 ? `${s.toFixed(0)}s` : `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`);
/** Dollars: cents under $10, whole dollars above. */
export const usd = (n: number | null | undefined) => (n == null ? "–" : n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(n < 10 ? 2 : 0)}`);
export const num = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : n.toLocaleString("en-US"));
export const mb = (b?: number) => (b == null ? "" : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);
export const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Counts up from `since` once a second, until `until` is set. */
export const Elapsed: React.FC<{ since: string; until?: string }> = ({ since, until }) => {
  const [, tick] = useState(0);
  useEffect(() => { if (until) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [until]);
  const s = Math.max(0, ((until ? Date.parse(until) : Date.now()) - Date.parse(since)) / 1000);
  return <span className="clock" aria-label={`${Math.floor(s)} seconds`}>{clock(s)}</span>;
};
