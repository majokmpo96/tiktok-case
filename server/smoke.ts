/** Uses a running server the way a person would: agent, render, QA, download. APP_URL and APP_PASSWORD say which one.
 *  Stands in for the Claude API on port 4999: first a draft with an invented price, then a valid one. */
import assert from "node:assert/strict";
import http from "node:http";

const url = process.env.APP_URL ?? "http://127.0.0.1:4300", t0 = Date.now();
const headers = { "content-type": "application/json", authorization: "Basic " + Buffer.from(`demo:${process.env.APP_PASSWORD ?? ""}`).toString("base64") };
const secs = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
const wait = async <T,>(what: string, limit: number, f: () => Promise<T | false>, booting = false): Promise<T> => {
  for (const end = Date.now() + limit * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) { const v = await f().catch((e) => { if (!booting) throw new Error(`The server stopped responding during ${what} at ${secs()}`, { cause: e }); return false as const; }); if (v) return v; }
  throw new Error(`Timed out waiting for ${what}`);
};

let calls = 0;
const step = (n: number, caption: string) => ({ screen: `screen_${n}`, caption, tap: `screen_${n}.button`, motion: "zoom", pace: "normal" });
const draft = (second: string) => ({ hook: "Somewhere in your closet is $45.", steps: [step(1, "Take a few photos"), step(2, second), step(3, "Publish it")], reward: { text: "Sold for $45", subtext: "Zero selling fee", effect: "burst", screen: "screen_4" }, cta: { text: "Clear a hanger. Get paid.", button: "Get Reloop" } });
const api = http.createServer((q, r) => { q.resume().on("end", () => {
  calls++;
  const content = calls < 3 ? [{ type: "tool_use", id: `t${calls}`, name: "propose_ad", input: draft(calls === 1 ? "Now only $19" : "Pick your price") }] : [{ type: "text", text: "Done." }];
  r.setHeader("content-type", "application/json");
  r.end(JSON.stringify({ id: `m${calls}`, type: "message", role: "assistant", model: "stand-in", content, stop_reason: calls < 3 ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
}); }).listen(4999, "127.0.0.1");

const get = async (p: string): Promise<any> => (await fetch(url + p, { headers })).json();
const post = async (p: string): Promise<any> => { const r = await fetch(url + p, { method: "POST", headers, body: "{}" }); const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j; };

await wait("the server", 60, async () => (await fetch(url + "/healthz")).ok, true);
if (process.env.APP_PASSWORD) for (const p of ["/", "/api/state", "/files/state.json"]) assert.equal((await fetch(url + p)).status, 401, `${p} without a password`);
assert.equal((await fetch(url + "/api/agent", { method: "POST", headers: { ...headers, "sec-fetch-site": "cross-site" }, body: "{}" })).status, 403);
console.log("up and locked", secs());
await post("/api/sample"); console.log("sample loaded", secs());
await post("/api/agent");
const log = await wait("the agent", 180, async () => { const s = await get("/api/state"); return !s.agent.running && s.agent.log; });
assert.deepEqual(log.map((e: any) => e.kind), ["blocked", "accepted", "done"], JSON.stringify(log)); console.log("agent done", secs());
const { id } = await post("/api/render");
const v = await wait("the render", 420, async () => { const x = (await get("/api/state")).versions.find((y: any) => y.id === id); return (x.stage === "done" || x.stage === "error") && x; });
assert.equal(v.stage, "done", v.error); assert.equal(v.report.status, "pass", JSON.stringify(v.report.findings)); console.log("rendered and checked", secs());
const video = await fetch(`${url}/api/versions/${id}/download`, { headers });
assert.equal(video.status, 200); assert.ok((await video.arrayBuffer()).byteLength > 200_000);
console.log("downloaded", secs()); api.close(); process.exit(0);
