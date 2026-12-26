/** Bundles the video code ahead of time, so a server doesn't spend its first minute and memory on it. */
import path from "node:path";
import { bundle } from "@remotion/bundler";

const out = path.resolve(process.argv[2] ?? "remotion-bundle");
await bundle({ entryPoint: path.resolve("src/video/index.tsx"), outDir: out });
console.log(`Video bundle written to ${out}`);
