/**
 * One live voice conversation (ADR-011): ears, mind, gate and voice wired
 * together with turn-taking and barge-in. No sockets here, only ports, so the
 * whole loop runs in tests with fakes.
 *
 * Turn-taking, in order of what usually happens:
 * 1. The recogniser says the visitor is probably done (eager end). Drafting
 *    starts at once, speculatively: gated parts are held, not voiced.
 * 2. The visitor really is done (end of turn). If the words match, the held
 *    parts go to the voice immediately: the draft had a head start.
 *    If the visitor kept talking, the speculative draft is thrown away.
 * 3. While he speaks, the visitor talks over him (barge-in). The browser stops
 *    playback itself within a frame; here the draft is aborted, the voice
 *    context is cancelled, and history keeps only what was heard.
 */
import { joinLive, liveTurn, openingReply, type GatedReply, type LiveDeps, type LiveTurn, type SessionState, type TurnStage } from "../core/index";
import type { ReceiptView, ServerMessage, Stage } from "./protocol";
import type { SttFactory, SttPort, TtsFactory, TtsPort } from "./ports";

export interface ConversationDeps {
  readonly engine: Omit<LiveDeps, "onStage">;
  readonly session: SessionState;
  readonly tts: TtsFactory | null;
  readonly stt: SttFactory | null;
  readonly send: (message: ServerMessage) => void;
  readonly sendAudio: (turn: number, pcm: Uint8Array) => void;
  readonly clock?: () => number;
}

interface Active {
  readonly seq: number;
  readonly contextId: string;
  readonly visitorText: string;
  readonly controller: AbortController;
  committed: boolean;
  /** Thrown away: a speculative draft the visitor talked past. Its result is not kept. */
  discarded: boolean;
  readonly held: GatedReply[];
  readonly partStarts: number[];
  charsQueued: number;
  heardChars: number | null;
  endOfSpeechAt: number | null;
  firstPartAt: number | null;
  firstAudioAt: number | null;
  readonly speculative: boolean;
  done: Promise<void>;
  /** A speculative draft can finish before the visitor does. Its result waits here for the commit. */
  result: { state: SessionState; turn: LiveTurn } | null;
  finished: boolean;
}

/** Recognisers differ in punctuation and case between eager and final transcripts. Words decide. */
export function sameWords(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  return norm(a) === norm(b);
}

const STAGE_FOR: Record<TurnStage, Stage> = { drafting: "thinking", redrafting: "checking", checking: "checking", "second-reader": "checking", sizing: "checking", "saving-gap": "checking" };

export function receiptView(turn: LiveTurn): ReceiptView {
  const r = turn.receipt;
  return {
    outcome: r.outcome,
    firstSpeechMs: r.firstSpeechMs,
    msTotal: r.msTotal,
    interrupted: r.interrupted,
    cut: (r.cut ?? []).map((v) => v.code),
    redrafts: Math.max(0, r.attempts.length - 1),
    citedFactIds: r.citedFactIds,
    secondReader: r.secondReader,
    gapLogged: r.gapLogged,
    partsReleased: r.partsReleased,
    partsHeard: r.partsHeard,
  };
}

export class Conversation {
  private session: SessionState;
  private active: Active | null = null;
  private seq = 0;
  private readonly tts: TtsPort | null;
  private readonly stt: SttPort | null;
  private readonly clock: () => number;
  private closed = false;
  /** Turns whose voice context is still open, for routing audio. Old turns are ignored. */
  private readonly contexts = new Map<string, number>();
  /** The turn behind each open context, for latency metrics after the draft itself has finished. */
  private readonly owners = new Map<string, Active>();

  constructor(private readonly deps: ConversationDeps) {
    this.session = deps.session;
    this.clock = deps.clock ?? (() => Date.now());
    this.tts = deps.tts
      ? deps.tts({
          onAudio: (contextId, chunk) => this.onAudio(contextId, chunk.audio, chunk.alignment),
          onDone: (contextId) => {
            const turn = this.contexts.get(contextId);
            if (turn !== undefined) deps.send({ type: "audio-end", turn });
            this.contexts.delete(contextId);
            this.owners.delete(contextId);
          },
          onError: () => deps.send({ type: "error", message: "The voice connection dropped. Replies will show as text.", fatal: false }),
        })
      : null;
    this.stt = deps.stt
      ? deps.stt({
          onStart: () => this.onVisitorStarts(),
          onPartial: (text) => deps.send({ type: "caption", text, final: false }),
          onEager: (text) => this.onEager(text),
          onResumed: () => this.onResumed(),
          onEnd: (text) => this.onEnd(text),
          onError: () => deps.send({ type: "error", message: "Listening stopped working. You can still type.", fatal: false }),
        })
      : null;
  }

  get hasVoice(): boolean {
    return this.tts !== null;
  }
  get hasEars(): boolean {
    return this.stt !== null;
  }
  get state(): SessionState {
    return this.session;
  }

  /** Speaks the opening line. It is a fixed line from the rulebook, so it needs no drafting and starts at once. */
  open(): void {
    const seq = (this.seq += 1);
    const contextId = `t${seq}`;
    const reply = openingReply(this.deps.engine.rulebook);
    this.contexts.set(contextId, seq);
    const text = reply.lines.map((l) => l.text).join(" ");
    this.deps.send({ type: "part", turn: seq, index: 0, charStart: 0, lines: reply.lines });
    this.tts?.say(contextId, text);
    this.tts?.end(contextId);
    this.deps.send({ type: "stage", stage: this.tts ? "speaking" : "listening" });
  }

  hearAudio(pcm: Uint8Array): void {
    this.stt?.write(pcm);
  }

  /** Typed input: always a committed turn. */
  hearText(text: string): void {
    this.interrupt(null);
    this.deps.send({ type: "caption", text, final: true });
    this.begin(text, true, this.clock());
  }

  /** The browser heard the visitor over him and has already stopped playback. */
  barge(turn: number, heardChars: number): void {
    if (this.active && this.active.seq === turn) this.active.heardChars = heardChars;
    this.interrupt(turn);
  }

  heard(turn: number, heardChars: number): void {
    if (this.active && this.active.seq === turn) this.active.heardChars = heardChars;
  }

  close(): void {
    this.closed = true;
    this.active?.controller.abort();
    this.tts?.close();
    this.stt?.close();
  }

  // ── Recogniser events ──────────────────────────────────────────────────

  private onVisitorStarts(): void {
    this.deps.send({ type: "stage", stage: "hearing" });
    // Talking over a committed reply is a barge-in. A speculative draft waits: the visitor may just be pausing.
    if (this.active?.committed) this.interrupt(this.active.seq);
    else if (this.contexts.size > 0) this.interrupt(null);
  }

  private onEager(text: string): void {
    const a = this.active;
    if (a && !a.discarded && !a.controller.signal.aborted) return;
    this.begin(text, false, null);
  }

  private onResumed(): void {
    if (this.active && !this.active.committed) this.discard(this.active);
  }

  private onEnd(text: string): void {
    this.deps.send({ type: "caption", text, final: true });
    const now = this.clock();
    const a = this.active;
    if (a && !a.committed && !a.discarded && sameWords(a.visitorText, text)) {
      this.commit(a, now);
      return;
    }
    if (a && !a.committed) this.discard(a);
    else this.interrupt(null);
    this.begin(text, true, now);
  }

  // ── Turns ──────────────────────────────────────────────────────────────

  private begin(visitorText: string, committed: boolean, endOfSpeechAt: number | null): void {
    if (this.closed) return;
    const previous = this.active;
    const seq = (this.seq += 1);
    const a: Active = {
      seq,
      contextId: `t${seq}`,
      visitorText,
      controller: new AbortController(),
      committed,
      discarded: false,
      held: [],
      partStarts: [],
      charsQueued: 0,
      heardChars: null,
      endOfSpeechAt,
      firstPartAt: null,
      firstAudioAt: null,
      speculative: !committed,
      done: Promise.resolve(),
      result: null,
      finished: false,
    };
    this.active = a;
    if (committed) this.deps.send({ type: "stage", stage: "thinking" });
    a.done = (async () => {
      // Turns never overlap: the previous one has been aborted and finishes in a moment.
      await previous?.done;
      if (a.discarded || this.closed) return;
      try {
        a.result = await liveTurn({ ...this.deps.engine, onStage: (stage) => a.committed && !a.discarded && this.deps.send({ type: "stage", stage: STAGE_FOR[stage] }) }, this.session, visitorText, {
          signal: a.controller.signal,
          onSpeak: (part) => this.deliver(a, part),
          heard: () => this.partsHeard(a),
        });
      } catch (error) {
        if (!a.discarded) this.deps.send({ type: "error", message: error instanceof Error ? error.message : "That turn failed.", fatal: false });
      }
      a.finished = true;
      if (a.committed) this.finish(a);
    })();
  }

  /** Keeps a committed turn's result and closes its voice context. */
  private finish(a: Active): void {
    if (a.discarded) return;
    if (a.result) {
      this.session = a.result.state;
      this.deps.send({ type: "receipt", turn: a.seq, receipt: receiptView(a.result.turn) });
    }
    this.tts?.end(a.contextId);
    if (!this.tts) {
      this.contexts.delete(a.contextId);
      this.owners.delete(a.contextId);
    }
    if (this.active === a) {
      this.active = null;
      if (!this.tts) this.deps.send({ type: "stage", stage: "listening" });
    }
  }

  private deliver(a: Active, part: GatedReply): void {
    if (a.discarded) return;
    if (!a.committed) {
      a.held.push(part);
      return;
    }
    this.voice(a, part);
  }

  private voice(a: Active, part: GatedReply): void {
    const index = a.partStarts.length;
    const text = part.lines.map((l) => l.text).join(" ");
    a.partStarts.push(a.charsQueued);
    if (a.firstPartAt === null) a.firstPartAt = this.clock();
    if (index === 0) {
      this.contexts.set(a.contextId, a.seq);
      this.owners.set(a.contextId, a);
      if (!this.tts) this.sendMetrics(a);
    }
    this.deps.send({ type: "part", turn: a.seq, index, charStart: a.charsQueued, lines: part.lines });
    // ElevenLabs gets the text plus one space; its alignment counts the same characters.
    a.charsQueued += text.trim().length + 1;
    if (this.tts) {
      this.tts.say(a.contextId, text);
      this.deps.send({ type: "stage", stage: "speaking" });
    }
  }

  private commit(a: Active, at: number): void {
    a.committed = true;
    a.endOfSpeechAt = at;
    this.deps.send({ type: "stage", stage: "thinking" });
    for (const part of a.held.splice(0)) this.voice(a, part);
    if (a.finished) this.finish(a);
  }

  private discard(a: Active): void {
    a.discarded = true;
    a.controller.abort();
    if (this.active === a) this.active = null;
  }

  /** Stops the current reply. `turn` null: whatever is playing. */
  private interrupt(turn: number | null): void {
    const a = this.active;
    for (const [contextId, seq] of this.contexts) {
      if (turn !== null && seq !== turn) continue;
      this.tts?.cancel(contextId);
      this.contexts.delete(contextId);
      this.owners.delete(contextId);
      this.deps.send({ type: "stop", turn: seq });
    }
    if (a && (turn === null || a.seq === turn) && a.committed) a.controller.abort();
  }

  private partsHeard(a: Active): number {
    const total = a.partStarts.length;
    if (!a.controller.signal.aborted) return total;
    const heard = a.heardChars;
    if (heard === null) return total;
    return a.partStarts.filter((start) => start < heard).length;
  }

  private onAudio(contextId: string, pcm: Uint8Array, alignment: { chars: readonly string[]; startMs: readonly number[]; durMs: readonly number[] } | null): void {
    const turn = this.contexts.get(contextId);
    if (turn === undefined) return;
    const a = this.owners.get(contextId);
    if (a && a.firstAudioAt === null) {
      a.firstAudioAt = this.clock();
      this.sendMetrics(a);
    }
    if (alignment) this.deps.send({ type: "align", turn, chars: alignment.chars, startMs: alignment.startMs, durMs: alignment.durMs });
    this.deps.sendAudio(turn, pcm);
  }

  private sendMetrics(a: Active): void {
    const from = a.endOfSpeechAt;
    this.deps.send({
      type: "metrics",
      turn: a.seq,
      firstPartMs: from !== null && a.firstPartAt !== null ? Math.max(0, a.firstPartAt - from) : null,
      firstAudioMs: from !== null && a.firstAudioAt !== null ? Math.max(0, a.firstAudioAt - from) : null,
      speculative: a.speculative,
    });
  }
}

/** For tests and transcripts: everything he has said that the visitor heard. */
export function transcript(state: SessionState): Array<{ visitor: string; timoney: string }> {
  return state.turns.map((t) => ({ visitor: t.visitor, timoney: joinLive([t.reply]).lines.map((l) => l.text).join(" ") }));
}
