/**
 * UI-fidelity QA. It decodes the finished MP4 and compares it with the untouched uploads.
 * Pixels decide pass/fail; OCR explains what changed and can only escalate to human review.
 */
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { LOGO_ID, FPS, totalSeconds, type Asset, type Plan, type Word } from "../src/plan";
import { RADIUS, baseRect, checkpoints, type Checkpoint } from "../src/timeline";
import { catalogOf, unsourced } from "./lock";
import { abs, frameAt, hashFile, ocr, run } from "./media";

export type Status = "pass" | "review" | "fail";
export type Finding = {
  check: "text" | "colour" | "layout" | "legibility" | "claim" | "cta" | "input";
  status: Exclude<Status, "pass">; title: string; detail: string; where: string;
  expected?: string; actual?: string;
};
export type Report = {
  status: Status; findings: Finding[]; seconds: number;
  /** Hash of the exact MP4 that was checked. */
  sha256: string;
  checkpoints: { label: string; time: number; worst: number; status: Status }[];
};

const TILE = 12;
/** Mean luma or chroma difference (0-255) in a 12px tile. See server/qa.eval.ts for the calibration. */
export const LIMITS = { fail: 18, review: 11 };

type Img = { data: Buffer; w: number; h: number };
const raw = async (s: Sharp): Promise<Img> => {
  const { data, info } = await s.removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};
type Box = { x: number; y: number; w: number; h: number; worst: number };

/** Lightly smoothed luma plus chroma planes. Video stores colour at half resolution, so chroma is judged per tile. */
function planes({ data, w, h }: Img) {
  const Y = new Float32Array(w * h), B = new Float32Array(w * h), R = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2], y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    Y[i] = y; B[i] = (b - y) / 1.8556; R[i] = (r - y) / 1.5748;
  }
  const S = Float32Array.from(Y);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    S[i] = (4 * Y[i] + 2 * (Y[i - 1] + Y[i + 1] + Y[i - w] + Y[i + w]) + Y[i - w - 1] + Y[i - w + 1] + Y[i + w - 1] + Y[i + w + 1]) / 16;
  }
  return { Y: S, B, R };
}

/** Per-tile difference, tolerating a one-pixel shift from resampling. */
export function compare(ref: Img, got: Img, skip: (x: number, y: number) => boolean) {
  const cols = Math.floor(ref.w / TILE), rows = Math.floor(ref.h / TILE);
  const score = new Float32Array(cols * rows);
  const P = planes(ref), Q = planes(got);
  let worst = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x0 = c * TILE, y0 = r * TILE;
    if (skip(x0 + TILE / 2, y0 + TILE / 2)) continue;
    let best = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      let sum = 0;
      for (let y = y0; y < y0 + TILE; y++) for (let x = x0; x < x0 + TILE; x++) {
        const gx = Math.min(got.w - 1, Math.max(0, x + dx)), gy = Math.min(got.h - 1, Math.max(0, y + dy));
        sum += Math.abs(P.Y[y * ref.w + x] - Q.Y[gy * got.w + gx]);
      }
      best = Math.min(best, sum / (TILE * TILE));
    }
    let db = 0, dr = 0;
    for (let y = y0; y < y0 + TILE; y++) for (let x = x0; x < x0 + TILE; x++) {
      const i = y * ref.w + x;
      db += P.B[i] - Q.B[i]; dr += P.R[i] - Q.R[i];
    }
    best = Math.max(best, Math.hypot(db, dr) / (TILE * TILE));
    score[r * cols + c] = best;
    worst = Math.max(worst, best);
  }
  // Join neighbouring tiles (up to two apart) into one region.
  const boxes: Box[] = [], seen = new Uint8Array(cols * rows);
  for (let i = 0; i < score.length; i++) {
    if (seen[i] || score[i] < LIMITS.review) continue;
    const q = [i]; seen[i] = 1;
    let a = cols, b = 0, t = rows, u = 0, m = 0;
    while (q.length) {
      const k = q.pop()!, c = k % cols, r = (k / cols) | 0;
      a = Math.min(a, c); b = Math.max(b, c); t = Math.min(t, r); u = Math.max(u, r); m = Math.max(m, score[k]);
      for (let y = Math.max(0, r - 2); y <= Math.min(rows - 1, r + 2); y++) for (let x = Math.max(0, c - 2); x <= Math.min(cols - 1, c + 2); x++) {
        const n = y * cols + x;
        if (!seen[n] && score[n] >= LIMITS.review) { seen[n] = 1; q.push(n); }
      }
    }
    boxes.push({ x: a * TILE, y: t * TILE, w: (b - a + 1) * TILE, h: (u - t + 1) * TILE, worst: m });
  }
  return { worst, boxes: boxes.sort((p, q) => q.worst * q.w * q.h - p.worst * p.w * p.h) };
}

const pad = (b: { x: number; y: number; w: number; h: number }, p: number, W: number, H: number) => {
  const left = Math.max(0, Math.floor(b.x - p)), top = Math.max(0, Math.floor(b.y - p));
  return { left, top, width: Math.min(W, Math.ceil(b.x + b.w + p)) - left, height: Math.min(H, Math.ceil(b.y + b.h + p)) - top };
};
/** True when brightness patterns still line up, so only the colour can differ. */
function sameShape(a: Img, b: Img, r: { left: number; top: number; width: number; height: number }) {
  const l = (i: Img, x: number, y: number) => { const k = (y * i.w + x) * 3; return 0.2126 * i.data[k] + 0.7152 * i.data[k + 1] + 0.0722 * i.data[k + 2]; };
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
  for (let y = r.top; y < r.top + r.height; y++) for (let x = r.left; x < r.left + r.width; x++) {
    const p = l(a, x, y), q = l(b, x, y);
    n++; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q;
  }
  const va = aa - (sa * sa) / n, vb = bb - (sb * sb) / n;
  return va / n < 4 || vb / n < 4 || (ab - (sa * sb) / n) / Math.sqrt(va * vb) > 0.9;
}
const png = (i: Img) => sharp(i.data, { raw: { width: i.w, height: i.h, channels: 3 } });
const norm = (s: string) => s.replace(/[^\p{L}\p{N}$€£%.,]/gu, "").replace(/[.,]+$/, "");
const inside = (w: Word, b: Box, W: number, H: number) =>
  w.x * W < b.x + b.w && (w.x + w.w) * W > b.x && w.y * H < b.y + b.h && (w.y + w.h) * H > b.y;

/** Centre-aligned bilinear enlargement. sharp/libvips shifts enlarged images by half a pixel, which reads as damage. */
function enlarge(i: Img, w: number, h: number, r: { left: number; top: number; width: number; height: number }): Img {
  const data = Buffer.allocUnsafe(r.width * r.height * 3);
  for (let y = 0; y < r.height; y++) {
    const fy = Math.min(i.h - 1, Math.max(0, ((y + r.top + 0.5) * i.h) / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(i.h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < r.width; x++) {
      const fx = Math.min(i.w - 1, Math.max(0, ((x + r.left + 0.5) * i.w) / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(i.w - 1, x0 + 1), tx = fx - x0;
      for (let c = 0; c < 3; c++) {
        const p = (yy: number, xx: number) => i.data[(yy * i.w + xx) * 3 + c];
        data[(y * r.width + x) * 3 + c] = Math.round((p(y0, x0) * (1 - tx) + p(y0, x1) * tx) * (1 - ty) + (p(y1, x0) * (1 - tx) + p(y1, x1) * tx) * ty);
      }
    }
  }
  return { data, w: r.width, h: r.height };
}

async function referenceFor(cp: Checkpoint, a: Asset, offset: number): Promise<Img> {
  const src = a.kind === "image"
    ? await sharp(await readFile(abs(a.original))).rotate().flatten({ background: "#fff" }).png().toBuffer()
    : await frameAt(abs(a.original), cp.sourceTime + offset / FPS);
  const v = roundVisible(cp);
  const sx = Math.round(v.x - cp.rect.x), sy = Math.round(v.y - cp.rect.y);
  const w = Math.round(cp.rect.w), h = Math.round(cp.rect.h);
  const left = Math.max(0, sx), top = Math.max(0, sy);
  if (w > a.width) return enlarge(await raw(sharp(src)), w, h, { left, top, width: v.w, height: v.h });
  // "linear" is the closest match to how Chromium shrinks images.
  const full = await sharp(src).resize(w, h, { fit: "fill", kernel: "linear" }).toBuffer();
  return raw(sharp(full).extract({ left, top, width: v.w, height: v.h }));
}
const roundVisible = (cp: Checkpoint) => {
  const x = Math.ceil(cp.visible.x), y = Math.ceil(cp.visible.y);
  return { x, y, w: Math.min(Math.floor(cp.visible.x + cp.visible.w) - x, Math.round(cp.rect.w)), h: Math.min(Math.floor(cp.visible.y + cp.visible.h) - y, Math.round(cp.rect.h) - Math.max(0, Math.round(y - cp.rect.y))) };
};

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

export function copyChecks(plan: Plan, assets: Record<string, Asset>): Finding[] {
  const out: Finding[] = [];
  const secs = totalSeconds(plan);
  if (secs < 15 || secs > 20) out.push({ check: "input", status: "review", title: `The ad runs ${secs.toFixed(1)}s`, detail: "The format calls for 15 to 20 seconds. Adjust a scene's duration.", where: "Timing" });
  if (contrast(plan.cta.color, plan.brand.ink) < 2.5) out.push({ check: "cta", status: "fail", title: "The CTA button fades into its background", detail: `Contrast is ${contrast(plan.cta.color, plan.brand.ink).toFixed(1)}:1; it needs at least 2.5:1.`, where: "End card" });
  if (plan.cta.color.toLowerCase() !== plan.brand.primary.toLowerCase()) out.push({ check: "cta", status: "review", title: "The CTA doesn't use the brand colour", detail: `The button is ${plan.cta.color}; the brand colour is ${plan.brand.primary}.`, where: "End card" });
  const { sources } = catalogOf(assets, plan.brief);
  const lines: [string, string][] = [["Hook", plan.hook.text], ...plan.steps.map((s, i): [string, string] => [`Step ${i + 1} caption`, s.caption]), ["Reward", `${plan.reward.text} ${plan.reward.subtext}`], ["End card", `${plan.cta.text} ${plan.cta.button}`]];
  for (const [where, text] of lines) for (const n of unsourced(text, sources))
    out.push({ check: "claim", status: "review", title: `“${n}” has no source`, detail: "It isn't in the brief or on any screen. Confirm it or remove it.", where });
  return out;
}

/** The logo as the audit sees it: one more original file, with nothing drawn over it. */
const logoAsset = (l: NonNullable<Plan["brand"]["logo"]>): Asset => ({ id: LOGO_ID, name: "Logo", kind: "image", original: l.file, master: l.file, thumb: l.file, sha256: "", masterSha: "", width: l.width, height: l.height, duration: null, words: [], suggestedTap: null, accent: null, warnings: [] });
export async function runQa(mp4: string, plan: Plan, screensById: Record<string, Asset>, evidenceDir: string): Promise<Report> {
  const assets = plan.brand.logo ? { ...screensById, [LOGO_ID]: logoAsset(plan.brand.logo) } : screensById;
  const started = Date.now();
  const cps = checkpoints(plan, assets);
  const tmp = await mkdtemp(path.join(tmpdir(), "qa-"));
  await mkdir(abs(evidenceDir), { recursive: true });
  const findings = copyChecks(plan, assets);
  const summary: Report["checkpoints"] = [];
  try {
    const frames = [...new Set(cps.map((c) => c.frame))].sort((a, b) => a - b);
    await run("ffmpeg", ["-loglevel", "error", "-i", mp4, "-vf", `select='${frames.map((n) => `eq(n,${n})`).join("+")}'`, "-fps_mode", "passthrough", `${tmp}/%03d.png`]);
    const results = await Promise.all(cps.map(async (cp, idx) => {
      const a = assets[cp.assetId], v = roundVisible(cp);
      const got = await raw(sharp(`${tmp}/${String(frames.indexOf(cp.frame) + 1).padStart(3, "0")}.png`).extract({ left: v.x, top: v.y, width: v.w, height: v.h }));
      const radius = a.id === LOGO_ID ? 0 : (RADIUS * cp.rect.w) / baseRect(a, plan.template).w;
      const ox = v.x - cp.rect.x, oy = v.y - cp.rect.y;
      const skip = (x: number, y: number) => {
        const X = Math.min(x + ox, cp.rect.w - x - ox), Y = Math.min(y + oy, cp.rect.h - y - oy);
        return X < radius && Y < radius && Math.hypot(radius - X, radius - Y) > radius - TILE;
      };
      // Decoders may land one or two frames apart in a recording.
      let ref!: Img, diff!: ReturnType<typeof compare>;
      for (const off of a.kind === "video" ? [0, -1, 1, -2, 2] : [0]) {
        const r = await referenceFor(cp, a, off).catch((e) => { if (off === 0) throw e; return null; });
        if (!r) continue;
        const d = compare(r, got, skip);
        if (!diff || d.worst < diff.worst) { ref = r; diff = d; }
        if (diff.worst < LIMITS.review) break;
      }
      const local: Finding[] = [];
      const needText = diff.boxes.length > 0 || /close-up|Reward/.test(cp.label) || plan.steps.some((s) => s.motion === "still");
      const [refWords, gotWords] = needText
        ? await Promise.all([ref, got].map(async (i) => ocr(await png(i).resize({ width: Math.min(1900, i.w * 2) }).png().toBuffer())))
        : [[], []];
      for (const [n, b] of diff.boxes.slice(0, 4).entries()) {
        const text = (ws: Word[]) => ws.filter((w) => inside(w, b, ref.w, ref.h)).map((w) => norm(w.text)).filter(Boolean).join(" ");
        const was = text(refWords), now = text(gotWords);
        const crop = pad(b, 40, ref.w, ref.h);
        const recoloured = b.worst >= LIMITS.review && sameShape(ref, got, pad(b, TILE, ref.w, ref.h));
        const file = (k: string) => `${evidenceDir}/${idx}-${n}-${k}.png`;
        await Promise.all([png(ref).extract(crop).png().toFile(abs(file("expected"))), png(got).extract(crop).png().toFile(abs(file("actual")))]);
        const status = b.worst >= LIMITS.fail ? "fail" as const : "review" as const;
        const [check, title, detail]: [Finding["check"], string, string] =
          was !== now && (was || now)
            ? ["text", was && now ? `Text changed: “${was}” became “${now}”` : was ? `“${was}” is missing or unreadable` : `“${now}” isn't in the original screen`, "The wording in the video differs from your upload."]
            : recoloured
              ? ["colour", "A colour changed", "The shapes match your upload, but the colour doesn't."]
              : ["layout", "An element moved or changed shape", "This area no longer lines up with your upload."];
        local.push({ check, status, title, detail, where: cp.label, expected: file("expected"), actual: file("actual") });
      }
      // Safety net: digits that read differently even though pixels are within tolerance.
      if (!diff.boxes.length && needText) {
        // Only a clear, different reading counts: a number the reader merely misses in the compressed frame is not flagged,
        // since its pixels already match the upload.
        const bare = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "");
        const run = bare(gotWords.map((w) => norm(w.text)).join(""));
        const near = (a: Word, b: Word) => b.x < a.x + a.w && b.x + b.w > a.x && b.y < a.y + a.h && b.y + b.h > a.y;
        const lost = refWords.filter((w) => w.conf > 80 && /\d/.test(w.text) && norm(w.text).length > 1 && !run.includes(bare(norm(w.text))))
          .filter((w) => gotWords.some((g) => near(w, g) && g.conf > 80 && /\d/.test(g.text) && bare(norm(g.text)) !== bare(norm(w.text))))
          ;
        if (lost.length) {
          // Show where: the first such number, cropped from the upload and from the video, as the other findings do.
          const w = lost[0], b = pad({ x: w.x * ref.w, y: w.y * ref.h, w: w.w * ref.w, h: w.h * ref.h }, 40, ref.w, ref.h);
          const file = (k: string) => `${evidenceDir}/${idx}-9-${k}.png`;
          const saved = await Promise.all([png(ref).extract(b).png().toFile(abs(file("expected"))), png(got).extract(b).png().toFile(abs(file("actual")))]).then(() => true, () => false);
          local.push({ check: "legibility", status: "review", title: `“${lost.slice(0, 3).map((x) => norm(x.text)).join("”, “")}” reads differently in the video`, detail: "The pixels match your upload, but the text reader read another number here. Compare the two crops by eye.", where: cp.label, ...(saved ? { expected: file("expected"), actual: file("actual") } : {}) });
        }
      }
      const status: Status = local.some((x) => x.status === "fail") ? "fail" : local.length ? "review" : "pass";
      return { local, row: { label: cp.label, time: cp.frame / FPS, worst: Math.round(diff.worst * 10) / 10, status } };
    }));
    for (const r of results) { findings.push(...r.local); summary.push(r.row); }
  } finally { await rm(tmp, { recursive: true, force: true }); }
  // The same problem seen at several moments is one finding.
  for (let i = 0; i < findings.length; i++) for (let j = findings.length - 1; j > i; j--) {
    const [a, b] = [findings[i], findings[j]];
    const place = (w: string) => w.split(" · ")[0];
    if (a.expected && a.title === b.title && place(a.where) === place(b.where)) {
      if (b.status === "fail") a.status = "fail";
      const moment = b.where.split(" · ")[1];
      if (moment && !a.where.includes(moment)) a.where += `, ${moment}`;
      findings.splice(j, 1);
    }
  }
  findings.sort((a, b) => (a.status === b.status ? 0 : a.status === "fail" ? -1 : 1));
  return { status: findings.some((x) => x.status === "fail") ? "fail" : findings.length ? "review" : "pass", findings, sha256: await hashFile(mp4), seconds: (Date.now() - started) / 1000, checkpoints: summary };
}
