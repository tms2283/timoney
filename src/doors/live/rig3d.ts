/**
 * Drives a 3D character (GLB, glTF or VRM) from a FaceState (ADR-011). Built to
 * take Tim's own models: it looks for the shape names rigs usually ship with and
 * uses whatever it finds, in this order:
 *   1. Oculus visemes (viseme_aa, viseme_PP, ...), as Ready Player Me and most lip-sync rigs name them.
 *   2. ARKit's 52 blendshapes (jawOpen, mouthFunnel, eyeBlinkLeft, ...).
 *   3. VRM expressions (aa, ih, ou, ee, oh, blink, happy, ...).
 * Eye and head bones are turned when present. Nothing here knows about the gate.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { VRMLoaderPlugin, type VRM } from "@pixiv/three-vrm";
import type { Emotion, FaceRig, FaceState, Viseme } from "./face";

type Weights = Readonly<Record<string, number>>;

/** Each viseme as a mix of ARKit shapes, for rigs that have ARKit shapes but no visemes. */
const VISEME_ARKIT: Readonly<Record<Viseme, Weights>> = {
  sil: {},
  PP: { mouthClose: 0.6, mouthPressLeft: 0.4, mouthPressRight: 0.4 },
  FF: { mouthRollLower: 0.55, mouthUpperUpLeft: 0.2, mouthUpperUpRight: 0.2, jawOpen: 0.05 },
  TH: { jawOpen: 0.15, tongueOut: 0.35 },
  DD: { jawOpen: 0.2, mouthStretchLeft: 0.1, mouthStretchRight: 0.1 },
  kk: { jawOpen: 0.25 },
  CH: { mouthFunnel: 0.5, jawOpen: 0.15, mouthShrugUpper: 0.2 },
  SS: { mouthStretchLeft: 0.3, mouthStretchRight: 0.3, jawOpen: 0.08 },
  nn: { jawOpen: 0.12, mouthClose: 0.1 },
  RR: { mouthPucker: 0.35, jawOpen: 0.15 },
  aa: { jawOpen: 0.62 },
  E: { mouthStretchLeft: 0.4, mouthStretchRight: 0.4, jawOpen: 0.3 },
  I: { mouthSmileLeft: 0.4, mouthSmileRight: 0.4, jawOpen: 0.2 },
  O: { mouthFunnel: 0.6, jawOpen: 0.4 },
  U: { mouthPucker: 0.8, jawOpen: 0.15 },
};

const VISEME_VRM: Readonly<Record<Viseme, Weights>> = {
  sil: {}, PP: {}, FF: { ih: 0.2 }, TH: { ih: 0.3 }, DD: { ih: 0.35 }, kk: { aa: 0.3 }, CH: { ou: 0.4 }, SS: { ih: 0.4 },
  nn: { ih: 0.2 }, RR: { ou: 0.4 }, aa: { aa: 1 }, E: { ee: 0.8 }, I: { ih: 0.9 }, O: { oh: 1 }, U: { ou: 1 },
};

const EMOTION_ARKIT: Readonly<Record<Emotion, Weights>> = {
  neutral: {},
  happy: { mouthSmileLeft: 0.45, mouthSmileRight: 0.45, cheekSquintLeft: 0.25, cheekSquintRight: 0.25 },
  amused: { mouthSmileLeft: 0.8, mouthSmileRight: 0.8, eyeSquintLeft: 0.35, eyeSquintRight: 0.35, cheekSquintLeft: 0.4, cheekSquintRight: 0.4 },
  thinking: { browInnerUp: 0.3, browDownLeft: 0.25, mouthPressLeft: 0.25, mouthRollLower: 0.1 },
  listening: { browInnerUp: 0.25, mouthSmileLeft: 0.12, mouthSmileRight: 0.12 },
  confident: { mouthSmileLeft: 0.25, mouthSmileRight: 0.3, browOuterUpRight: 0.15 },
  sheepish: { browInnerUp: 0.55, mouthSmileLeft: 0.2, mouthSmileRight: 0.05, mouthRollLower: 0.15 },
  surprised: { browInnerUp: 0.6, browOuterUpLeft: 0.55, browOuterUpRight: 0.55, eyeWideLeft: 0.4, eyeWideRight: 0.4, jawOpen: 0.1 },
};

const EMOTION_VRM: Readonly<Record<Emotion, Weights>> = {
  neutral: {}, happy: { happy: 0.5 }, amused: { happy: 0.9 }, thinking: { relaxed: 0.2 }, listening: { relaxed: 0.3 },
  confident: { relaxed: 0.4, happy: 0.2 }, sheepish: { sad: 0.3, happy: 0.2 }, surprised: { surprised: 0.8 },
};

/** Shape names compared without case, separators or exporter prefixes such as "blendShape1.". */
const key = (name: string): string => name.replace(/^.*[.:|]/, "").replace(/[_\-\s]/g, "").toLowerCase();

interface Target {
  readonly mesh: THREE.Mesh;
  readonly index: number;
}

export class ModelRig implements FaceRig {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(22, 1, 0.01, 100);
  private readonly shapes = new Map<string, Target[]>();
  private vrm: VRM | null = null;
  private head: THREE.Object3D | null = null;
  private eyes: THREE.Object3D[] = [];
  private headRest = new THREE.Quaternion();
  private mode: "visemes" | "arkit" | "vrm" | "none" = "none";
  private mixer: THREE.AnimationMixer | null = null;
  private readonly clips: string[] = [];

  private constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const key1 = new THREE.DirectionalLight(0xfff1e0, 2.2);
    key1.position.set(1.2, 1.6, 2);
    const rim = new THREE.DirectionalLight(0x9fb8ff, 1.4);
    rim.position.set(-1.5, 1.2, -1.5);
    this.scene.add(key1, rim, new THREE.AmbientLight(0xffffff, 0.25));
  }

  /** Loads a model and frames its face. Rejects if the file cannot be read. */
  static async load(canvas: HTMLCanvasElement, url: string): Promise<ModelRig> {
    const rig = new ModelRig(canvas);
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = (gltf.userData as { vrm?: VRM }).vrm ?? null;
    const root = vrm?.scene ?? gltf.scene;
    rig.vrm = vrm;
    rig.scene.add(root);
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        for (const [name, index] of Object.entries(mesh.morphTargetDictionary)) {
          const k = key(name);
          rig.shapes.set(k, [...(rig.shapes.get(k) ?? []), { mesh, index }]);
        }
      }
      const n = object.name.toLowerCase();
      if ((!rig.head || n === "head") && /(^|[^a-z])head$|^head|j_bip_c_head|mixamorighead/.test(n)) rig.head = object;
      if (/(left|right|l_|r_|_l$|_r$).*eye$|^eye[_.]?(l|r|left|right)$|j_adj_[lr]_faceeye/.test(n)) rig.eyes.push(object);
    });
    if (vrm?.humanoid) {
      rig.head = vrm.humanoid.getNormalizedBoneNode("head") ?? rig.head;
      const l = vrm.humanoid.getNormalizedBoneNode("leftEye");
      const r = vrm.humanoid.getNormalizedBoneNode("rightEye");
      rig.eyes = [l, r].filter((x): x is THREE.Object3D => x !== null);
    }
    if (rig.head) rig.headRest.copy(rig.head.quaternion);
    rig.mode = rig.shapes.has("visemeaa") ? "visemes" : rig.shapes.has("jawopen") ? "arkit" : vrm?.expressionManager ? "vrm" : "none";
    if (gltf.animations.length > 0) {
      // Tim's models may ship idle animations: play the first one that looks like an idle, under the face.
      const mixer = new THREE.AnimationMixer(root);
      const idle = gltf.animations.find((clip) => /idle|breath/i.test(clip.name)) ?? null;
      if (idle) mixer.clipAction(idle).play();
      rig.mixer = mixer;
      rig.clips.push(...gltf.animations.map((clip) => clip.name));
    }
    rig.frame(root);
    return rig;
  }

  private frame(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const target = new THREE.Vector3();
    let span: number;
    // With a head node, frame head and shoulders from the head's own size; otherwise guess from the whole model.
    const headBox = this.head ? new THREE.Box3().setFromObject(this.head) : null;
    if (headBox && !headBox.isEmpty()) {
      const headSize = headBox.getSize(new THREE.Vector3());
      headBox.getCenter(target);
      span = headSize.y * 2.5;
      target.y -= headSize.y * 0.42;
    } else {
      target.set((box.min.x + box.max.x) / 2, box.max.y - size.y * 0.12, (box.min.z + box.max.z) / 2);
      span = Math.min(size.y, Math.max(size.x, size.y * 0.32));
    }
    const distance = span / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.camera.position.set(target.x, target.y + span * 0.06, target.z + distance);
    this.camera.lookAt(target.x, target.y, target.z);
  }

  private set(weights: Map<string, number>, name: string, value: number): void {
    const k = key(name);
    weights.set(k, Math.min(1, (weights.get(k) ?? 0) + value));
  }

  apply(state: FaceState, dt: number): void {
    const w = new Map<string, number>();
    const mix = (table: Weights, scale: number) => {
      for (const [name, value] of Object.entries(table)) this.set(w, name, value * scale);
    };
    // Mouth.
    for (const [v, weight] of Object.entries(state.visemes) as Array<[Viseme, number]>) {
      if (weight < 0.01) continue;
      const scale = weight * (0.45 + state.jaw * 0.75);
      if (this.mode === "visemes") this.set(w, `viseme_${v}`, scale);
      else if (this.mode === "arkit") mix(VISEME_ARKIT[v], scale);
      else if (this.mode === "vrm") mix(VISEME_VRM[v], scale);
    }
    // Mood, cross-faded.
    const moods = this.mode === "vrm" ? EMOTION_VRM : EMOTION_ARKIT;
    mix(moods[state.emotion], state.emotionWeight);
    mix(moods[state.lastEmotion], 1 - state.emotionWeight);
    // Eyes.
    if (this.mode === "vrm") {
      this.set(w, "blink", Math.max(state.blinkL, state.blinkR));
    } else {
      this.set(w, "eyeBlinkLeft", state.blinkL);
      this.set(w, "eyeBlinkRight", state.blinkR);
      this.set(w, "eyesClosed", Math.max(state.blinkL, state.blinkR));
      const x = state.lookX;
      const y = state.lookY;
      this.set(w, "eyeLookOutLeft", Math.max(0, -x));
      this.set(w, "eyeLookInRight", Math.max(0, -x));
      this.set(w, "eyeLookInLeft", Math.max(0, x));
      this.set(w, "eyeLookOutRight", Math.max(0, x));
      this.set(w, "eyeLookUpLeft", Math.max(0, y));
      this.set(w, "eyeLookUpRight", Math.max(0, y));
      this.set(w, "eyeLookDownLeft", Math.max(0, -y));
      this.set(w, "eyeLookDownRight", Math.max(0, -y));
    }

    if (this.vrm?.expressionManager) {
      const em = this.vrm.expressionManager;
      for (const name of ["aa", "ih", "ou", "ee", "oh", "blink", "happy", "angry", "sad", "relaxed", "surprised"]) em.setValue(name, w.get(name) ?? 0);
      this.vrm.lookAt?.lookAt(new THREE.Vector3(state.lookX * 2, 1.4 + state.lookY, 3));
    }
    for (const [k, targets] of this.shapes) {
      const value = w.get(k) ?? 0;
      for (const t of targets) if (t.mesh.morphTargetInfluences) t.mesh.morphTargetInfluences[t.index] = value;
    }
    if (this.mode !== "vrm") for (const eye of this.eyes) eye.rotation.set(-state.lookY * 0.25, state.lookX * 0.35, 0);
    if (this.head) {
      const offset = new THREE.Quaternion().setFromEuler(new THREE.Euler(state.headPitch, state.headYaw, state.headRoll));
      this.head.quaternion.copy(this.headRest).multiply(offset);
    }
    this.mixer?.update(dt);
    this.vrm?.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  describe(): string {
    const lips = { visemes: "Oculus visemes", arkit: "ARKit blendshapes", vrm: "VRM expressions", none: "no mouth shapes found" }[this.mode];
    return `3D model: ${lips}; ${this.shapes.size} shapes; ${this.eyes.length} eye bones; head bone ${this.head ? "yes" : "no"}${this.clips.length ? `; clips: ${this.clips.join(", ")}` : ""}`;
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
