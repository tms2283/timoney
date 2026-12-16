/**
 * Deepgram Flux streaming recognition with built-in turn detection (ADR-011).
 * Flux decides when the visitor has finished a turn from how they speak, not
 * from a fixed silence timer, and can say "probably done" early (EagerEndOfTurn)
 * so the mind can start drafting while the visitor is still trailing off.
 */
import WebSocket from "ws";
import { MIC_RATE, type SttListener, type SttPort } from "../server/ports";

export interface DeepgramOptions {
  readonly apiKey: string;
  readonly model: string;
  /** Confidence needed to end a turn. Higher waits longer and cuts people off less. */
  readonly eotThreshold: number;
  /** Confidence for an early "probably done". Lower starts drafting sooner, with more drafts thrown away. */
  readonly eagerEotThreshold: number;
  readonly eotTimeoutMs: number;
}

export const DEEPGRAM_DEFAULTS = { model: "flux-general-en", eotThreshold: 0.72, eagerEotThreshold: 0.45, eotTimeoutMs: 3000 } as const;

export class DeepgramStt implements SttPort {
  private readonly socket: WebSocket;
  private pending: Uint8Array[] = [];
  private ready = false;

  constructor(options: DeepgramOptions, private readonly listener: SttListener) {
    const query = new URLSearchParams({
      model: options.model,
      encoding: "linear16",
      sample_rate: String(MIC_RATE),
      eot_threshold: String(options.eotThreshold),
      eager_eot_threshold: String(options.eagerEotThreshold),
      eot_timeout_ms: String(options.eotTimeoutMs),
    });
    this.socket = new WebSocket(`wss://api.deepgram.com/v2/listen?${query.toString()}`, { headers: { Authorization: `Token ${options.apiKey}` } });
    this.socket.on("open", () => {
      this.ready = true;
      for (const chunk of this.pending.splice(0)) this.socket.send(chunk);
    });
    this.socket.on("message", (data, isBinary) => {
      if (!isBinary) this.receive(data.toString());
    });
    this.socket.on("error", (error) => listener.onError(error instanceof Error ? error : new Error("Recogniser connection failed.")));
  }

  private receive(raw: string): void {
    let message: { type?: unknown; event?: unknown; transcript?: unknown };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (message.type !== "TurnInfo") return;
    const transcript = typeof message.transcript === "string" ? message.transcript.trim() : "";
    switch (message.event) {
      case "StartOfTurn":
        this.listener.onStart();
        break;
      case "Update":
        if (transcript) this.listener.onPartial(transcript);
        break;
      case "EagerEndOfTurn":
        if (transcript) this.listener.onEager(transcript);
        break;
      case "TurnResumed":
        this.listener.onResumed();
        break;
      case "EndOfTurn":
        if (transcript) this.listener.onEnd(transcript);
        break;
    }
  }

  write(pcm: Uint8Array): void {
    if (this.ready) this.socket.send(pcm);
    else if (this.pending.length < 200) this.pending.push(pcm);
  }

  close(): void {
    if (this.ready) this.socket.send(JSON.stringify({ type: "CloseStream" }));
    this.socket.close();
  }
}
