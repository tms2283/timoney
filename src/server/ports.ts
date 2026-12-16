/**
 * Speech ports for the voice server (ADR-011). Like the mind, each provider sits
 * behind a port so voices and recognisers can be swapped or tested with fakes.
 * Audio is 16-bit little-endian mono PCM: 16 kHz from the visitor, 24 kHz to them.
 */

export const MIC_RATE = 16_000;
export const VOICE_RATE = 24_000;

/** Which characters of the spoken text this audio carries, and when, in ms from the chunk's start. */
export interface Alignment {
  readonly chars: readonly string[];
  readonly startMs: readonly number[];
  readonly durMs: readonly number[];
}

export interface SpeechChunk {
  readonly audio: Uint8Array;
  readonly alignment: Alignment | null;
}

export interface TtsListener {
  onAudio(contextId: string, chunk: SpeechChunk): void;
  onDone(contextId: string): void;
  onError(error: Error): void;
}

/** A streaming voice. One context per reply, so a reply can be cancelled without touching the connection. */
export interface TtsPort {
  /** Adds text to a reply's context, opening it on first use, and asks for audio at once. */
  say(contextId: string, text: string): void;
  /** No more text is coming for this context. */
  end(contextId: string): void;
  /** Drops a context's unspoken audio: used when the visitor interrupts. */
  cancel(contextId: string): void;
  close(): void;
}

export interface SttListener {
  /** The visitor started talking. */
  onStart(): void;
  /** Words so far in this turn, for captions. */
  onPartial(text: string): void;
  /** The recogniser thinks the visitor is probably done: a good moment to start drafting. */
  onEager(text: string): void;
  /** The visitor kept talking after an eager end: drop the speculative draft. */
  onResumed(): void;
  /** The visitor finished their turn. */
  onEnd(text: string): void;
  onError(error: Error): void;
}

/** A streaming recogniser with turn detection. */
export interface SttPort {
  write(pcm: Uint8Array): void;
  close(): void;
}

export type TtsFactory = (listener: TtsListener) => TtsPort;
export type SttFactory = (listener: SttListener) => SttPort;
