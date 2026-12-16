/**
 * The wire protocol between the live door (browser) and the voice server.
 * Control messages are JSON text frames. Audio is binary:
 * - visitor to server: raw 16 kHz PCM16 mono from the microphone.
 * - server to visitor: a 4-byte little-endian turn number, then 24 kHz PCM16 mono.
 * Each audio frame is preceded by an "align" message for the same audio, when the voice provides one.
 */
import type { SpokenLine } from "../core/index";

export type Stage = "listening" | "hearing" | "thinking" | "checking" | "speaking";

export type ClientMessage =
  | { readonly type: "hello"; readonly door?: string }
  | { readonly type: "text"; readonly text: string }
  /** The visitor's voice was heard over his. `heardChars`: how much of the current reply had been played. */
  | { readonly type: "barge"; readonly turn: number; readonly heardChars: number }
  | { readonly type: "heard"; readonly turn: number; readonly heardChars: number };

export interface ReceiptView {
  readonly outcome: string;
  readonly firstSpeechMs: number | null;
  readonly msTotal: number;
  readonly interrupted: boolean;
  readonly cut: readonly string[];
  readonly redrafts: number;
  readonly citedFactIds: readonly string[];
  readonly secondReader: string;
  readonly gapLogged: boolean;
  readonly partsReleased: number;
  readonly partsHeard: number;
}

export type ServerMessage =
  | { readonly type: "ready"; readonly voice: boolean; readonly ears: boolean; readonly door: string; readonly maxSessionMs: number; readonly avatar: string | null }
  | { readonly type: "caption"; readonly text: string; readonly final: boolean }
  | { readonly type: "stage"; readonly stage: Stage }
  /** A gated part of his reply, in order, with the character offset where its audio begins. */
  | { readonly type: "part"; readonly turn: number; readonly index: number; readonly charStart: number; readonly lines: readonly SpokenLine[] }
  | { readonly type: "align"; readonly turn: number; readonly chars: readonly string[]; readonly startMs: readonly number[]; readonly durMs: readonly number[] }
  | { readonly type: "audio-end"; readonly turn: number }
  /** Stop playing this turn now. */
  | { readonly type: "stop"; readonly turn: number }
  | { readonly type: "receipt"; readonly turn: number; readonly receipt: ReceiptView }
  /** Where the time went, measured on the server, from the end of the visitor's speech. */
  | { readonly type: "metrics"; readonly turn: number; readonly firstPartMs: number | null; readonly firstAudioMs: number | null; readonly speculative: boolean }
  | { readonly type: "error"; readonly message: string; readonly fatal: boolean };

export function parseClientMessage(raw: string): ClientMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v.type !== "string") return null;
  const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null);
  switch (v.type) {
    case "hello":
      return { type: "hello", ...(typeof v.door === "string" ? { door: v.door } : {}) };
    case "text":
      return typeof v.text === "string" && v.text.trim().length > 0 ? { type: "text", text: v.text.slice(0, 2000) } : null;
    case "barge":
    case "heard": {
      const turn = num(v.turn);
      const heardChars = num(v.heardChars);
      return turn === null || heardChars === null ? null : { type: v.type, turn, heardChars };
    }
    default:
      return null;
  }
}

export function encodeAudio(turn: number, pcm: Uint8Array): Uint8Array {
  const frame = new Uint8Array(4 + pcm.byteLength);
  new DataView(frame.buffer).setUint32(0, turn >>> 0, true);
  frame.set(pcm, 4);
  return frame;
}

export function decodeAudio(frame: ArrayBuffer): { turn: number; pcm: Int16Array } | null {
  if (frame.byteLength < 6) return null;
  const turn = new DataView(frame).getUint32(0, true);
  const samples = Math.floor((frame.byteLength - 4) / 2);
  return { turn, pcm: new Int16Array(frame.slice(4, 4 + samples * 2)) };
}
