/**
 * Mixes natural scene-synced voiceovers (gemini-3.8-flash-tts) and original instrumental
 * background music (lyria-4) into all 4 preview MP4s in public/previews/, with gentle EQ,
 * sidechain ducking, loudness normalization (-14 LUFS), and lossless video stream copy.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const work = mkdtempSync(path.join(tmpdir(), "mix-av-"));

const probeDur = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { encoding: "utf8" }).trim());

const VIDEOS = [
  {
    id: "home",
    totalSec: 15.2,
    music: "demo/audio/music-home.mp3",
    musicStart: 8.0,
    musicVol: 0.24,
    lines: [
      { file: "demo/audio/hero-native.wav", at: 0.00, maxDur: 3.90, native: true },
      { file: "demo/audio/home-2.wav", at: 4.00, maxDur: 2.52 },
      { file: "demo/audio/home-3.wav", at: 6.70, maxDur: 2.60 },
      { file: "demo/audio/home-4.wav", at: 9.50, maxDur: 3.25 },
      { file: "demo/audio/home-5.wav", at: 13.00, maxDur: 2.05 },
    ],
  },
  {
    id: "in-use",
    totalSec: 15.2,
    music: "demo/audio/music-inuse.mp3",
    musicStart: 6.0,
    musicVol: 0.23,
    lines: [
      { file: "demo/audio/hook-native.wav", at: 0.00, maxDur: 4.00, native: true },
      { file: "demo/audio/inuse-2.wav", at: 4.15, maxDur: 2.00 },
      { file: "demo/audio/inuse-3.wav", at: 6.38, maxDur: 2.08 },
      { file: "demo/audio/inuse-4.wav", at: 8.65, maxDur: 1.90 },
      { file: "demo/audio/verdict-native.wav", at: 10.70, maxDur: 3.15, native: true },
      { file: "demo/audio/inuse-6.wav", at: 13.92, maxDur: 1.15 },
    ],
  },
  {
    id: "everyday",
    totalSec: 14.4,
    music: "demo/audio/music-everyday.mp3",
    musicStart: 10.0,
    musicVol: 0.25,
    lines: [
      { file: "demo/audio/every-1.wav", at: 0.15, maxDur: 2.95 },
      { file: "demo/audio/every-2.wav", at: 3.30, maxDur: 2.55 },
      { file: "demo/audio/every-3.wav", at: 6.10, maxDur: 2.35 },
      { file: "demo/audio/every-4.wav", at: 8.70, maxDur: 2.15 },
      { file: "demo/audio/every-5.wav", at: 11.00, maxDur: 2.00 },
      { file: "demo/audio/every-6.wav", at: 13.12, maxDur: 1.18 },
    ],
  },
  {
    id: "steps",
    totalSec: 14.4,
    music: "demo/audio/music-steps.mp3",
    musicStart: 8.0,
    musicVol: 0.23,
    lines: [
      { file: "demo/audio/steps-1.wav", at: 0.12, maxDur: 2.65 },
      { file: "demo/audio/steps-2.wav", at: 2.95, maxDur: 2.50 },
      { file: "demo/audio/steps-3.wav", at: 5.75, maxDur: 2.50 },
      { file: "demo/audio/steps-4.wav", at: 8.55, maxDur: 2.30 },
      { file: "demo/audio/steps-5.wav", at: 11.05, maxDur: 1.95 },
      { file: "demo/audio/steps-6.wav", at: 13.18, maxDur: 1.10 },
    ],
  },
];

function prepLine(src, outPath, maxDur, native = false) {
  if (native) {
    // Keep native lip-synced Omni Flash audio 100% sample-locked: no silence trim, no tempo shift!
    const rawDur = probeDur(src);
    const clipDur = Math.min(rawDur, maxDur);
    const filters = [
      `atrim=0:${clipDur.toFixed(4)}`,
      "asetpts=PTS-STARTPTS",
      "highpass=f=85",
      "afade=t=in:st=0:d=0.02",
      `afade=t=out:st=${Math.max(0.05, clipDur - 0.025).toFixed(4)}:d=0.025`,
    ];
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", src, "-af", filters.join(","), "-ar", "48000", "-ac", "2", outPath]);
    return { rawDur, finalDur: probeDur(outPath), tempo: 1.0 };
  }
  const trimmed = outPath.replace(/\.wav$/, "-t.wav");
  // Trim leading/trailing dead air AND compact any internal silence > 0.24s down to ~0.12s
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-i", src,
    "-af",
    "silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.04:stop_periods=-1:stop_duration=0.22:stop_threshold=-38dB:stop_silence=0.12,areverse,silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.04,areverse",
    "-ar", "48000", "-ac", "2",
    trimmed,
  ]);
  const dur = probeDur(trimmed);
  let tempo = 1.0;
  if (dur > maxDur) {
    tempo = Math.min(1.22, Math.max(1.0, dur / maxDur));
  }
  const filters = [];
  if (tempo > 1.01) filters.push(`atempo=${tempo.toFixed(4)}`);
  const safeDur = maxDur + 0.08;
  filters.push(`atrim=0:${safeDur.toFixed(3)}`);
  filters.push("afade=t=in:st=0:d=0.015");
  filters.push(`afade=t=out:st=${Math.max(0.05, Math.min(dur / tempo, safeDur) - 0.03).toFixed(3)}:d=0.03`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", trimmed, "-af", filters.join(","), "-ar", "48000", "-ac", "2", outPath]);
  return { rawDur: dur, finalDur: probeDur(outPath), tempo };
}

const only = process.argv.slice(2);
const targets = only.length ? VIDEOS.filter((v) => only.includes(v.id)) : VIDEOS;

for (const v of targets) {
  const mp4 = path.resolve("public/previews", `${v.id}.mp4`);
  if (!existsSync(mp4)) throw new Error(`Missing video: ${mp4}`);
  const vDir = path.join(work, v.id);
  mkdirSync(vDir, { recursive: true });
  const totalSec = v.totalSec;

  console.log(`\n=== Mixing ${v.id} (${totalSec}s) ===`);
  const prepped = [];
  for (let i = 0; i < v.lines.length; i++) {
    const l = v.lines[i];
    const out = path.join(vDir, `l${i}.wav`);
    const stats = prepLine(path.resolve(l.file), out, l.maxDur, Boolean(l.native));
    console.log(`  ${path.basename(l.file)} @ ${l.at.toFixed(2)}s${l.native ? " [NATIVE]" : ""}  dur ${stats.rawDur.toFixed(2)}s -> ${stats.finalDur.toFixed(2)}s (tempo ${stats.tempo.toFixed(2)}x)`);
    prepped.push({ out, atMs: Math.round(l.at * 1000) });
  }

  // Build clean combined voiceover bus
  const voInputs = prepped.flatMap((p) => ["-i", p.out]);
  const voFilterParts = prepped.map((p, i) => `[${i}:a]adelay=${p.atMs}|${p.atMs}[d${i}]`);
  const voMixInputs = prepped.map((_, i) => `[d${i}]`).join("");
  const voBus = path.join(vDir, "vo.wav");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    ...voInputs,
    "-filter_complex",
    `${voFilterParts.join(";")};${voMixInputs}amix=inputs=${prepped.length}:duration=longest:normalize=0,apad=whole_dur=${totalSec},atrim=0:${totalSec},highpass=f=85,equalizer=f=3200:t=q:w=1.4:g=2.2,acompressor=threshold=-19dB:ratio=3:attack=8:release=110:makeup=2.2[vo]`,
    "-map", "[vo]", "-ar", "48000", "-ac", "2",
    voBus,
  ]);

  // Slice and sculpt instrumental background music
  const musBus = path.join(vDir, "music.wav");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-ss", String(v.musicStart),
    "-i", path.resolve(v.music),
    "-t", String(totalSec),
    "-af",
    `equalizer=f=2200:t=q:w=1.2:g=-3.8,volume=${v.musicVol},afade=t=in:st=0:d=0.18,afade=t=out:st=${(totalSec - 0.85).toFixed(2)}:d=0.85`,
    "-ar", "48000", "-ac", "2",
    musBus,
  ]);

  // Mix voiceover + sidechain-ducked music and normalize to TikTok -14 LUFS
  const masterWav = path.join(vDir, "master.wav");
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-i", musBus,
    "-i", voBus,
    "-filter_complex",
    `[1:a]asplit=2[vo_sc][vo_mix];` +
    `[0:a][vo_sc]sidechaincompress=threshold=0.025:ratio=4.5:attack=15:release=260:makeup=1[mus_duck];` +
    `[mus_duck][vo_mix]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.92,loudnorm=I=-14:TP=-1.5:LRA=9[out]`,
    "-map", "[out]", "-ar", "48000", "-ac", "2", "-t", String(totalSec),
    masterWav,
  ]);

  // Mux losslessly into the final MP4 (keep video stream untouched!)
  const tmpMp4 = path.join(vDir, `${v.id}.mp4`);
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-i", mp4,
    "-i", masterWav,
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "copy",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-shortest",
    "-movflags", "+faststart",
    tmpMp4,
  ]);
  copyFileSync(tmpMp4, mp4);
  console.log(`  -> Muxed audio into public/previews/${v.id}.mp4`);
}

rmSync(work, { recursive: true, force: true });
console.log(`\nMixed ${targets.length} preview video(s) with native lip-sync + sidechain-ducked Lyria 4 music!`);
