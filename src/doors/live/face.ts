/**
 * The face, independent of how it is drawn (ADR-011). A FaceDriver turns what
 * is happening (which sound is being spoken, how loud, who is talking, the mood
 * of the line) into a FaceState every frame. A FaceRig draws that state: Tim's
 * own 3D model, or the built-in 2D stand-in. Swapping faces never touches the
 * voice loop or the gate.
 */

/** The 15 Oculus/Meta visemes: the mouth shapes most rigs ship with. */
export const VISEMES = ["sil", "PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR", "aa", "E", "I", "O", "U"] as const;
export type Viseme = (typeof VISEMES)[number];

export const EMOTIONS = ["neutral", "happy", "amused", "thinking", "listening", "confident", "sheepish", "surprised"] as const;
export type Emotion = (typeof EMOTIONS)[number];

export interface FaceState {
  /** Weight 0..1 per viseme. Weights sum to about 1 while talking. */
  readonly visemes: Readonly<Record<Viseme, number>>;
  /** How far the jaw is open, 0..1, from loudness. */
  readonly jaw: number;
  readonly blinkL: number;
  readonly blinkR: number;
  /** Where the eyes look, -1..1. */
  readonly lookX: number;
  readonly lookY: number;
  readonly emotion: Emotion;
  /** 0..1, eased, so moods cross-fade. */
  readonly emotionWeight: number;
  /** The previous mood, fading out. */
  readonly lastEmotion: Emotion;
  /** Small head motion, radians. */
  readonly headYaw: number;
  readonly headPitch: number;
  readonly headRoll: number;
  readonly talking: boolean;
}

export interface FaceRig {
  /** Draws one frame. */
  apply(state: FaceState, dt: number): void;
  resize(width: number, height: number): void;
  /** Names of what this rig can move, for the machine view. */
  describe(): string;
  dispose(): void;
}

/**
 * Letters to visemes. English spelling is a loose guide to sound, but with the
 * voice's per-character timing it is close enough to read as speech; loudness
 * drives the jaw so the mouth never moves on silence.
 */
const DIGRAPHS: ReadonlyArray<readonly [string, Viseme]> = [
  ["th", "TH"],
  ["sh", "CH"],
  ["ch", "CH"],
  ["ph", "FF"],
  ["ng", "nn"],
  ["oo", "U"],
  ["ee", "I"],
  ["ou", "O"],
  ["ow", "O"],
];
const LETTER: Readonly<Record<string, Viseme>> = {
  a: "aa", e: "E", i: "I", o: "O", u: "U", y: "I",
  b: "PP", m: "PP", p: "PP",
  f: "FF", v: "FF",
  d: "DD", t: "DD", l: "DD",
  k: "kk", g: "kk", c: "kk", q: "kk", x: "kk", h: "kk",
  j: "CH",
  s: "SS", z: "SS",
  n: "nn",
  r: "RR", w: "U",
};

/** The viseme for character `i` of `text`, looking at its neighbour for digraphs. */
export function visemeAt(chars: readonly string[], i: number): Viseme {
  const c = (chars[i] ?? "").toLowerCase();
  const next = (chars[i + 1] ?? "").toLowerCase();
  const prev = (chars[i - 1] ?? "").toLowerCase();
  for (const [pair, v] of DIGRAPHS) {
    if (c + next === pair || prev + c === pair) return v;
  }
  return LETTER[c] ?? "sil";
}

/** Picks a mood from the kind and words of a gated line. The model does not choose his face. */
export function moodFor(kind: string, text: string): Emotion {
  if (kind === "fallback") return "sheepish";
  if (kind === "claim") return "confident";
  if (kind === "promise" || kind === "disclosure") return "happy";
  if (/\b(ha|haha|heh)\b|😄|lol/i.test(text)) return "amused";
  if (/[!]/.test(text) || /\b(wow|whoa|oh)\b/i.test(text)) return "surprised";
  if (/\?\s*$/.test(text)) return "listening";
  return "happy";
}

const zeroVisemes = (): Record<Viseme, number> => Object.fromEntries(VISEMES.map((v) => [v, 0])) as Record<Viseme, number>;

/** Spring toward a target: frame-rate independent smoothing. */
const approach = (current: number, target: number, rate: number, dt: number): number => current + (target - current) * (1 - Math.exp(-rate * dt));

export interface DriverInput {
  /** The viseme being spoken now, or null. */
  readonly viseme: Viseme | null;
  /** Loudness of his voice now, 0..1. */
  readonly level: number;
  /** Loudness of the visitor's voice now, 0..1. */
  readonly visitorLevel: number;
  readonly stage: "listening" | "hearing" | "thinking" | "checking" | "speaking" | "idle";
  /** Pointer or face position to look at, -1..1, or null to wander. */
  readonly gaze: { x: number; y: number } | null;
  readonly mood: Emotion;
}

export class FaceDriver {
  private visemes = zeroVisemes();
  private jaw = 0;
  private blink = 0;
  private nextBlink = 1.5;
  private blinkPhase = -1;
  private lookX = 0;
  private lookY = 0;
  private saccadeX = 0;
  private saccadeY = 0;
  private nextSaccade = 0.8;
  private emotion: Emotion = "neutral";
  private lastEmotion: Emotion = "neutral";
  private emotionWeight = 1;
  private time = 0;
  private nod = 0;

  constructor(private readonly random: () => number = Math.random) {}

  step(input: DriverInput, dt: number): FaceState {
    this.time += dt;
    const talking = input.stage === "speaking" && input.level > 0.02;

    // Mouth: the current viseme rises fast and falls a little slower, like real articulation.
    for (const v of VISEMES) {
      const target = talking && input.viseme === v ? 1 : 0;
      this.visemes[v] = approach(this.visemes[v], target, target > this.visemes[v] ? 28 : 16, dt);
    }
    this.jaw = approach(this.jaw, talking ? Math.min(1, input.level * 2.2) : 0, 22, dt);

    // Blinks: every 2-6 s, sometimes a double blink, a little more often while thinking.
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkPhase < 0) {
      this.blinkPhase = 0;
      const thinking = input.stage === "thinking" || input.stage === "checking";
      this.nextBlink = (thinking ? 1.5 : 2.2) + this.random() * 3.8;
      if (this.random() < 0.15) this.nextBlink = 0.28;
    }
    if (this.blinkPhase >= 0) {
      this.blinkPhase += dt / 0.16;
      this.blink = this.blinkPhase < 0.5 ? this.blinkPhase * 2 : Math.max(0, 2 - this.blinkPhase * 2);
      if (this.blinkPhase >= 1) {
        this.blinkPhase = -1;
        this.blink = 0;
      }
    }

    // Eyes: look at the visitor when given a point; small saccades always; up and aside while thinking.
    this.nextSaccade -= dt;
    if (this.nextSaccade <= 0) {
      this.saccadeX = (this.random() - 0.5) * 0.25;
      this.saccadeY = (this.random() - 0.5) * 0.15;
      this.nextSaccade = 0.4 + this.random() * 1.6;
    }
    const thinking = input.stage === "thinking" || input.stage === "checking";
    const baseX = thinking ? 0.45 : (input.gaze?.x ?? 0) * 0.7;
    const baseY = thinking ? 0.35 : (input.gaze?.y ?? 0) * 0.5;
    this.lookX = approach(this.lookX, baseX + this.saccadeX, 18, dt);
    this.lookY = approach(this.lookY, baseY + this.saccadeY, 18, dt);

    // Mood: cross-fade when it changes. Listening shows while the visitor talks.
    const mood: Emotion = input.stage === "hearing" ? "listening" : thinking ? "thinking" : input.mood;
    if (mood !== this.emotion) {
      this.lastEmotion = this.emotion;
      this.emotion = mood;
      this.emotionWeight = 0;
    }
    this.emotionWeight = approach(this.emotionWeight, 1, 6, dt);

    // Head: breathing, a slight lean in while listening, small nods that follow the visitor's voice.
    this.nod = approach(this.nod, input.stage === "hearing" ? input.visitorLevel : 0, 8, dt);
    const breathe = Math.sin(this.time * 1.3) * 0.012;
    const speechBob = talking ? Math.sin(this.time * 9) * 0.01 * this.jaw : 0;

    return {
      visemes: { ...this.visemes },
      jaw: this.jaw,
      blinkL: this.blink,
      blinkR: this.blink,
      lookX: this.lookX,
      lookY: this.lookY,
      emotion: this.emotion,
      emotionWeight: this.emotionWeight,
      lastEmotion: this.lastEmotion,
      headYaw: this.lookX * 0.12 + Math.sin(this.time * 0.37) * 0.02,
      headPitch: breathe + speechBob + this.nod * 0.06 * Math.sin(this.time * 6) - (input.stage === "hearing" ? 0.04 : 0),
      headRoll: thinking ? 0.05 : Math.sin(this.time * 0.29) * 0.015,
      talking,
    };
  }
}
