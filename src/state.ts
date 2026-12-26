import type { LogEntry } from "../server/agent";
import type { Report } from "../server/qa";
import type { Asset, Plan } from "./plan";
export type Version = {
  id: string; n: number; createdAt: string; plan: Plan; simulate: string | null; damaged?: string;
  stage: "queued" | "rendering" | "checking" | "done" | "error"; progress: number;
  report?: Report; file?: string; error?: string; approved: boolean;
};
export type State = { assets: Record<string, Asset>; plan: Plan | null; versions: Version[]; agent?: { running: boolean; log: LogEntry[] }; agentReady?: boolean };
