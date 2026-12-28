/**
 * Renders 4 high-realism, TikTok-native live-action preview videos into public/previews/:
 *   - home.mp4      (Creative Studio for Apps showcase: generate an ad for any app in seconds)
 *   - in-use.mp4    (Creator review format with live AI creator video + b-roll + PiP)
 *   - everyday.mp4  (Problem-to-solution story with live wardrobe hook + chroma-keyed POV hands)
 *   - steps.mp4     (How-to tutorial with live sunlit b-roll backdrop + animated step-by-step UI)
 *
 * Uses Playwright Chromium + embedded studio variable fonts + real live-action clips from
 * demo/media/*-live.mp4 (generated via gemini-omni-1.2-flash) + ffmpeg H.264 encoding.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const { chromium } = require("/usr/local/share/bun-global/node_modules/playwright-core");

const findChrome = () => {
  for (const d of readdirSync("/ms-playwright")) {
    if (d.startsWith("chromium_headless_shell-")) {
      const bin = path.join("/ms-playwright", d, "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (existsSync(bin)) return bin;
    }
  }
  return undefined;
};

const W = 540, H = 960, FPS = 30;
const DURATIONS = { home: 15.2, "in-use": 15.2, everyday: 14.4, steps: 14.4 };
const outDir = path.resolve("public/previews");
mkdirSync(outDir, { recursive: true });

const workRoot = mkdtempSync(path.join(tmpdir(), "live-prev-"));

function extractFrames(clipName, targetDir, { scale = `${W}:${H}`, blur = false } = {}) {
  mkdirSync(targetDir, { recursive: true });
  const vf = [`scale=${scale}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`];
  if (blur) vf.push("boxblur=10:2");
  vf.push(`fps=${FPS}`);
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-i", path.resolve("demo/media", clipName),
    "-vf", vf.join(","),
    "-q:v", "3",
    path.join(targetDir, "%04d.jpg"),
  ]);
  const files = readdirSync(targetDir).filter((f) => f.endsWith(".jpg")).sort();
  return files.map((f) => path.join(targetDir, f));
}

/**
 * Chroma-keys pure green screen out of a live-action POV clip frame by frame,
 * keeping hands, rounded black bezel, and notch opaque right on top of the UI layer,
 * with edge despill and smoothed bounding box tracking.
 */
async function buildChromaOverlay(clipName, targetDir) {
  const rawDir = path.join(workRoot, `${clipName}-raw`);
  const jpgs = extractFrames(clipName, rawDir);
  mkdirSync(targetDir, { recursive: true });

  const rawBoxes = [];
  const pngPaths = [];

  for (let i = 0; i < jpgs.length; i++) {
    const { data, info } = await sharp(jpgs[i]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height;
    const rgba = Buffer.alloc(w * h * 4);
    const rows = new Array(h).fill(0);
    const cols = new Array(w).fill(0);

    // Compute greenness score for every pixel
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const pi = (y * w + x) * 3;
        const oi = (y * w + x) * 4;
        const r = data[pi], g = data[pi + 1], b = data[pi + 2];
        const maxRB = Math.max(r, b);
        const diff = g - maxRB;

        // Restrict chroma-key strictly to the phone bezel area so background plants stay 100% intact.
        const inPhone = x >= w * 0.24 && x <= w * 0.76 && y >= h * 0.19 && y <= h * 0.80;
        const isCoreGreen = inPhone && g > 105 && g > r * 1.42 && g > b * 1.42 && diff > 45;
        if (isCoreGreen) {
          rows[y]++;
          cols[x]++;
          rgba[oi] = r;
          rgba[oi + 1] = maxRB;
          rgba[oi + 2] = b;
          rgba[oi + 3] = 0;
        } else {
          // Soft anti-aliased edge key + despill so zero green halo sits on the black bezel
          let alpha = 255;
          let gg = g;
          if (inPhone && g > 75 && diff > 16 && g > r * 1.16 && g > b * 1.16) {
            const k = Math.max(0, Math.min(1, (diff - 16) / 36));
            alpha = Math.round((1 - k) * 255);
            gg = Math.min(g, Math.round(maxRB + (g - maxRB) * 0.12));
          } else if (inPhone && g > maxRB + 6) {
            // Subtle spill suppression on phone bezel / finger edge near screen
            gg = Math.round(maxRB + (g - maxRB) * 0.35);
          }
          rgba[oi] = r;
          rgba[oi + 1] = gg;
          rgba[oi + 2] = b;
          rgba[oi + 3] = alpha;
        }
      }
    }

    // Track screen rectangle for this frame
    const span = (arr, min) => {
      const a = arr.findIndex((n) => n >= min);
      const b = arr.length - 1 - [...arr].reverse().findIndex((n) => n >= min);
      return a < 0 ? null : [a, b];
    };
    const ys = span(rows, 20);
    const xs = span(cols, 30);
    const prev = rawBoxes[rawBoxes.length - 1] ?? { x: 135, y: 190, w: 270, h: 580 };
    if (ys && xs) {
      rawBoxes.push({ x: xs[0], y: ys[0], w: xs[1] - xs[0] + 1, h: ys[1] - ys[0] + 1 });
    } else {
      rawBoxes.push({ ...prev });
    }

    const outPng = path.join(targetDir, `${String(i + 1).padStart(4, "0")}.png`);
    await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 3 }).toFile(outPng);
    pngPaths.push(outPng);
  }

  // Smooth boxes (radius 2 moving average) to eliminate any 1px tracking shimmer
  const smoothBoxes = rawBoxes.map((_, i) => {
    let sx = 0, sy = 0, sw = 0, sh = 0, cnt = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(rawBoxes.length - 1, i + 2); k++) {
      sx += rawBoxes[k].x; sy += rawBoxes[k].y; sw += rawBoxes[k].w; sh += rawBoxes[k].h; cnt++;
    }
    return { x: sx / cnt, y: sy / cnt, w: sw / cnt, h: sh / cnt };
  });

  const minW = Math.round(Math.min(...smoothBoxes.map((b) => b.w)));
  const maxW = Math.round(Math.max(...smoothBoxes.map((b) => b.w)));
  const minX = Math.round(Math.min(...smoothBoxes.map((b) => b.x)));
  const maxX = Math.round(Math.max(...smoothBoxes.map((b) => b.x)));
  console.log(`Tracked ${clipName}: ${pngPaths.length} frames, x=${minX}..${maxX}, w=${minW}..${maxW}`);

  return { frames: pngPaths, boxes: smoothBoxes };
}

const b64 = (file, mime) => `data:${mime};base64,${readFileSync(path.resolve(file)).toString("base64")}`;

async function main() {
  const tStart = Date.now();
  console.log("Extracting live-action video frames at 30fps...");

  const clips = {
    studioHero: extractFrames("studio-hero-live.mp4", path.join(workRoot, "studioHero")),
    creatorHook: extractFrames("creator-hook-live.mp4", path.join(workRoot, "creatorHook")),
    creatorVerdict: extractFrames("creator-verdict-live.mp4", path.join(workRoot, "creatorVerdict")),
    creatorBroll: extractFrames("creator-broll-live.mp4", path.join(workRoot, "creatorBroll")),
    creatorBrollBlur: extractFrames("creator-broll-live.mp4", path.join(workRoot, "creatorBrollBlur"), { blur: true }),
    storyCloset: extractFrames("story-closet-live.mp4", path.join(workRoot, "storyCloset")),
  };

  console.log("Keying green screen overlays frame-by-frame...");
  const povCafe = await buildChromaOverlay("pov-cafe-live.mp4", path.join(workRoot, "povCafeFg"));
  const povRoom = await buildChromaOverlay("pov-room-live.mp4", path.join(workRoot, "povRoomFg"));

  const fontBricolage = b64("node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2", "font/woff2");
  const fontTikTok = b64("node_modules/@fontsource-variable/tiktok-sans/files/tiktok-sans-latin-wght-normal.woff2", "font/woff2");

  // Also grab static crisp UI screens as data URLs so they stay lossless & instant
  const ui = {
    photo: b64("demo/screens/photo.png", "image/png"),
    price: b64("demo/screens/price.png", "image/png"),
    sold: b64("demo/screens/sold.png", "image/png"),
    pubBefore: b64("demo/screens/_pub_before.png", "image/png"),
    pubBusy: b64("demo/screens/_pub_busy.png", "image/png"),
    pubLive: b64("demo/screens/_pub_live.png", "image/png"),
  };

  const toUrls = (paths) => paths.map((p) => "file://" + p);
  const frameUrls = {
    studioHero: toUrls(clips.studioHero),
    creatorHook: toUrls(clips.creatorHook),
    creatorVerdict: toUrls(clips.creatorVerdict),
    creatorBroll: toUrls(clips.creatorBroll),
    creatorBrollBlur: toUrls(clips.creatorBrollBlur),
    storyCloset: toUrls(clips.storyCloset),
    povCafe: toUrls(povCafe.frames),
    povRoom: toUrls(povRoom.frames),
  };
  const povBoxes = {
    cafe: povCafe.boxes,
    room: povRoom.boxes,
  };

  const htmlDoc = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: "Bricolage";
    src: url("${fontBricolage}") format("woff2");
    font-weight: 200 800;
    font-display: swap;
  }
  @font-face {
    font-family: "TikTok";
    src: url("${fontTikTok}") format("woff2");
    font-weight: 300 900;
    font-display: swap;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-font-smoothing: antialiased; }
  html, body { width: ${W}px; height: ${H}px; overflow: hidden; background: #0C0C0E; font-family: "TikTok", system-ui, sans-serif; }
  #stage { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: #0C0C0E; }
  .abs { position: absolute; }
  .full { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .phone-frame {
    position: absolute;
    background: #0C0C10;
    padding: 6px;
    border-radius: 34px;
    box-shadow: 0 28px 65px rgba(0,0,0,0.48), 0 0 0 1.5px rgba(255,255,255,0.18), inset 0 0 0 1px rgba(255,255,255,0.08);
  }
  .phone-inner {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 28px;
    overflow: hidden;
    background: #000;
  }
  .phone-inner img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .sticker {
    display: inline-block;
    background: #FFFFFF;
    color: #111114;
    font-family: "TikTok", sans-serif;
    font-weight: 800;
    border-radius: 12px;
    padding: 8px 16px 9px;
    line-height: 1.12;
    letter-spacing: -0.02em;
    box-shadow: 0 8px 26px rgba(0,0,0,0.3);
    text-align: center;
  }
  .sticker.coral { background: #E8472B; color: #FFFFFF; }
  .sticker.cyan { background: #25F4EE; color: #0B0C10; }
  .sticker.pink { background: #FE2C55; color: #FFFFFF; }
  .sticker.dark { background: rgba(12,12,16,0.82); color: #FFFFFF; backdrop-filter: blur(12px); }
  .tap-ring {
    position: absolute;
    border-radius: 999px;
    border: 4px solid rgba(255,255,255,0.95);
    box-shadow: 0 0 0 2px rgba(0,0,0,0.22), 0 4px 16px rgba(232,71,43,0.35);
    pointer-events: none;
  }
  .tap-dot {
    position: absolute;
    border-radius: 999px;
    background: rgba(255,255,255,0.82);
    border: 2.5px solid rgba(20,20,24,0.75);
    box-shadow: 0 6px 16px rgba(0,0,0,0.32);
    pointer-events: none;
  }
  .confetti-piece { position: absolute; border-radius: 3px; }
  .pip-creator {
    position: absolute;
    right: 18px;
    bottom: 24px;
    width: 96px;
    height: 96px;
    border-radius: 999px;
    overflow: hidden;
    border: 3px solid #E8472B;
    box-shadow: 0 12px 28px rgba(0,0,0,0.48);
    background: #000;
  }
  .pip-creator img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 22%; transform: scale(1.22); }
  .pip-dot {
    position: absolute;
    right: 22px;
    bottom: 102px;
    width: 14px;
    height: 14px;
    border-radius: 99px;
    background: #22C55E;
    border: 2.5px solid #fff;
    box-shadow: 0 2px 8px rgba(0,0,0,0.35);
  }
  .cta-card {
    position: absolute;
    inset: 0;
    background: linear-gradient(170deg, #161421 0%, #0D0C12 65%, #1E1112 100%);
    color: #FFFFFF;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 46px;
  }
  .cta-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    background: #E8472B;
    color: #FFFFFF;
    font-family: "Bricolage", sans-serif;
    font-weight: 700;
    font-size: 27px;
    padding: 18px 36px 20px;
    border-radius: 999px;
    box-shadow: 0 14px 36px rgba(232,71,43,0.42);
    width: fit-content;
  }
  .studio-card {
    background: rgba(18, 18, 24, 0.92);
    border: 1.5px solid rgba(255,255,255,0.14);
    border-radius: 24px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.5);
    backdrop-filter: blur(16px);
  }
</style>
</head>
<body>
<div id="stage"></div>
<script>
const UI = ${JSON.stringify(ui)};
const F = ${JSON.stringify(frameUrls)};
const BOX = ${JSON.stringify(povBoxes)};
const W = ${W}, H = ${H}, FPS = ${FPS};
const stage = document.getElementById("stage");

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeInOut = (t) => { t = clamp(t); return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2; };
const springPop = (t) => {
  t = clamp(t);
  if (t === 0 || t === 1) return t;
  return 1 - Math.exp(-7 * t) * Math.cos(10.5 * t);
};
const rand = (seed) => { const x = Math.sin(seed * 9301 + 49297) * 233280; return x - Math.floor(x); };

function pick(list, sec, startSec = 0) {
  const n = list.length;
  const idx = Math.floor((sec + startSec) * FPS) % n;
  return list[(idx + n) % n];
}
function pickClamp(list, sec, startSec = 0) {
  const idx = Math.floor((sec + startSec) * FPS);
  return list[Math.max(0, Math.min(list.length - 1, idx))];
}
function pickBox(list, sec, startSec = 0) {
  const idx = Math.floor((sec + startSec) * FPS);
  return list[Math.max(0, Math.min(list.length - 1, idx))];
}

function confettiHTML(localT, originY = 520, colors = ["#E8472B", "#FFFFFF", "#FFC93C", "#25F4EE"], originX = 270) {
  if (localT <= 0.1) return "";
  let out = "";
  for (let i = 0; i < 42; i++) {
    const d = rand(i + 1) * 0.25;
    const age = (localT - 0.1 - d) * 30;
    if (age < 0) continue;
    const vx = (rand(i + 11) - 0.5) * 26;
    const vy = -17 - rand(i + 23) * 16;
    const x = originX + vx * age * (1 - Math.min(age, 36) / 110);
    const y = originY + vy * age + 0.52 * age * age;
    if (y > 990) continue;
    const w = 8 + rand(i + 37) * 8;
    const h = 12 + rand(i + 41) * 8;
    const rot = rand(i + 53) * 360 + age * (rand(i + 67) * 18 - 9);
    const c = colors[i % colors.length];
    const op = clamp(1 - (age - 42) / 18);
    out += \`<div class="confetti-piece" style="left:\${x}px;top:\${y}px;width:\${w}px;height:\${h}px;background:\${c};opacity:\${op};border-radius:\${i%3?3:99}px;transform:rotate(\${rot}deg) scaleY(\${Math.cos(age/3.5+i).toFixed(2)})"></div>\`;
  }
  return out;
}

function tapHTML(x, y, localT, startT, tapT) {
  if (localT < startT || localT > tapT + 0.5) return "";
  const inP = easeOut((localT - startT) / Math.max(0.08, tapT - startT - 0.04));
  const press = localT >= tapT - 0.06 && localT <= tapT + 0.1 ? 0.82 : 1;
  const out = 1 - clamp((localT - tapT - 0.22) / 0.26);
  const ring = easeOut((localT - tapT) / 0.42);
  let s = "";
  if (localT >= tapT && ring < 1) {
    const r = 18 + ring * 44;
    s += \`<div class="tap-ring" style="left:\${x-r}px;top:\${y-r}px;width:\${r*2}px;height:\${r*2}px;opacity:\${1-ring}"></div>\`;
  }
  const dy = (1 - inP) * 90;
  s += \`<div class="tap-dot" style="left:\${x-20}px;top:\${y-20+dy}px;width:40px;height:40px;opacity:\${Math.min(inP*2,out)};transform:scale(\${press})"></div>\`;
  return s;
}

function ringOnlyHTML(x, y, localT, tapT) {
  const p = (localT - tapT + 0.08) / 0.48;
  if (p < 0 || p > 1) return "";
  const r = 14 + easeOut(p) * 38;
  return \`<div class="tap-ring" style="left:\${x-r}px;top:\${y-r}px;width:\${r*2}px;height:\${r*2}px;opacity:\${1-p}"></div>\`;
}

function progressBar(segs, t, top = 16, pad = 20, activeColor = "#FFFFFF") {
  return \`<div class="abs" style="left:\${pad}px;right:\${pad}px;top:\${top}px;display:flex;gap:5px;z-index:40">
    \${segs.map(([a, b]) => {
      const f = clamp((t - a) / (b - a));
      return \`<div style="flex:\${(b-a).toFixed(2)};height:4.5px;border-radius:99px;background:rgba(255,255,255,0.32);overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.2)">
        <div style="height:100%;width:\${(f*100).toFixed(1)}%;background:\${activeColor};border-radius:99px"></div>
      </div>\`;
    }).join("")}
  </div>\`;
}

function pubSrc(localT) {
  if (localT < 0.78) return UI.pubBefore;
  if (localT < 1.12) return UI.pubBusy;
  return UI.pubLive;
}

function studioMarkSVG(size = 42) {
  return \`<svg width="\${size}" height="\${size}" viewBox="0 0 40 40">
    <rect width="40" height="40" rx="11" fill="#fff"/>
    <rect x="11.5" y="6.5" width="17" height="27" rx="4.5" fill="none" stroke="#000" stroke-width="2.6"/>
    <path d="M17.5 15.2v9.6l8-4.8z" fill="#FE2C55"/>
    <path d="M31.5 5.5l1.1 2.6 2.6 1.1-2.6 1.1-1.1 2.6-1.1-2.6-2.6-1.1 2.6-1.1z" fill="#25F4EE" stroke="#000" stroke-width=".6"/>
  </svg>\`;
}

function ctaReloopHTML(localT) {
  const p = easeOut(localT / 0.38);
  const pop = springPop((localT - 0.16) / 0.45);
  const pulse = localT > 0.65 ? 1 + 0.032 * Math.sin((localT - 0.65) * 7) : 1;
  return \`<div class="cta-card" style="transform:translateY(\${(1-p)*100}px);opacity:\${clamp(p*1.6)};z-index:60">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;opacity:\${clamp((localT-0.08)/0.25)}">
      <div style="width:36px;height:36px;border-radius:11px;background:#E8472B;display:grid;place-items:center;font-family:Bricolage;font-weight:800;font-size:21px;color:#fff">R</div>
      <span style="font-family:Bricolage;font-weight:700;font-size:26px;letter-spacing:-0.02em">Reloop</span>
    </div>
    <div style="font-family:Bricolage;font-weight:800;font-size:56px;line-height:0.98;letter-spacing:-0.035em;margin-bottom:14px;transform:translateY(\${(1-pop)*24}px)">What’s in your closet?</div>
    <div style="font-size:19px;color:rgba(255,255,255,0.68);margin-bottom:34px;font-weight:500">Zero selling fee · List in seconds</div>
    <div class="cta-btn" style="transform:scale(\${(pop*pulse).toFixed(3)})">Get Reloop <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 5l7 7-7 7"/></svg></div>
  </div>\`;
}

function ctaStudioHTML(localT) {
  const p = easeOut(localT / 0.36);
  const pop = springPop((localT - 0.14) / 0.45);
  const pulse = localT > 0.6 ? 1 + 0.032 * Math.sin((localT - 0.6) * 7.2) : 1;
  return \`<div class="cta-card" style="background:radial-gradient(circle at 80% 15%, rgba(37,244,238,0.18), transparent 45%), radial-gradient(circle at 18% 82%, rgba(254,44,85,0.22), transparent 50%), #09090D;transform:translateY(\${(1-p)*80}px);opacity:\${clamp(p*1.6)};z-index:60">
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:26px;opacity:\${clamp((localT-0.06)/0.25)}">
      \${studioMarkSVG(48)}
      <div style="font-family:Bricolage;font-weight:800;font-size:25px;letter-spacing:-0.02em;line-height:1.05">Creative Studio<div style="color:rgba(255,255,255,0.58);font-weight:600;font-size:17px">for Apps</div></div>
    </div>
    <div style="font-family:Bricolage;font-weight:800;font-size:58px;line-height:0.96;letter-spacing:-0.038em;margin-bottom:16px;transform:translateY(\${(1-pop)*24}px)">Any app.<br>Ready in seconds.</div>
    <div style="font-size:19px;color:rgba(255,255,255,0.72);margin-bottom:34px;font-weight:500">Real UI untouched · Design audit passed</div>
    <div class="cta-btn" style="background:linear-gradient(95deg,#FE2C55,#E8472B);box-shadow:0 14px 36px rgba(254,44,85,0.42);transform:scale(\${(pop*pulse).toFixed(3)})">Create your ad <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 5l7 7-7 7"/></svg></div>
  </div>\`;
}

// Helper for crisp chroma-keyed live-action POV phone composite!
function povCompositeHTML(clipKey, boxKey, sec, startSec, screenSrc, tapAt, lt, zoomExtra = 1) {
  const fg = pickClamp(F[clipKey], sec, startSec);
  const bx = pickBox(BOX[boxKey], sec, startSec);
  // Slight pad (4px) so zero gap can ever appear between the screen image and the black bezel mask
  const pad = 4;
  return \`
    <div class="full" style="transform:scale(\${zoomExtra.toFixed(4)});transform-origin:50% 52%">
      <div class="abs" style="left:\${(bx.x-pad).toFixed(1)}px;top:\${(bx.y-pad).toFixed(1)}px;width:\${(bx.w+pad*2).toFixed(1)}px;height:\${(bx.h+pad*2).toFixed(1)}px;overflow:hidden;border-radius:\${Math.round(bx.w*0.09)}px;background:#000">
        <img src="\${screenSrc}" style="width:100%;height:100%;object-fit:cover;display:block">
        \${tapAt > 0 ? ringOnlyHTML((bx.w+pad*2)/2, (bx.h+pad*2)*0.855, lt, tapAt) : ""}
      </div>
      <img class="full" src="\${fg}">
    </div>
  \`;
}

// ---------- HOME HERO: CREATIVE STUDIO FOR APPS ("home") ----------
function renderHome(t) {
  const segs = [[0, 3.9], [3.9, 6.6], [6.6, 9.4], [9.4, 12.9]];
  const flash = (dt) => dt >= 0 && dt < 0.14 ? \`<div class="full" style="background:#FFFFFF;opacity:\${((1-dt/0.14)*0.55).toFixed(2)};z-index:55"></div>\` : "";
  const brandPill = \`
    <div class="abs" style="left:18px;top:30px;display:flex;align-items:center;gap:8px;background:rgba(10,10,14,0.72);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,0.16);color:#fff;padding:5px 12px 5px 6px;border-radius:99px;z-index:45">
      \${studioMarkSVG(26)}
      <span style="font-weight:800;font-size:13px;letter-spacing:-0.01em">Creative Studio</span>
    </div>\`;
  const hud = t < 12.9 ? \`
    \${progressBar(segs, t, 15, 18, "#25F4EE")}
    \${brandPill}
    <div class="abs" style="right:18px;top:32px;background:rgba(254,44,85,0.92);color:#fff;font-size:12px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;padding:6px 11px;border-radius:99px;z-index:45;font-variant-numeric:tabular-nums">0:\${String(Math.floor(Math.min(t, 12.9))).padStart(2,"0")}</div>
  \` : "";

  if (t < 3.9) {
    // NATIVE LIP-SYNCED FOUNDER CLIP (0.00-3.90s locked 1:1 with hero-native.wav)
    const pop1 = springPop((t - 0.1) / 0.36);
    const pop2 = springPop((t - 1.75) / 0.36);
    return \`
      <img class="full" src="\${pickClamp(F.studioHero, t, 0)}" style="object-position:50% 30%">
      <div class="abs" style="left:0;right:0;top:0;height:210px;background:linear-gradient(180deg,rgba(0,0,0,0.32),rgba(0,0,0,0))"></div>
      <div class="abs" style="left:0;right:0;bottom:0;height:300px;background:linear-gradient(0deg,rgba(0,0,0,0.58),rgba(0,0,0,0))"></div>
      \${hud}
      <div class="abs" style="left:22px;right:22px;top:76px;display:flex;flex-direction:column;align-items:center;gap:8px;z-index:35">
        <div class="sticker" style="font-size:29px;transform:scale(\${pop1.toFixed(3)}) rotate(-1.5deg)">Got an app to promote?</div>
        <div class="sticker pink" style="font-size:23px;transform:scale(\${pop2.toFixed(3)}) rotate(1.3deg)">Build your TikTok ad in seconds</div>
      </div>
      <div class="abs" style="left:22px;right:22px;bottom:34px;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,0.7);z-index:35;display:flex;align-items:center;justify-content:space-between">
        <div><div style="font-weight:800;font-size:17px">Any app. Any vertical feed.</div><div style="font-size:13px;opacity:0.88">Drop screenshots → get a ready-to-post MP4</div></div>
      </div>
    \`;
  }

  if (t < 6.6) {
    // STEP 1: DROP ANY APP'S SCREENSHOTS INTO CREATIVE STUDIO
    const lt = t - 3.9;
    const pHead = springPop(lt / 0.34);
    const card1 = springPop((lt - 0.16) / 0.36);
    const card2 = springPop((lt - 0.36) / 0.36);
    const card3 = springPop((lt - 0.56) / 0.36);
    const badge = springPop((lt - 1.15) / 0.34);
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, lt, 0.2)}">
      <div class="full" style="background:rgba(10,10,16,0.72)"></div>
      \${hud}
      <div class="abs" style="left:26px;right:26px;top:102px;text-align:center;color:#fff;transform:translateY(\${(1-pHead)*20}px)">
        <div style="font-size:13px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#25F4EE;margin-bottom:8px">Step 1 · 10 seconds</div>
        <div style="font-family:Bricolage;font-weight:800;font-size:42px;line-height:1.02;letter-spacing:-0.03em">Drop in your<br>app screens</div>
      </div>
      <div class="abs studio-card" style="left:28px;right:28px;top:276px;height:470px;padding:24px;display:flex;flex-direction:column;justify-content:space-between">
        <div style="border:2px dashed rgba(255,255,255,0.26);border-radius:18px;padding:18px 14px;text-align:center;background:rgba(255,255,255,0.03)">
          <div style="font-size:15px;font-weight:700;color:#fff">Screenshots or screen recordings</div>
          <div style="font-size:12px;color:rgba(255,255,255,0.58);margin-top:3px">Fitness · Finance · E-commerce · SaaS · Any app</div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;align-items:end;margin:8px 0">
          <div style="transform:scale(\${card1.toFixed(3)}) rotate(-4deg);border-radius:14px;overflow:hidden;border:2px solid rgba(255,255,255,0.25);box-shadow:0 12px 24px rgba(0,0,0,0.45);aspect-ratio:9/19;background:#111">
            <img src="\${UI.photo}" style="width:100%;height:100%;object-fit:cover">
          </div>
          <div style="transform:scale(\${card2.toFixed(3)}) translateY(-10px);border-radius:14px;overflow:hidden;border:2px solid #25F4EE;box-shadow:0 16px 32px rgba(37,244,238,0.24);aspect-ratio:9/19;background:#111">
            <img src="\${UI.price}" style="width:100%;height:100%;object-fit:cover">
          </div>
          <div style="transform:scale(\${card3.toFixed(3)}) rotate(4deg);border-radius:14px;overflow:hidden;border:2px solid rgba(255,255,255,0.25);box-shadow:0 12px 24px rgba(0,0,0,0.45);aspect-ratio:9/19;background:#111">
            <img src="\${UI.sold}" style="width:100%;height:100%;object-fit:cover">
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:center;gap:8px;background:rgba(34,197,94,0.16);border:1px solid rgba(34,197,94,0.45);color:#86EFAC;font-weight:700;font-size:14px;padding:11px 14px;border-radius:12px;transform:scale(\${badge.toFixed(3)})">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>
          3 screens locked · UI never redrawn
        </div>
      </div>
      <div class="abs" style="left:28px;right:28px;top:780px;display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
        <div class="sticker dark" style="font-size:14px;padding:8px 14px">Works with any app</div>
        <div class="sticker cyan" style="font-size:14px;padding:8px 14px">100% real UI</div>
      </div>
      \${flash(lt)}
    \`;
  }

  if (t < 9.4) {
    // STEP 2: PICK A LIVE FORMAT & AUTO-WRITE THE AD
    const lt = t - 6.6;
    const pHead = springPop(lt / 0.32);
    const activeIdx = lt < 0.85 ? 0 : lt < 1.65 ? 1 : 2;
    const pct = Math.min(100, Math.round(easeInOut(lt / 2.55) * 100));
    const cards = [
      // Static frame so zero unsynced lip movement appears in the thumbnail card
      { label: "Creator review", img: F.creatorHook[Math.min(15, F.creatorHook.length - 1)], idx: 0 },
      { label: "Story POV", img: pickClamp(F.storyCloset, lt, 0.4), idx: 1 },
      { label: "How-to 3 steps", img: pick(F.creatorBroll, lt, 1.0), idx: 2 },
    ];
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, lt, 2.2)}">
      <div class="full" style="background:rgba(10,10,16,0.78)"></div>
      \${hud}
      <div class="abs" style="left:26px;right:26px;top:102px;text-align:center;color:#fff;transform:translateY(\${(1-pHead)*20}px)">
        <div style="font-size:13px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#FE2C55;margin-bottom:8px">Step 2 · Pick a style</div>
        <div style="font-family:Bricolage;font-weight:800;font-size:40px;line-height:1.02;letter-spacing:-0.03em">Live formats<br>built for TikTok</div>
      </div>
      <div class="abs" style="left:20px;right:20px;top:290px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">
        \${cards.map((c) => {
          const sel = c.idx === activeIdx;
          return \`<div style="border-radius:18px;overflow:hidden;border:\${sel ? "3px solid #25F4EE" : "1.5px solid rgba(255,255,255,0.18)"};background:#111;transform:translateY(\${sel ? -10 : 0}px) scale(\${sel ? 1.03 : 0.96});box-shadow:\${sel ? "0 18px 40px rgba(37,244,238,0.28)" : "0 10px 24px rgba(0,0,0,0.4)"};transition:none">
            <div style="aspect-ratio:9/16;position:relative;overflow:hidden">
              <img src="\${c.img}" style="width:100%;height:100%;object-fit:cover">
              \${sel ? \`<div style="position:absolute;top:8px;right:8px;width:22px;height:22px;border-radius:99px;background:#25F4EE;display:grid;place-items:center"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#09090D" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div>\` : ""}
            </div>
            <div style="padding:10px 6px;text-align:center;font-size:12px;font-weight:800;color:\${sel ? "#25F4EE" : "rgba(255,255,255,0.85)"};background:#111118">\${c.label}</div>
          </div>\`;
        }).join("")}
      </div>
      <div class="abs studio-card" style="left:28px;right:28px;top:650px;padding:20px 22px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div style="font-size:15px;font-weight:800;color:#fff">\${pct < 60 ? "Writing hook & captions…" : pct < 95 ? "Locking real UI frames…" : "Running design audit…"}</div>
          <div style="font-size:15px;font-weight:800;color:#25F4EE;font-variant-numeric:tabular-nums">\${pct}%</div>
        </div>
        <div style="height:10px;border-radius:99px;background:rgba(255,255,255,0.12);overflow:hidden">
          <div style="height:100%;width:\${pct}%;border-radius:99px;background:linear-gradient(90deg,#25F4EE,#FE2C55)"></div>
        </div>
        <div style="font-size:12px;color:rgba(255,255,255,0.62);margin-top:12px;display:flex;gap:14px">
          <span>✓ Built from scratch</span><span>✓ Zero hallucinated copy</span>
        </div>
      </div>
      \${flash(lt)}
    \`;
  }

  if (t < 12.9) {
    // STEP 3: FINISHED AD + DESIGN AUDIT PASSED! (No talking face inside preview phone)
    const lt = t - 9.4;
    const secondShot = lt >= 1.75;
    const popBadge = springPop((lt - 0.15) / 0.36);
    const phScale = 0.94 + easeOut(lt / 0.35) * 0.06;
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, lt, 4.0)}">
      <div class="full" style="background:rgba(8,8,12,0.58)"></div>
      \${confettiHTML(lt, 440, ["#25F4EE", "#FE2C55", "#FFFFFF", "#22C55E"])}
      \${hud}
      <div class="abs" style="left:24px;right:24px;top:92px;display:flex;flex-direction:column;align-items:center;gap:6px;z-index:35">
        <div class="sticker" style="background:#22C55E;color:#fff;font-size:21px;display:inline-flex;align-items:center;gap:8px;transform:scale(\${popBadge.toFixed(3)})">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>
          Design audit passed
        </div>
        <div style="font-size:13px;font-weight:700;color:rgba(255,255,255,0.88);text-shadow:0 2px 8px rgba(0,0,0,0.6)">Pixel-checked · Ready to post on TikTok</div>
      </div>
      <div class="phone-frame" style="left:110px;top:174px;width:320px;height:692px;transform:scale(\${phScale.toFixed(3)})">
        <div class="phone-inner" style="position:relative">
          \${secondShot
            ? \`<div style="position:relative;width:100%;height:100%;overflow:hidden">
                <div style="position:absolute;left:-116px;top:-142px;width:540px;height:960px;transform:scale(0.708);transform-origin:center center">
                  \${povCompositeHTML("povRoom", "room", lt - 1.75, 2.2, UI.sold, -1, lt - 1.75, 1)}
                </div>
                <div style="position:absolute;left:0;right:0;top:0;height:96px;background:linear-gradient(180deg,rgba(0,0,0,0.55),rgba(0,0,0,0))"></div>
                <div style="position:absolute;top:24px;left:12px;right:12px;text-align:center;font-family:Bricolage;font-weight:800;font-size:21px;color:#fff;text-shadow:0 2px 10px rgba(0,0,0,0.8)">Sold for $45 · Zero fee</div>
                <div style="position:absolute;bottom:24px;left:16px;right:16px;text-align:center"><span class="sticker coral" style="font-size:14px;padding:5px 11px">Generated in seconds</span></div>
              </div>\`
            : \`<div style="position:relative;width:100%;height:100%;overflow:hidden">
                <div style="position:absolute;left:-116px;top:-142px;width:540px;height:960px;transform:scale(0.708);transform-origin:center center">
                  \${povCompositeHTML("povCafe", "cafe", lt, 0.3, UI.photo, -1, lt, 1)}
                </div>
                <div style="position:absolute;left:0;right:0;top:0;height:96px;background:linear-gradient(180deg,rgba(0,0,0,0.55),rgba(0,0,0,0))"></div>
                <div style="position:absolute;top:24px;left:12px;right:12px;text-align:center;font-family:Bricolage;font-weight:800;font-size:19px;color:#fff;text-shadow:0 2px 10px rgba(0,0,0,0.8)">So I sold what I never wear</div>
              </div>\`
          }
        </div>
      </div>
      \${flash(lt)}
    \`;
  }

  return ctaStudioHTML(t - 12.9);
}

// ---------- TEMPLATE 1: CREATOR REVIEW ("in-use") ----------
function renderInUse(t) {
  const segs = [[0, 4.0], [4.0, 6.3], [6.3, 8.55], [8.55, 10.7], [10.7, 13.85]];
  const stopT = 10.7;
  const shown = Math.min(t, stopT);
  const done = t >= stopT;
  const swText = \`0:\${String(Math.floor(shown)).padStart(2,"0")}.\${Math.floor((shown%1)*10)}\`;
  const flash = (dt) => dt >= 0 && dt < 0.16 ? \`<div class="full" style="background:#FFFFFF;opacity:\${((1-dt/0.16)*0.6).toFixed(2)};z-index:55"></div>\` : "";
  const hud = t < 13.85 ? \`
    \${progressBar(segs, t, 15, 18)}
    <div class="abs" style="left:18px;top:32px;background:rgba(12,12,16,0.58);backdrop-filter:blur(10px);color:#fff;font-size:13px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;padding:6px 13px 7px;border-radius:99px;z-index:40">App review</div>
    <div class="abs" style="right:18px;top:30px;display:flex;align-items:center;gap:6px;background:\${done?"#E8472B":"rgba(12,12,16,0.58)"};backdrop-filter:blur(10px);color:#fff;font-size:17px;font-weight:800;padding:5px 13px 6px;border-radius:99px;font-variant-numeric:tabular-nums;z-index:40;transform:scale(\${done ? springPop((t-stopT)/0.3) : 1})">
      <svg width="14" height="14" viewBox="0 0 24 24"><circle cx="12" cy="13" r="8" fill="none" stroke="#fff" stroke-width="2.6"/><path d="M12 13V9M9.5 2.5h5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>\${swText}
    </div>
  \` : "";

  if (t < 4.0) {
    // NATIVE LIP-SYNCED CREATOR HOOK (0.00-4.00s locked 1:1 with hook-native.wav)
    const pop1 = springPop((t - 0.16) / 0.36);
    const pop2 = springPop((t - 1.55) / 0.36);
    return \`
      <img class="full" src="\${pickClamp(F.creatorHook, t, 0)}" style="object-position:50% 35%">
      <div class="abs" style="left:0;right:0;top:0;height:190px;background:linear-gradient(180deg,rgba(0,0,0,0.28),rgba(0,0,0,0))"></div>
      <div class="abs" style="left:0;right:0;bottom:0;height:280px;background:linear-gradient(0deg,rgba(0,0,0,0.44),rgba(0,0,0,0))"></div>
      \${hud}
      <div class="abs" style="left:26px;right:26px;top:78px;display:flex;flex-direction:column;align-items:center;gap:8px;z-index:30">
        <div class="sticker" style="font-size:28px;transform:scale(\${pop1.toFixed(3)}) rotate(-1.5deg)">i tried selling my jacket</div>
        <div class="sticker coral" style="font-size:24px;transform:scale(\${pop2.toFixed(3)}) rotate(1.2deg)">on Reloop in 10 seconds</div>
      </div>
      <div class="abs" style="left:22px;bottom:34px;display:flex;align-items:center;gap:10px;color:#fff;text-shadow:0 2px 10px rgba(0,0,0,0.6);z-index:30">
        <div style="width:36px;height:36px;border-radius:99px;background:#E8472B;display:grid;place-items:center;font-weight:800;font-size:16px">M</div>
        <div><div style="font-weight:800;font-size:15px">@maya.finds</div><div style="font-size:12px;opacity:0.86">testing viral resale apps</div></div>
      </div>
    \`;
  }

  if (t < 10.7) {
    // REAL LIVE-ACTION B-ROLL + IPHONE UI DEMO + STATIC CREATOR AVATAR PiP (zero unsynced lips!)
    const idx = t < 6.3 ? 0 : t < 8.55 ? 1 : 2;
    const lt = idx === 0 ? t - 4.0 : idx === 1 ? t - 6.3 : t - 8.55;
    const cap = idx === 0 ? "two quick pics" : idx === 1 ? "set it at $45 · zero fee" : "and… publish";
    const src = idx === 0 ? UI.photo : idx === 1 ? UI.price : pubSrc(lt);
    const prevSrc = idx === 1 ? UI.photo : idx === 2 ? UI.price : null;
    const slide = idx > 0 ? (1 - easeOut(lt / 0.28)) : 0;
    const tapAt = idx === 0 ? 1.25 : idx === 1 ? 1.2 : 0.72;
    const zoom = lt > tapAt - 0.1 && lt < tapAt + 0.55 ? 1 + 0.07 * Math.sin(clamp((lt - tapAt + 0.1) / 0.65) * Math.PI) : 1;
    const phW = 310, phH = 671, phX = (W - phW) / 2, phY = 178 + (1 - easeOut(lt / 0.28)) * (idx === 0 ? 70 : 0);
    const capPop = springPop(lt / 0.3);
    const pipImg = t > 9.3 ? F.creatorVerdict[Math.min(72, F.creatorVerdict.length - 1)] : F.creatorHook[Math.min(15, F.creatorHook.length - 1)];
    return \`
      <img class="full" src="\${pickClamp(F.creatorBroll, t - 4.0, 0)}">
      <div class="full" style="background:rgba(10,10,14,0.34)"></div>
      <div class="phone-frame" style="left:\${phX}px;top:\${phY}px;width:\${phW}px;height:\${phH}px;transform:scale(\${zoom.toFixed(4)});transform-origin:50% 80%">
        <div class="phone-inner">
          \${prevSrc && slide > 0.01 ? \`<img src="\${prevSrc}" style="transform:translateY(\${(-30*(1-slide)).toFixed(1)}%)">\` : ""}
          <img src="\${src}" style="transform:translateY(\${(slide*100).toFixed(1)}%)">
        </div>
        \${tapHTML(phW/2, phH - 102, lt, tapAt - 0.45, tapAt)}
      </div>
      \${hud}
      <div class="abs" style="left:24px;right:24px;top:92px;display:flex;justify-content:center;z-index:35">
        <div class="sticker" style="font-size:26px;transform:scale(\${capPop.toFixed(3)}) rotate(\${idx%2?1.2:-1.2}deg)">\${cap}</div>
      </div>
      <div class="pip-creator"><img src="\${pipImg}"></div>
      <div class="pip-dot"></div>
      \${flash(lt)}
    \`;
  }

  if (t < 13.85) {
    // NATIVE LIP-SYNCED VERDICT CLIP (10.70-13.85s locked 1:1 with verdict-native.wav from 0.80s..3.95s)
    const lt = t - 10.7;
    const pop1 = springPop((lt - 0.55) / 0.34);
    const pop2 = springPop((lt - 2.1) / 0.34);
    const cardP = springPop((lt - 0.1) / 0.42);
    return \`
      <img class="full" src="\${pickClamp(F.creatorVerdict, lt, 0.80)}" style="object-position:50% 30%">
      <div class="abs" style="left:0;right:0;top:0;height:210px;background:linear-gradient(180deg,rgba(0,0,0,0.28),rgba(0,0,0,0))"></div>
      <div class="abs" style="left:0;right:0;bottom:0;height:280px;background:linear-gradient(0deg,rgba(0,0,0,0.44),rgba(0,0,0,0))"></div>
      \${confettiHTML(lt - 0.45, 650, ["#E8472B", "#FFFFFF", "#FFC93C", "#25F4EE"], 425)}
      \${hud}
      <div class="abs" style="left:24px;right:24px;top:78px;display:flex;flex-direction:column;align-items:center;gap:8px;z-index:35">
        <div class="sticker coral" style="font-size:32px;transform:scale(\${pop1.toFixed(3)}) rotate(-1.5deg)">ok it sold for $45</div>
        <div class="sticker" style="font-size:21px;transform:scale(\${pop2.toFixed(3)}) rotate(1.4deg)">and zero selling fee?!</div>
      </div>
      <div class="phone-frame" style="right:20px;bottom:26px;width:142px;height:307px;padding:4px;border-radius:20px;transform:translateY(\${(1-cardP)*120}px) rotate(3deg);z-index:35">
        <div class="phone-inner" style="border-radius:16px"><img src="\${UI.sold}"></div>
      </div>
      <div class="abs" style="left:22px;bottom:34px;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,0.7);z-index:35">
        <div style="font-weight:800;font-size:15px">@maya.finds</div>
        <div style="font-size:13px;opacity:0.92;font-weight:600">genuinely keeping this app</div>
      </div>
      \${flash(lt)}
    \`;
  }

  return ctaReloopHTML(t - 13.85);
}

// ---------- TEMPLATE 2: PROBLEM TO SOLUTION STORY ("everyday") ----------
function renderEveryday(t) {
  if (t < 3.2) {
    // REAL LIVE-ACTION OVERFLOWING CLOSET HOOK!
    const p1 = springPop(t / 0.35);
    const p2 = springPop((t - 0.35) / 0.35);
    return \`
      <img class="full" src="\${pickClamp(F.storyCloset, t, 0)}">
      <div class="abs" style="left:0;right:0;top:0;height:400px;background:linear-gradient(180deg,rgba(0,0,0,0.52),rgba(0,0,0,0))"></div>
      <div class="abs" style="left:28px;right:28px;top:155px;text-align:center;color:#FFFFFF;font-family:Bricolage;font-weight:800;font-size:58px;line-height:0.98;letter-spacing:-0.03em;text-shadow:0 4px 26px rgba(0,0,0,0.58)">
        <div style="transform:translateY(\${(1-p1)*28}px);opacity:\${clamp(p1*1.4)}">Closet full.</div>
        <div style="transform:translateY(\${(1-p2)*28}px);opacity:\${clamp(p2*1.4)};margin-top:6px">Nothing to wear.</div>
      </div>
    \`;
  }

  if (t < 13.0) {
    const scenes = [
      { a: 3.2, b: 6.0, clip: "povCafe", box: "cafe", start: 0.0, src: () => UI.photo, cap: "So I sold what I never wear", sub: "", tap: 1.45, conf: false, z: 1.0 },
      { a: 6.0, b: 8.6, clip: "povRoom", box: "room", start: 0.0, src: () => UI.price, cap: "Priced it in seconds", sub: "", tap: 1.35, conf: false, z: 1.0 },
      { a: 8.6, b: 11.0, clip: "povCafe", box: "cafe", start: 3.0, src: (lt) => pubSrc(lt), cap: "Listed before my coffee", sub: "", tap: 0.72, conf: false, z: 1.09 },
      { a: 11.0, b: 13.0, clip: "povRoom", box: "room", start: 3.0, src: () => UI.sold, cap: "Sold for $45", sub: "Zero selling fee", tap: -1, conf: true, z: 1.08 },
    ];
    const s = scenes.find((x) => t >= x.a && t < x.b);
    const lt = t - s.a;
    const pCap = springPop(lt / 0.34);
    return \`
      \${povCompositeHTML(s.clip, s.box, lt, s.start, s.src(lt), s.tap, lt, s.z)}
      \${s.conf ? confettiHTML(lt, 440) : ""}
      <div class="abs" style="left:0;right:0;top:0;height:280px;background:linear-gradient(180deg,rgba(0,0,0,0.62),rgba(0,0,0,0))"></div>
      <div class="abs" style="left:28px;right:28px;top:62px;text-align:center;color:#FFFFFF;text-shadow:0 3px 20px rgba(0,0,0,0.58);transform:translateY(\${(1-pCap)*18}px);opacity:\${clamp(pCap*1.6)}">
        <div style="font-family:Bricolage;font-weight:800;font-size:\${s.conf?48:36}px;line-height:1.04;letter-spacing:-0.025em">\${s.cap}</div>
        \${s.sub ? \`<div style="font-size:21px;font-weight:600;margin-top:6px;opacity:0.95">\${s.sub}</div>\` : ""}
      </div>
    \`;
  }

  return ctaReloopHTML(t - 13.0);
}

// ---------- TEMPLATE 3: HOW-TO TUTORIAL ("steps") ----------
function renderSteps(t) {
  const segs = [[2.8, 5.6], [5.6, 8.4], [8.4, 11.0]];
  const stepTopBar = (idx, fill) => \`
    <div class="abs" style="left:24px;right:24px;top:18px;display:flex;gap:8px;z-index:40">
      \${[0,1,2].map(i => \`<div style="flex:1;height:5.5px;border-radius:99px;background:rgba(255,255,255,0.22);overflow:hidden">
        <div style="height:100%;width:\${((i < idx ? 1 : i === idx ? fill : 0)*100).toFixed(1)}%;background:#E8472B;border-radius:99px"></div>
      </div>\`).join("")}
    </div>\`;

  if (t < 2.8) {
    const p = springPop(t / 0.4);
    const phY = 472 + (1 - easeOut(t / 0.55)) * 120;
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, t, 0)}">
      <div class="full" style="background:rgba(248,244,238,0.52)"></div>
      <div class="phone-frame" style="left:110px;top:\${phY}px;width:320px;height:692px">
        <div class="phone-inner"><img src="\${UI.photo}"></div>
      </div>
      <div class="abs" style="left:0;right:0;top:0;height:430px;background:#19162B;border-radius:0 0 36px 36px;padding:42px 32px 32px;display:flex;flex-direction:column;justify-content:flex-end;box-shadow:0 20px 50px rgba(0,0,0,0.32)">
        <div class="abs" style="right:18px;top:16px;font-family:Bricolage;font-weight:800;font-size:210px;line-height:0.8;color:#E8472B;opacity:0.2">3</div>
        <div style="display:inline-block;width:fit-content;background:#E8472B;color:#fff;font-size:14px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;padding:6px 14px 7px;border-radius:99px;margin-bottom:16px;transform:scale(\${p.toFixed(3)});transform-origin:left">How to · 3 steps</div>
        <div style="font-family:Bricolage;font-weight:800;font-size:48px;line-height:1.0;letter-spacing:-0.03em;color:#FFFFFF;transform:translateY(\${(1-p)*22}px)">How to sell clothes you never wear</div>
      </div>
    \`;
  }

  if (t < 11.0) {
    const idx = t < 5.6 ? 0 : t < 8.4 ? 1 : 2;
    const [a, b] = segs[idx];
    const lt = t - a;
    const fill = clamp(lt / (b - a));
    const title = idx === 0 ? "Snap a photo" : idx === 1 ? "Set your price" : "Publish it";
    const src = idx === 0 ? UI.photo : idx === 1 ? UI.price : pubSrc(lt);
    const prevSrc = idx === 1 ? UI.photo : idx === 2 ? UI.price : null;
    const slide = idx > 0 ? 1 - easeOut(lt / 0.3) : 0;
    const pop = springPop(lt / 0.34);
    const tapAt = idx === 0 ? 1.35 : idx === 1 ? 1.3 : 0.72;
    const phW = 304, phH = 658, phX = (W - phW) / 2, phY = 232;
    const zoom = lt > tapAt - 0.1 && lt < tapAt + 0.55 ? 1 + 0.06 * Math.sin(clamp((lt - tapAt + 0.1) / 0.65) * Math.PI) : 1;
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, t - 2.8, 0.5)}">
      <div class="full" style="background:rgba(248,244,238,0.48)"></div>
      <div class="phone-frame" style="left:\${phX}px;top:\${phY}px;width:\${phW}px;height:\${phH}px;transform:scale(\${zoom.toFixed(4)});transform-origin:50% 82%">
        <div class="phone-inner">
          \${prevSrc && slide > 0.01 ? \`<img src="\${prevSrc}" style="transform:translateX(\${(-30*(1-slide)).toFixed(1)}%)">\` : ""}
          <img src="\${src}" style="transform:translateX(\${(slide*100).toFixed(1)}%)">
        </div>
        \${tapHTML(phW/2, phH - 100, lt, tapAt - 0.45, tapAt)}
      </div>
      <div class="abs" style="left:0;right:0;top:0;height:186px;background:#19162B;border-radius:0 0 32px 32px;padding:42px 28px 20px;display:flex;align-items:center;gap:18px;box-shadow:0 16px 40px rgba(0,0,0,0.28)">
        \${stepTopBar(idx, fill)}
        <div style="flex:none;width:78px;height:78px;border-radius:99px;background:#E8472B;color:#fff;display:grid;place-items:center;font-family:Bricolage;font-weight:800;font-size:48px;transform:scale(\${pop.toFixed(3)}) rotate(\${((1-pop)*-16).toFixed(1)}deg)">\${idx+1}</div>
        <div>
          <div style="font-size:13px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:rgba(255,255,255,0.65);margin-bottom:4px">Step \${idx+1} of 3</div>
          <div style="font-family:Bricolage;font-weight:800;font-size:36px;line-height:1.0;color:#fff;letter-spacing:-0.025em">\${title}</div>
        </div>
      </div>
    \`;
  }

  if (t < 13.0) {
    const lt = t - 11.0;
    const pop = springPop(lt / 0.38);
    return \`
      <img class="full" src="\${pick(F.creatorBrollBlur, t - 2.8, 1.0)}">
      <div class="full" style="background:rgba(232,71,43,0.16)"></div>
      \${confettiHTML(lt, 480, ["#19162B", "#FFFFFF", "#FFC93C", "#22C55E"])}
      <div class="phone-frame" style="left:118px;top:232px;width:304px;height:658px;transform:scale(\${(0.96+pop*0.04).toFixed(3)})">
        <div class="phone-inner"><img src="\${UI.sold}"></div>
      </div>
      <div class="abs" style="left:0;right:0;top:0;height:186px;background:#19162B;border-radius:0 0 32px 32px;padding:42px 28px 20px;display:flex;align-items:center;gap:18px;box-shadow:0 16px 40px rgba(0,0,0,0.28)">
        \${stepTopBar(3, 1)}
        <div style="flex:none;width:78px;height:78px;border-radius:99px;background:#22C55E;display:grid;place-items:center;transform:scale(\${pop.toFixed(3)})">
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>
        </div>
        <div>
          <div style="font-family:Bricolage;font-weight:800;font-size:40px;line-height:1.0;color:#fff;letter-spacing:-0.025em">Sold for $45</div>
          <div style="font-size:19px;color:rgba(255,255,255,0.78);margin-top:4px;font-weight:600">Zero selling fee</div>
        </div>
      </div>
    \`;
  }

  return ctaReloopHTML(t - 13.0);
}

window.renderFrame = async (id, t) => {
  stage.innerHTML =
    id === "home" ? renderHome(t) :
    id === "in-use" ? renderInUse(t) :
    id === "everyday" ? renderEveryday(t) :
    renderSteps(t);
  // Ensure every dynamically swapped file:// frame is decoded before screenshot!
  const imgs = Array.from(stage.querySelectorAll("img"));
  await Promise.all(imgs.map((img) => img.complete ? Promise.resolve() : new Promise((res) => { img.onload = img.onerror = res; })));
};
</script>
</body>
</html>`;

  const browser = await chromium.launch({
    executablePath: findChrome(),
    args: ["--allow-file-access-from-files", "--disable-web-security"],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  // Load via a local HTML file so file:// image references are allowed without cross-origin blocks
  const htmlPath = path.join(workRoot, "stage.html");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(htmlPath, htmlDoc, "utf8");
  await page.goto("file://" + htmlPath, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);

  const only = process.argv.slice(2);
  const ids = only.length ? only : ["home", "in-use", "everyday", "steps"];
  const posterSecs = { home: "1.2", "in-use": "1.2", everyday: "4.5", steps: "4.2" };

  for (const id of ids) {
    const tmp = path.join(workRoot, `out-${id}`);
    mkdirSync(tmp, { recursive: true });
    const t0 = Date.now();
    const totalFrames = Math.round(DURATIONS[id] * FPS);
    for (let f = 0; f < totalFrames; f++) {
      await page.evaluate(async ([vid, time]) => { await window.renderFrame(vid, time); }, [id, f / FPS]);
      await page.screenshot({ path: path.join(tmp, `${String(f).padStart(4, "0")}.jpg`), type: "jpeg", quality: 91 });
    }
    const mp4 = path.join(outDir, `${id}.mp4`);
    const jpg = path.join(outDir, `${id}.jpg`);
    execFileSync("ffmpeg", [
      "-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(tmp, "%04d.jpg"),
      "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-an", "-movflags", "+faststart", mp4,
    ]);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", posterSecs[id], "-i", mp4, "-frames:v", "1", "-q:v", "2", jpg]);
    console.log(`Rendered public/previews/${id}.mp4 (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  await browser.close();
  rmSync(workRoot, { recursive: true, force: true });
  for (const tmp of ["_pub_before.png", "_pub_busy.png", "_pub_live.png"]) {
    const p = path.resolve("demo/screens", tmp);
    if (existsSync(p)) unlinkSync(p);
  }
  console.log(`All 4 live-action previews done in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
