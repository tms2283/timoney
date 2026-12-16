/**
 * The Claude API mind (ADR-008, ADR-011), for the voice server. Server-side only:
 * the key never reaches a browser.
 *
 * Latency choices, each one a setting so it can be measured and changed:
 * - Streaming, so the gate sees the first line while the rest is still being written.
 * - The system prompt (character, rules, ledger) is stable for a session and is
 *   cached, so each turn pays only for the conversation.
 * - Low effort for the spoken reply: a voice turn is short and the gate, not
 *   deep thought, is what keeps it honest. The quick tier (second reader, sizing)
 *   runs a smaller model.
 * - Fast mode on the main model when available.
 * - Server-side fallbacks, so a refused turn is retried on another model inside the same call.
 */
import Anthropic from "@anthropic-ai/sdk";
import { MindError, type MindPort, type MindRequest, type ModelTier, type StreamMindPort } from "../core/index";

export interface ClaudeMindOptions {
  /** Model per tier. "default" speaks; "quick" checks and sizes. */
  readonly models: Readonly<Record<ModelTier, string>>;
  readonly effort: "low" | "medium" | "high";
  readonly fast: boolean;
  readonly maxTokens: number;
  /** Injected for tests. Defaults to a client that reads credentials from the environment. */
  readonly client?: Anthropic;
}

export const DEFAULT_CLAUDE_OPTIONS: ClaudeMindOptions = {
  models: { default: "claude-opus-5-5", complex: "claude-opus-5-5", quick: "claude-haiku-5-5" },
  effort: "low",
  fast: true,
  maxTokens: 1024,
};

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Models that accept server-side fallbacks and fast mode, per the API reference used when this was written. */
const SUPPORTS_FALLBACKS = /^claude-(?:opus-5|fable-5|sonnet-5-5)/;
const SUPPORTS_FAST = /^claude-(?:opus-5-5|fable-5-2|mythos-5-2)/;

function asMindError(error: unknown): MindError {
  if (error instanceof MindError) return error;
  if (error instanceof Anthropic.RateLimitError) return new MindError("The model is rate limited.", "rate_limited", false);
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return new MindError("The model key was refused.", "not_granted", false);
  if (error instanceof Anthropic.BadRequestError) return new MindError(`The model rejected the request: ${error.message}`, "bad_request", false);
  if (error instanceof Anthropic.APIError) return new MindError(`The model failed (${String(error.status)}).`, "api_error", true);
  return new MindError(error instanceof Error ? error.message : "The model could not be reached.", "unknown", true);
}

export class ClaudeMind implements MindPort, StreamMindPort {
  private readonly client: Anthropic;

  constructor(private readonly options: ClaudeMindOptions = DEFAULT_CLAUDE_OPTIONS) {
    this.client = options.client ?? new Anthropic();
  }

  private params(request: MindRequest) {
    const model = this.options.models[request.tier];
    const quick = request.tier === "quick";
    return {
      model,
      max_tokens: this.options.maxTokens,
      // Stable per session: cached, so later turns start faster and cost less.
      system: [{ type: "text" as const, text: request.system, cache_control: { type: "ephemeral" as const } }],
      messages: [{ role: "user" as const, content: request.user }],
      output_config: { effort: quick ? ("low" as const) : this.options.effort },
      ...(this.options.fast && !quick && SUPPORTS_FAST.test(model) ? { speed: "fast" as const } : {}),
      ...(SUPPORTS_FALLBACKS.test(model) ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : { betas: [] as string[] }),
    };
  }

  async complete(request: MindRequest): Promise<string> {
    try {
      const response = await this.client.beta.messages.create(this.params(request));
      if (response.stop_reason === "refusal") throw new MindError("The model declined this turn.", "refusal", false);
      return response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    } catch (error) {
      throw asMindError(error);
    }
  }

  async *stream(request: MindRequest, signal: AbortSignal): AsyncIterable<string> {
    const stream = this.client.beta.messages.stream(this.params(request), { signal });
    let finished = false;
    try {
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
        if (event.type === "message_delta" && event.delta.stop_reason === "refusal") throw new MindError("The model declined this turn.", "refusal", false);
      }
      finished = true;
    } catch (error) {
      if (signal.aborted) return;
      throw asMindError(error);
    } finally {
      // Leaving early (the gate cut him off, or the visitor interrupted) closes the request.
      if (!finished && !signal.aborted) stream.abort();
    }
  }
}
