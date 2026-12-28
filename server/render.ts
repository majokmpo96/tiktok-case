import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderMedia, renderStill, selectComposition, type CancelSignal } from "@remotion/renderer";
import { scenes, stepBeats } from "../src/timeline";
import type { AdProps } from "../src/video/Ad";
import { abs } from "./media";

import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";

/** The memory this container may use (its cgroup limit), not the host's. */
function memoryMb() {
  for (const f of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try { const n = Number(readFileSync(f, "utf8").trim()); if (n > 0 && n < 2 ** 50) return n / 2 ** 20; } catch { /* not this cgroup version */ }
  }
  return os.totalmem() / 2 ** 20;
}
/**
 * Measured with one tab, a render peaks near 2.6 GB for the whole server (browser, video reader, encoder, server); each
 * extra tab adds about 200 MB and saves about a third of the time. So: one tab below 4 GB, two from 4 GB, three from
 * 8 GB. RENDER_CONCURRENCY and VIDEO_CACHE_MB still override.
 */
const MEM = memoryMb();
const SIZE = MEM < 4000 ? { tabs: 1, cache: 128 } : MEM < 8000 ? { tabs: 2, cache: 192 } : { tabs: 3, cache: 384 };
const TABS: number | "100%" = process.env.RENDER_CONCURRENCY ? Number(process.env.RENDER_CONCURRENCY) : SIZE.tabs;
const CACHE = Number(process.env.VIDEO_CACHE_MB ?? SIZE.cache) * 1024 * 1024;
console.log(`Render: ${Math.round(MEM)} MB of memory and ${os.cpus().length} CPUs, so ${TABS} tab(s) and a ${CACHE / 2 ** 20} MB frame cache`);
const findPreinstalledBrowser = () => {
  const opt = "/opt/pw-browsers/chromium_headless_shell";
  if (existsSync(opt)) return opt;
  const pwRoot = "/ms-playwright";
  if (existsSync(pwRoot)) {
    for (const d of readdirSync(pwRoot)) {
      if (d.startsWith("chromium_headless_shell-")) {
        const bin = path.join(pwRoot, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
        if (existsSync(bin)) return bin;
      }
    }
  }
  return null;
};
const browserExecutable = process.env.BROWSER_EXECUTABLE ?? findPreinstalledBrowser();
let site: Promise<string> | null = null;
// Images bundle the video code when they are built (server/bundle.ts). Elsewhere it is bundled on first use.
const prebuilt = process.env.REMOTION_BUNDLE && existsSync(path.join(process.env.REMOTION_BUNDLE, "index.html")) ? path.resolve(process.env.REMOTION_BUNDLE) : null;
export const prepare = () => (site ??= prebuilt ? Promise.resolve(prebuilt) : bundle({ entryPoint: path.resolve("src/video/index.tsx") }));

export async function render(props: AdProps, out: string, onProgress: (p: number) => void, cancelSignal?: CancelSignal) {
  const serveUrl = await prepare();
  const composition = await selectComposition({ serveUrl, id: "ad", inputProps: props, browserExecutable });
  const go = (concurrency: number | "100%") => renderMedia({
    serveUrl, composition, inputProps: props, browserExecutable, codec: "h264", crf: 16, colorSpace: "bt709", imageFormat: "jpeg", jpegQuality: 100, x264Preset: "veryfast",
    offthreadVideoCacheSizeInBytes: CACHE, timeoutInMilliseconds: 120_000,
    muted: false, concurrency, outputLocation: abs(out), onProgress: ({ progress }) => onProgress(progress), cancelSignal,
  });
  try { await go(TABS); }
  catch (e) {
    if (TABS === 1 || /cancel/i.test(String((e as Error)?.message))) throw e;
    // A tab that ran out of memory or time: once more, one tab at a time.
    console.error("Render failed, trying again with one tab:", (e as Error)?.message?.split("\n")[0]);
    onProgress(0);
    await go(1);
  }
}

/** One JPEG with a still from every scene, for the agent to look at. */
export async function storyboard(props: AdProps): Promise<string> {
  const serveUrl = await prepare();
  const composition = await selectComposition({ serveUrl, id: "ad", inputProps: props, browserExecutable });
  const frames = scenes(props.plan).map((s) => s.from + (s.type === "step" ? stepBeats(s.step).tap - 1 : Math.min(s.frames - 1, 45)));
  // One browser and one still at a time, to fit small servers.
  const browser = await openBrowser("chrome", { browserExecutable });
  const stills: Buffer[] = [];
  try {
    for (const frame of frames) {
      const { buffer } = await renderStill({ serveUrl, composition, inputProps: props, puppeteerInstance: browser, frame, output: null, imageFormat: "jpeg", jpegQuality: 90, scale: 1 / 3 });
      stills.push(buffer!);
    }
  } finally { await browser.close({ silent: true }); }
  const sheet = sharp({ create: { width: 360 * stills.length, height: 640, channels: 3, background: "#000" } });
  return (await sheet.composite(stills.map((input, i) => ({ input, left: 360 * i, top: 0 }))).jpeg({ quality: 85 }).toBuffer()).toString("base64");
}
