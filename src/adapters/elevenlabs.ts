/**
 * ElevenLabs streaming voice over the multi-context WebSocket (ADR-011).
 * One connection per conversation, one context per reply: an interruption
 * closes the reply's context and the connection stays warm for the next one.
 * Alignment (which character is spoken when) is requested so the face can
 * shape its mouth to the actual sounds.
 */
import WebSocket from "ws";
import type { Alignment, TtsListener, TtsPort } from "../server/ports";

export interface ElevenLabsOptions {
  readonly apiKey: string;
  readonly voiceId: string;
  /** Flash is the low-latency model. */
  readonly modelId: string;
  readonly stability: number;
  readonly similarityBoost: number;
  readonly speed: number;
}

export const ELEVENLABS_DEFAULTS = { modelId: "eleven_flash_v2_5", stability: 0.42, similarityBoost: 0.8, speed: 1.04 } as const;

type Outgoing = Record<string, unknown>;

function readAlignment(value: unknown): Alignment | null {
  const v = value as { chars?: unknown; charStartTimesMs?: unknown; charDurationsMs?: unknown } | null;
  if (!v || !Array.isArray(v.chars) || !Array.isArray(v.charStartTimesMs) || !Array.isArray(v.charDurationsMs)) return null;
  return { chars: v.chars.map(String), startMs: v.charStartTimesMs.map(Number), durMs: v.charDurationsMs.map(Number) };
}

export class ElevenLabsTts implements TtsPort {
  private socket: WebSocket | null = null;
  private ready = false;
  private queue: Outgoing[] = [];
  private readonly open = new Set<string>();
  private closed = false;

  constructor(
    private readonly options: ElevenLabsOptions,
    private readonly listener: TtsListener,
  ) {
    this.connect();
  }

  private connect(): void {
    const o = this.options;
    const url =
      `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(o.voiceId)}/multi-stream-input` +
      `?model_id=${encodeURIComponent(o.modelId)}&output_format=pcm_24000&sync_alignment=true&inactivity_timeout=180&auto_mode=true`;
    const socket = new WebSocket(url, { headers: { "xi-api-key": o.apiKey } });
    this.socket = socket;
    this.ready = false;
    socket.on("open", () => {
      this.ready = true;
      for (const message of this.queue.splice(0)) socket.send(JSON.stringify(message));
    });
    socket.on("message", (data) => this.receive(data.toString()));
    socket.on("error", (error) => this.listener.onError(error instanceof Error ? error : new Error("Voice connection failed.")));
    socket.on("close", () => {
      this.ready = false;
      this.socket = null;
      this.open.clear();
    });
  }

  private receive(raw: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const contextId = String(message.contextId ?? message.context_id ?? "");
    if (!contextId) return;
    if (typeof message.audio === "string" && message.audio.length > 0) {
      this.listener.onAudio(contextId, { audio: new Uint8Array(Buffer.from(message.audio, "base64")), alignment: readAlignment(message.alignment) });
    }
    if (message.isFinal === true || message.is_final === true) {
      this.open.delete(contextId);
      this.listener.onDone(contextId);
    }
  }

  private send(message: Outgoing): void {
    if (this.closed) return;
    if (!this.socket) this.connect();
    if (this.ready && this.socket) this.socket.send(JSON.stringify(message));
    else this.queue.push(message);
  }

  say(contextId: string, text: string): void {
    const first = !this.open.has(contextId);
    this.open.add(contextId);
    const o = this.options;
    this.send({
      text: `${text.trim()} `,
      context_id: contextId,
      flush: true,
      ...(first ? { voice_settings: { stability: o.stability, similarity_boost: o.similarityBoost, speed: o.speed } } : {}),
    });
  }

  end(contextId: string): void {
    if (this.open.has(contextId)) this.send({ context_id: contextId, close_context: true });
  }

  cancel(contextId: string): void {
    // Queued messages for this context are dropped too, so nothing stale is spoken after an interruption.
    this.queue = this.queue.filter((m) => m.context_id !== contextId);
    if (this.open.delete(contextId)) this.send({ context_id: contextId, close_context: true });
  }

  close(): void {
    if (this.socket && this.ready) this.socket.send(JSON.stringify({ close_socket: true }));
    this.closed = true;
    this.socket?.close();
  }
}
