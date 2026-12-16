/**
 * Browser audio for the live door: the microphone (with a voice detector that
 * lets the visitor interrupt within one frame) and a gapless player that knows
 * which character is being spoken at any moment, for lip sync and for telling
 * the server how much of a reply was actually heard.
 */

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ratio = sampleRate / 16000;
    this.carry = 0;
    this.frame = new Int16Array(320);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    this.port.postMessage({ level: Math.sqrt(sum / input.length) });
    // Downsample to 16 kHz by averaging, and send 20 ms frames.
    for (let pos = this.carry; pos < input.length; pos += this.ratio) {
      const start = Math.floor(pos);
      const end = Math.min(input.length, Math.floor(pos + this.ratio));
      let acc = 0;
      for (let j = start; j < Math.max(end, start + 1); j++) acc += input[j] || 0;
      const v = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)));
      this.frame[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      if (this.n === this.frame.length) {
        this.port.postMessage({ pcm: this.frame.buffer.slice(0) });
        this.n = 0;
      }
      this.carry = pos + this.ratio - input.length;
    }
    return true;
  }
}
registerProcessor("timoney-capture", Capture);
`;

export interface MicEvents {
  onFrame(pcm: ArrayBuffer): void;
  /** The visitor started speaking (adaptive threshold, 120 ms of voice). */
  onVoiceStart(): void;
  onLevel(level: number): void;
}

/**
 * The microphone. Echo cancellation keeps his own voice out of it, so the
 * voice detector can be trusted to mean the visitor is talking over him.
 */
export class Mic {
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private floor = 0.01;
  private voiced = 0;
  private speaking = false;
  muted = false;

  constructor(private readonly ctx: AudioContext, private readonly events: MicEvents) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await this.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "timoney-capture");
    this.node.port.onmessage = (event: MessageEvent<{ level?: number; pcm?: ArrayBuffer }>) => {
      if (event.data.pcm && !this.muted) this.events.onFrame(event.data.pcm);
      if (typeof event.data.level === "number") this.detect(event.data.level);
    };
    source.connect(this.node);
  }

  /** A simple, fast voice detector: level above an adaptive noise floor for about 120 ms. */
  private detect(level: number): void {
    const frameMs = 128_000 / this.ctx.sampleRate;
    if (level < this.floor * 2) this.floor = this.floor * 0.995 + level * 0.005;
    const threshold = Math.max(0.018, this.floor * 3.2);
    this.events.onLevel(Math.min(1, level / 0.2));
    if (level > threshold) {
      this.voiced += frameMs;
      if (!this.speaking && this.voiced >= 120) {
        this.speaking = true;
        this.events.onVoiceStart();
      }
    } else {
      this.voiced = Math.max(0, this.voiced - frameMs * 2);
      if (this.voiced === 0) this.speaking = false;
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.node?.disconnect();
  }
}

interface TimedChar {
  readonly at: number;
  readonly end: number;
  readonly char: string;
}

/** Plays 24 kHz PCM chunks back to back, tracks the spoken characters, and stops instantly. */
export class Player {
  private readonly analyser: AnalyserNode;
  private readonly gain: GainNode;
  private sources: AudioBufferSourceNode[] = [];
  private nextAt = 0;
  private timeline: TimedChar[] = [];
  private pendingAlign: { chars: readonly string[]; startMs: readonly number[]; durMs: readonly number[] } | null = null;
  private readonly data: Float32Array<ArrayBuffer>;
  turn = -1;

  constructor(private readonly ctx: AudioContext) {
    this.gain = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.data = new Float32Array(this.analyser.fftSize);
    this.gain.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  }

  /** Alignment for the next chunk of this turn. */
  align(turn: number, chars: readonly string[], startMs: readonly number[], durMs: readonly number[]): void {
    if (turn !== this.turn) this.reset(turn);
    this.pendingAlign = { chars, startMs, durMs };
  }

  play(turn: number, pcm: Int16Array): void {
    if (turn < this.turn) return;
    if (turn !== this.turn) this.reset(turn);
    const buffer = this.ctx.createBuffer(1, pcm.length, 24_000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i += 1) channel[i] = (pcm[i] ?? 0) / 0x8000;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    // A small lead absorbs network jitter without adding noticeable delay.
    const at = Math.max(this.ctx.currentTime + 0.04, this.nextAt);
    source.start(at);
    source.onended = () => {
      this.sources = this.sources.filter((s) => s !== source);
    };
    this.sources.push(source);
    this.nextAt = at + buffer.duration;
    if (this.pendingAlign) {
      const a = this.pendingAlign;
      a.chars.forEach((char, i) => {
        const start = at + (a.startMs[i] ?? 0) / 1000;
        this.timeline.push({ char, at: start, end: start + (a.durMs[i] ?? 0) / 1000 });
      });
      this.pendingAlign = null;
    }
  }

  private reset(turn: number): void {
    this.stop();
    this.turn = turn;
  }

  /** Silences everything now. Returns how many characters of the turn had been heard. */
  stop(): number {
    const heard = this.heardChars();
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources = [];
    this.nextAt = 0;
    this.timeline = [];
    this.pendingAlign = null;
    return heard;
  }

  get playing(): boolean {
    return this.sources.length > 0 && this.nextAt > this.ctx.currentTime;
  }

  heardChars(): number {
    const now = this.ctx.currentTime;
    let n = 0;
    for (const c of this.timeline) if (c.at <= now) n += 1;
    return n;
  }

  /** The characters around the one being spoken now, for viseme lookup. */
  current(): { chars: string[]; index: number } | null {
    const now = this.ctx.currentTime;
    const i = this.timeline.findIndex((c) => c.at <= now && now < Math.max(c.end, c.at + 0.03));
    if (i < 0) return null;
    return { chars: this.timeline.slice(Math.max(0, i - 1), i + 2).map((c) => c.char), index: i === 0 ? 0 : 1 };
  }

  level(): number {
    this.analyser.getFloatTimeDomainData(this.data);
    let sum = 0;
    for (const v of this.data) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this.data.length) * 4);
  }
}
