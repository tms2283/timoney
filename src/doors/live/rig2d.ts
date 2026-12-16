/**
 * The stand-in face, drawn in 2D, used until Tim's model is loaded or when
 * WebGL is unavailable. Deliberately not human: a lit glass disc with two eyes
 * and a mouth made of light, so nobody mistakes him for a person.
 */
import type { Emotion, FaceRig, FaceState, Viseme } from "./face";

/** Mouth openness, width and roundness per viseme. */
const SHAPE: Readonly<Record<Viseme, readonly [number, number, number]>> = {
  sil: [0, 1, 0], PP: [0, 0.9, 0], FF: [0.12, 1, 0], TH: [0.2, 1, 0], DD: [0.3, 1, 0], kk: [0.38, 0.95, 0], CH: [0.3, 0.7, 0.6],
  SS: [0.14, 1.15, 0], nn: [0.18, 1, 0], RR: [0.3, 0.75, 0.5], aa: [0.95, 1, 0], E: [0.55, 1.2, 0], I: [0.35, 1.25, 0], O: [0.75, 0.7, 0.9], U: [0.4, 0.55, 1],
};

const BROW: Readonly<Record<Emotion, readonly [number, number]>> = {
  // [lift, tilt]: tilt > 0 raises the inner ends (worried), < 0 lowers them (focused).
  neutral: [0, 0], happy: [0.15, 0], amused: [0.2, -0.05], thinking: [0.1, -0.25], listening: [0.25, 0.15], confident: [0.05, -0.1], sheepish: [0.3, 0.45], surprised: [0.6, 0.1],
};
const SMILE: Readonly<Record<Emotion, number>> = { neutral: 0.05, happy: 0.5, amused: 0.85, thinking: -0.1, listening: 0.2, confident: 0.35, sheepish: 0.15, surprised: 0 };

export class DiscRig implements FaceRig {
  private readonly ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private t = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D canvas.");
    this.ctx = ctx;
  }

  resize(width: number, height: number): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.w = width;
    this.h = height;
  }

  apply(s: FaceState, dt: number): void {
    this.t += dt;
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    const r = Math.min(w, h) * 0.34;
    const cx = w / 2 + s.headYaw * r * 0.6;
    const cy = h / 2 + s.headPitch * r * 0.8;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(s.headRoll);

    // The disc: a warm glow that breathes, brighter while he talks.
    const glow = ctx.createRadialGradient(0, -r * 0.2, r * 0.1, 0, 0, r * 1.5);
    glow.addColorStop(0, `rgba(255, 196, 120, ${0.22 + s.jaw * 0.12})`);
    glow.addColorStop(0.55, "rgba(255, 150, 80, 0.06)");
    glow.addColorStop(1, "rgba(255, 150, 80, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5, 0, Math.PI * 2);
    ctx.fill();
    const glass = ctx.createLinearGradient(0, -r, 0, r);
    glass.addColorStop(0, "#2b2622");
    glass.addColorStop(1, "#14110f");
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 214, 160, 0.18)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const light = "#ffd9a6";
    const mood = (table: Readonly<Record<Emotion, number>>) => table[s.emotion] * s.emotionWeight + table[s.lastEmotion] * (1 - s.emotionWeight);
    const brow = (i: 0 | 1) => BROW[s.emotion][i] * s.emotionWeight + BROW[s.lastEmotion][i] * (1 - s.emotionWeight);

    // Eyes and brows.
    for (const side of [-1, 1] as const) {
      const ex = side * r * 0.36;
      const ey = -r * 0.12;
      const open = 1 - (side < 0 ? s.blinkL : s.blinkR);
      const squint = Math.max(0, mood(SMILE) - 0.5) * 0.5;
      const eh = r * 0.17 * Math.max(0.06, open - squint);
      ctx.fillStyle = light;
      ctx.shadowColor = "rgba(255, 200, 130, 0.8)";
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.ellipse(ex + s.lookX * r * 0.07, ey - s.lookY * r * 0.05, r * 0.075, eh / 2 + r * 0.01, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      const lift = brow(0) * r * 0.12;
      const tilt = brow(1) * r * 0.08;
      ctx.strokeStyle = "rgba(255, 217, 166, 0.75)";
      ctx.lineWidth = r * 0.03;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(ex - side * r * 0.11, ey - r * 0.2 - lift - tilt);
      ctx.lineTo(ex + side * r * 0.11, ey - r * 0.2 - lift + tilt * 0.3);
      ctx.stroke();
    }

    // Mouth: blend the viseme shapes by weight, then open by loudness.
    let open = 0;
    let width = 0;
    let round = 0;
    let total = 0;
    for (const [v, weight] of Object.entries(s.visemes) as Array<[Viseme, number]>) {
      const [o, wd, rd] = SHAPE[v];
      open += o * weight;
      width += wd * weight;
      round += rd * weight;
      total += weight;
    }
    if (total > 0.001) {
      open /= total;
      width /= total;
      round /= total;
    } else width = 1;
    open *= 0.35 + s.jaw * 0.9;
    const smile = mood(SMILE);
    const mw = r * 0.26 * width * (1 - round * 0.35);
    const mh = r * 0.22 * open;
    const my = r * 0.36;
    ctx.fillStyle = light;
    ctx.strokeStyle = light;
    ctx.shadowColor = "rgba(255, 200, 130, 0.7)";
    ctx.shadowBlur = 12;
    if (mh < r * 0.02) {
      ctx.lineWidth = r * 0.03;
      ctx.beginPath();
      ctx.moveTo(-mw, my - smile * r * 0.06);
      ctx.quadraticCurveTo(0, my + smile * r * 0.1, mw, my - smile * r * 0.06);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-mw, my - smile * r * 0.05);
      ctx.quadraticCurveTo(0, my - mh * 0.5 + smile * r * 0.04, mw, my - smile * r * 0.05);
      ctx.quadraticCurveTo(0, my + mh + smile * r * 0.06, -mw, my - smile * r * 0.05);
      ctx.fill();
    }
    ctx.restore();
  }

  describe(): string {
    return "stand-in face (2D disc): visemes, blinks, gaze, moods";
  }

  dispose(): void {}
}
