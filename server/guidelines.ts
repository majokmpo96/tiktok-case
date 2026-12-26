/**
 * Brand guidelines: a link or a file. Code reads them for colours and fonts the person can pick from, and the agent
 * gets the text as source material for tone. They never set a colour by themselves, and they aren't a source for claims.
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import sharp from "sharp";
import { extractText, getDocumentProxy } from "unpdf";
import { BadInput, abs, once } from "./media";

export type Guidelines = {
  source: "link" | "file"; name: string; url?: string; kind: "pdf" | "text" | "image" | "web";
  text: string; colors: string[]; fonts: string[]; image?: string; at: string;
};
export const GUIDE_LIMIT_MB = 20;
const MAX_TEXT = 20_000, MAX_PAGE = 5_000_000;

const GENERIC = new Set(["serif", "sans-serif", "monospace", "system-ui", "inherit", "initial", "cursive", "fantasy", "-apple-system", "blinkmacsystemfont", "ui-sans-serif", "ui-serif", "ui-monospace", "emoji", "math"]);
/** The colours and font names a document mentions most. */
export function brandFacts(text: string) {
  const count = new Map<string, number>();
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    const k = "#" + h.toUpperCase(); count.set(k, (count.get(k) ?? 0) + 1);
  }
  const fonts = new Map<string, number>();
  for (const m of text.matchAll(/font-family\s*:\s*([^;}{<]+)/gi)) {
    const f = m[1].split(",")[0].trim().replace(/^['"]|['"]$/g, "").replace(/\s*(Variable|var\(.*)$/i, "").trim();
    if (f && f.length < 40 && !GENERIC.has(f.toLowerCase()) && !f.startsWith("var(")) fonts.set(f, (fonts.get(f) ?? 0) + 1);
  }
  for (const m of text.matchAll(/\b(?:typeface|font|typography)\s*[:\-–]\s*([A-Z][\w ]{2,30}?)(?=[\n.,;]|\s{2})/g)) fonts.set(m[1].trim(), (fonts.get(m[1].trim()) ?? 0) + 1);
  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
  return { colors: top(count, 10), fonts: top(fonts, 5) };
}

const tidy = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
const htmlText = (html: string) => tidy(html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section)>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'"));

export async function fromFile(tmp: string, name: string): Promise<Guidelines> {
  const ext = path.extname(name).toLowerCase(), buf = await readFile(tmp), at = new Date().toISOString();
  if (ext === ".pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(buf)).catch(() => { throw new BadInput(`${name}: this PDF couldn't be read.`); });
    const { text } = await extractText(pdf, { mergePages: true });
    const t = tidy(String(text));
    if (!t) throw new BadInput(`${name}: no text found. A scanned PDF has none; upload the guidelines as images instead.`);
    return { source: "file", name, kind: "pdf", text: t, ...brandFacts(t), at };
  }
  if ([".txt", ".md"].includes(ext)) { const t = tidy(buf.toString("utf8")); return { source: "file", name, kind: "text", text: t, ...brandFacts(t), at }; }
  if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
    const jpeg = await sharp(buf).rotate().resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 85 }).toBuffer()
      .catch(() => { throw new BadInput(`${name}: this image couldn't be read.`); });
    const rel = `guidelines/${createHash("sha256").update(jpeg).digest("hex").slice(0, 16)}.jpg`;
    await once(rel, async (t) => { const { writeFile } = await import("node:fs/promises"); await writeFile(t, jpeg); });
    const { dominant } = await sharp(jpeg).stats();
    const hex = "#" + [dominant.r, dominant.g, dominant.b].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
    return { source: "file", name, kind: "image", text: "", colors: [hex], fonts: [], image: rel, at };
  }
  throw new BadInput(`${name}: upload a PDF, PNG, JPG, WebP, TXT or MD file.`);
}

/** Private, loopback and link-local addresses are refused, so a link can't reach the server's own network. */
export function publicAddress(ip: string) {
  const v = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (net.isIPv4(v)) {
    const [a, b] = v.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224);
  }
  const l = v.toLowerCase();
  return !(l === "::" || l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80"));
}
const safeLookup: net.LookupFunction = (host, options, cb) => lookup(host, { ...options, all: false }, (err, address, family) => {
  if (err) return cb(err, "", 4);
  if (!publicAddress(String(address))) return cb(Object.assign(new Error("private address"), { code: "EPRIVATE" }), "", 4);
  cb(null, address as string, family as number);
});

function get(url: URL, hops = 0): Promise<{ type: string; body: Buffer; url: URL }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.get(url, { lookup: safeLookup, timeout: 10_000, headers: { "user-agent": "CreativeStudio/1.0 (brand guidelines reader)", accept: "text/html,application/pdf,text/plain;q=0.9,*/*;q=0.5" } }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        if (hops >= 3) return reject(new BadInput("That link redirects too many times."));
        const next = new URL(loc, url);
        if (!/^https?:$/.test(next.protocol)) return reject(new BadInput("That link redirects somewhere that isn't a web page."));
        return resolve(get(next, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new BadInput(`The page answered with error ${res.statusCode}. Check the link, or upload the guidelines as a file.`)); }
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_PAGE) { req.destroy(); reject(new BadInput("That page is larger than 5 MB. Upload the guidelines as a file.")); } else chunks.push(c); });
      res.on("end", () => resolve({ type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks), url }));
    });
    req.on("timeout", () => req.destroy(new BadInput("The page took more than 10 seconds to answer.")));
    req.on("error", (e: NodeJS.ErrnoException) => reject(e instanceof BadInput ? e : new BadInput(e.code === "EPRIVATE" ? "That link points to a private network address." : e.code === "ENOTFOUND" ? "That address doesn't exist, or this server can't reach it." : "The page couldn't be reached. Check the link, or upload the guidelines as a file.")));
  });
}

export async function fromLink(raw: string): Promise<Guidelines> {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new BadInput("Paste a full link that starts with https://"); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new BadInput("Paste a full link that starts with https://");
  const r = await get(url), at = new Date().toISOString(), name = r.url.hostname + (r.url.pathname === "/" ? "" : r.url.pathname);
  if (r.type.includes("pdf")) {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(r.body)), { mergePages: true });
    const t = tidy(String(text)); return { source: "link", url: r.url.href, name, kind: "pdf", text: t, ...brandFacts(t), at };
  }
  const raw2 = r.body.toString("utf8");
  const text = r.type.includes("html") ? htmlText(raw2) : tidy(raw2);
  if (!text) throw new BadInput("No readable text on that page. Many brand portals need a sign-in; upload the guidelines as a file instead.");
  const title = /<title[^>]*>([^<]{1,80})/i.exec(raw2)?.[1]?.trim();
  return { source: "link", url: r.url.href, name: title || name, kind: "web", text, ...brandFacts(raw2), at };
}
