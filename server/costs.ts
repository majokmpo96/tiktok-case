// What each video really used from the AI services, and what that costs at the published rates. Every call that makes
// something records its own usage (tokens, generated seconds, images, clips); files reused from the cache cost
// nothing and record nothing. The rates are list prices as published in December 2026: the provider's bill is the
// exact figure. Update RATES when the prices change.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Spend, SpendPart } from "../src/state";

/** USD per unit. Video: per generated second at 720p. Images: per image. Music: per clip. Tokens: per million. */
const RATES = {
  video: { "gemini-omni-1.2-flash": 0.07, "veo-3.1-fast-generate-preview": 0.1, "veo-3.0-fast-generate-001": 0.1, "veo-3.1-generate-preview": 0.4, default: 0.4 } as Record<string, number>,
  image: { "gemini-3.1-flash-image-preview": 0.067, "gemini-2.5-flash-image": 0.039, default: 0.067 } as Record<string, number>,
  music: { "lyria-3-clip-preview": 0.04, "lyria-4": 0.08, default: 0.08 } as Record<string, number>,
  // Gemini speech bills 25 audio tokens a second at $20 per million.
  speechSecond: 25 * (20 / 1e6),
  // Listening (transcribing her lines, checking music for voices): Gemini Flash, per million tokens in and out.
  listen: { in: 1, out: 3 },
  // Claude, per million tokens: input, output, cache writes and cache reads.
  claude: { "claude-opus-5-6": { in: 4, out: 20, write: 5, read: 0.2 }, default: { in: 4, out: 20, write: 5, read: 0.2 } } as Record<string, { in: number; out: number; write: number; read: number }>,
};
const rate = (table: Record<string, number>, model: string) => table[model] ?? table.default;

const ledger = new AsyncLocalStorage<Spend[]>();
/** Runs `f` with every spend inside it recorded on `list` (a project's costs). */
export const tally = <T,>(list: Spend[], f: () => Promise<T>) => ledger.run(list, f);

function add(part: SpendPart, what: string, model: string, amount: number, unit: string, usd: number) {
  const s: Spend = { at: new Date().toISOString(), part, what, model, amount: Math.round(amount * 100) / 100, unit, usd: Math.round(usd * 1e5) / 1e5 };
  ledger.getStore()?.push(s);
  console.log(`Spend: ${what} · ${model} · ${s.amount} ${unit} · $${s.usd.toFixed(4)}`);
}

export const spendVideo = (what: string, model: string, seconds: number) => add("video", what, model, seconds, "s of video", seconds * rate(RATES.video, model));
export const spendImage = (what: string, model: string) => add("photos", what, model, 1, "image", rate(RATES.image, model));
export const spendMusic = (what: string, model: string) => add("music", what, model, 1, "clip", rate(RATES.music, model));
export const spendSpeech = (what: string, model: string, seconds: number) => add("voice", what, model, seconds, "s of speech", seconds * RATES.speechSecond);
/** A listening call, from the token counts Gemini reports with its answer. */
export function spendListen(what: string, model: string, usage: any) {
  const i = Number(usage?.promptTokenCount ?? 0), o = Number(usage?.candidatesTokenCount ?? 0) + Number(usage?.thoughtsTokenCount ?? 0);
  add("checks", what, model, i + o, "tokens", (i * RATES.listen.in + o * RATES.listen.out) / 1e6);
}
/** One Claude turn, from the usage the API returns with it. */
export function spendClaude(model: string, u: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }) {
  const r = RATES.claude[model] ?? RATES.claude.default;
  const i = u.input_tokens ?? 0, o = u.output_tokens ?? 0, w = u.cache_creation_input_tokens ?? 0, c = u.cache_read_input_tokens ?? 0;
  add("agent", "Writing the ad", model, i + o + w + c, "tokens", (i * r.in + o * r.out + w * r.write + c * r.read) / 1e6);
}
