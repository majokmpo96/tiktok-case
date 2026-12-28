import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { scenes, stepBeats } from "../src/timeline";
import type { AdProps } from "../src/video/Ad";
import { abs } from "./media";

import { readdirSync } from "node:fs";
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

export async function render(props: AdProps, out: string, onProgress: (p: number) => void) {
  const serveUrl = await prepare();
  const composition = await selectComposition({ serveUrl, id: "ad", inputProps: props, browserExecutable });
  await renderMedia({
    serveUrl, composition, inputProps: props, browserExecutable, codec: "h264", crf: 16, colorSpace: "bt709", imageFormat: "jpeg", jpegQuality: 100, x264Preset: "veryfast",
    offthreadVideoCacheSizeInBytes: Number(process.env.VIDEO_CACHE_MB ?? 512) * 1024 * 1024,
    muted: false, concurrency: process.env.RENDER_CONCURRENCY ? Number(process.env.RENDER_CONCURRENCY) : "100%", outputLocation: abs(out), onProgress: ({ progress }) => onProgress(progress),
  });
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
