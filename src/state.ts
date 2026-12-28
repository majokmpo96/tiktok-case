import type { LogEntry } from "../server/agent";
import type { Guidelines } from "../server/guidelines";
import type { Metrics } from "../server/metrics";
import type { Report } from "../server/qa";
import type { Asset, Effect, Plan, TemplateId } from "./plan";

/** A render of one iteration, checked by the design audit. */
/** What one AI call used and cost, at published rates (server/costs.ts). */
export type SpendPart = "agent" | "video" | "photos" | "music" | "voice" | "checks";
export type Spend = { at: string; part: SpendPart; what: string; model: string; amount: number; unit: string; usd: number };

export type Version = {
  id: string; n: number; iteration: number; createdAt: string; plan: Plan; purpose: "audit" | "export" | "simulation";
  simulate: string | null; damaged?: string;
  stage: "queued" | "rendering" | "checking" | "done" | "error"; progress: number;
  startedAt?: string; seconds?: number; report?: Report; file?: string; error?: string; approved: boolean; exportedAt?: string;
  /** Rendered ahead in the background, before anyone asked: shown only once the person asks for an audit or export. */
  ahead?: boolean;
};
/** One step on the way to the final video: a generation, a change request or manual edits. */
export type Iteration = { n: number; at: string; kind: "generated" | "changes" | "edit"; request?: string; plan: Plan; seconds: number; byAgent: boolean; note?: string };
export type Job = { kind: "generate"; startedAt: string; finishedAt?: string; log: LogEntry[]; error?: string };
export type Publication = { versionId: string; platform: "TikTok" | "Instagram Reels" | "YouTube Shorts" | "Other"; url: string | null; publishedAt: string; via: "tiktok-business" | "manual" };

export type Project = {
  id: string; name: string; template: TemplateId; createdAt: string; updatedAt: string;
  assets: Record<string, Asset>; guidelines: Guidelines | null; plan: Plan | null;
  iterations: Iteration[]; versions: Version[]; job: Job | null; publication: Publication | null;
  costs?: Spend[];
  /** The main prompt and length, asked right after the template. */
  brief?: string; seconds?: number; effect?: Effect;
  /** Colours read from the screens and brand guidelines: the only colours the video may use. */
  palette?: string[];
  /** A preview link: anyone with it watches this copy of the video in the browser, and nothing else of the project. */
  share?: Share | null;
};
export type Share = { token: string; plan: Plan; at: string };
/** What a preview link's page receives. */
export type Shared = { name: string; at: string; plan: Plan; assets: Record<string, Asset & { url: string }>; stock: string[] };
export type Integration = { connected: boolean; account: string | null; connectedAt: string | null; lastImport: string | null };
export type ProjectView = Project & { metrics: Metrics | null; agentReady: boolean; photosReady: boolean; integration: Integration; stock: string[] };

export type Status = "draft" | "generated" | "audited" | "exported" | "published";
export type Summary = {
  id: string; name: string; template: TemplateId; createdAt: string; updatedAt: string; thumb: string | null; status: Status;
  videoSeconds: number | null; generateSeconds: number; renderSeconds: number; iterations: number; renders: number;
  publication: Publication | null; metrics: Metrics | null;
  /** AI services, in USD at published rates; null before anything was made. */
  cost: number | null;
};
export type Home = { projects: Summary[]; integration: Integration; agentReady: boolean; photosReady: boolean; previews: TemplateId[]; stock: string[]; sample: { assets: Record<string, Asset & { url: string }>; plans: Record<TemplateId, Plan> } | null };
