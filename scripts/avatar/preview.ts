// Renders the avatar through the same ModelRig the live door uses, for checking poses.
import { ModelRig } from "../../src/doors/live/rig3d";
import { VISEMES, type FaceState, type Viseme, type Emotion } from "../../src/doors/live/face";

const canvas = document.createElement("canvas");
canvas.style.cssText = "width:100%;height:100%;display:block";
document.body.style.cssText = "margin:0;background:radial-gradient(60% 50% at 50% 34%, #3a2a1c, #0f0d0b);height:100vh";
document.body.append(canvas);

const zero = () => Object.fromEntries(VISEMES.map((v) => [v, 0])) as Record<Viseme, number>;
function state(p: { viseme?: Viseme; jaw?: number; blink?: number; lookX?: number; lookY?: number; emotion?: Emotion; yaw?: number }): FaceState {
  const visemes = zero();
  if (p.viseme) visemes[p.viseme] = 1;
  return { visemes, jaw: p.jaw ?? 0, blinkL: p.blink ?? 0, blinkR: p.blink ?? 0, lookX: p.lookX ?? 0, lookY: p.lookY ?? 0, emotion: p.emotion ?? "neutral", lastEmotion: "neutral", emotionWeight: 1, headYaw: p.yaw ?? 0, headPitch: 0, headRoll: 0, talking: !!p.viseme };
}
(async () => {
  const url = new URLSearchParams(location.search).get("model") ?? "/timoney.glb";
  const rig = await ModelRig.load(canvas, url);
  rig.resize(innerWidth, innerHeight);
  (window as any).pose = (p: Parameters<typeof state>[0]) => rig.apply(state(p), 0.016);
  (window as any).describe = rig.describe();
  rig.apply(state({}), 0.016);
  (window as any).ready = true;
})().catch((e) => ((window as any).err = String(e)));
