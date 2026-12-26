/**
 * Demo performance data. Nothing here comes from TikTok: the numbers are generated from the video's id and the hours
 * since it was marked as published, so they grow over time and stay the same between reloads. The UI labels them.
 */
import { createHash } from "node:crypto";

export type Metrics = { views: number; likes: number; comments: number; shares: number; saves: number; updatedAt: string; demo: true };

const seed = (id: string, k: string) => parseInt(createHash("sha256").update(id + k).digest("hex").slice(0, 8), 16) / 0xffffffff;

export function demoMetrics(id: string, publishedAt: string, now = Date.now()): Metrics {
  const hours = Math.max(0, (now - Date.parse(publishedAt)) / 3.6e6);
  const reach = 6_000 + seed(id, "reach") ** 2 * 140_000;
  const views = Math.round(reach * (1 - Math.exp(-(hours + 0.4) / 30)));
  const rate = (k: string, lo: number, hi: number) => Math.round(views * (lo + seed(id, k) * (hi - lo)));
  return { views, likes: rate("likes", 0.05, 0.11), comments: rate("comments", 0.002, 0.008), shares: rate("shares", 0.004, 0.015), saves: rate("saves", 0.003, 0.012), updatedAt: new Date(now).toISOString(), demo: true };
}
export const interactions = (m: Metrics) => m.likes + m.comments + m.shares + m.saves;
