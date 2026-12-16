/**
 * The live door (ADR-011): talk to Timoney out loud, see his face, interrupt him.
 * A thin view over the voice server. It never sees the model's raw text: every
 * line it shows or speaks arrived as a gated part.
 *
 * Faces: Tim's own model (from the server, or dropped onto the page as a .glb
 * or .vrm file) drives through ModelRig; otherwise the 2D stand-in.
 */
import type { SpokenLine } from "../../core/index";
import { decodeAudio, type ReceiptView, type ServerMessage, type Stage } from "../../server/protocol";
import { Mic, Player } from "./audio";
import { FaceDriver, moodFor, visemeAt, type Emotion, type FaceRig, type Viseme } from "./face";
import { DiscRig } from "./rig2d";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

const stageEl = $("stage");
const canvas2d = $<HTMLCanvasElement>("face2d");
const canvas3d = $<HTMLCanvasElement>("face3d");
const startBtn = $<HTMLButtonElement>("start");
const words = $("words");
const heard = $("heard");
const receipt = $("receipt");
const status = $("status");
const latency = $("latency");
const form = $<HTMLFormElement>("type");
const input = $<HTMLInputElement>("say");
const rigInfo = $("rig");
const drop = $("drop");

let socket: WebSocket | null = null;
let ctx: AudioContext | null = null;
let player: Player | null = null;
let mic: Mic | null = null;
let stage: Stage | "idle" = "idle";
let mood: Emotion = "neutral";
let visitorLevel = 0;
let gaze: { x: number; y: number } | null = null;
let serverVoice = false;
let serverEars = false;
let rig: FaceRig = new DiscRig(canvas2d);
const driver = new FaceDriver();
/** Parts of the current turn, kept so the page can show which line is being spoken. */
let parts: Array<{ charStart: number; el: HTMLElement; lines: readonly SpokenLine[] }> = [];
let currentTurn = -1;
let lastMetrics: { firstAudioMs: number | null; speculative: boolean } | null = null;

// ── Captions and receipt ─────────────────────────────────────────────────

function setStage(next: Stage | "idle"): void {
  stage = next;
  stageEl.dataset.stage = next;
  status.textContent = { idle: "", listening: "Listening", hearing: "Hearing you", thinking: "Thinking", checking: "Checking the facts", speaking: "Speaking" }[next];
}

function showPart(turn: number, charStart: number, lines: readonly SpokenLine[]): void {
  if (turn !== currentTurn) {
    currentTurn = turn;
    parts = [];
    words.replaceChildren();
    receipt.replaceChildren();
  }
  const p = document.createElement("span");
  p.className = "part";
  for (const line of lines) {
    const span = document.createElement("span");
    span.className = `line ${line.kind}`;
    span.textContent = `${line.text} `;
    p.append(span);
    if (line.kind === "claim") addProof(line);
  }
  // With the browser's voice there is no character timing: show the line as it is handed over.
  if (!serverVoice) p.classList.add("said");
  words.append(p);
  parts.push({ charStart, el: p, lines });
  const last = lines[lines.length - 1];
  if (last) mood = moodFor(last.kind, last.text);
}

/** Every claim prints its proof as he says it: the fact, its grade and where to check it. */
function addProof(line: Extract<SpokenLine, { kind: "claim" }>): void {
  const card = document.createElement("div");
  card.className = "proof";
  const id = document.createElement("b");
  id.textContent = line.factId;
  const grade = document.createElement("span");
  grade.className = "grade";
  grade.textContent = line.grade ?? "ungraded";
  if (line.draft) grade.textContent += " · draft";
  const ev = document.createElement("small");
  ev.textContent = line.evidence.map((e) => `${e.kind}: ${e.ref} (checked ${e.checkedOn})`).join(" · ");
  card.append(id, grade, ev);
  receipt.append(card);
}

function showReceipt(r: ReceiptView): void {
  const row = document.createElement("div");
  row.className = "verdict";
  const bits = [
    r.outcome === "passed" ? "Every line passed the fact check" : r.outcome === "passed-after-retry" ? `Passed after ${r.redrafts} redraft${r.redrafts === 1 ? "" : "s"}` : "Fell back to a fixed line",
    r.cut.length ? `stopped early (${r.cut.join(", ")})` : "",
    r.interrupted ? `you cut in after ${r.partsHeard} of ${r.partsReleased} lines` : "",
    r.secondReader === "passed" ? "second reader cleared a line" : "",
    r.gapLogged ? "ask written down" : "",
  ].filter(Boolean);
  row.textContent = bits.join(" · ");
  receipt.append(row);
}

function showLatency(): void {
  if (!lastMetrics || lastMetrics.firstAudioMs === null) return;
  latency.textContent = `${lastMetrics.firstAudioMs} ms from your last word to his first${lastMetrics.speculative ? " · started early" : ""}`;
}

// ── Voice in and out ─────────────────────────────────────────────────────

function send(message: object): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** The visitor talked over him: stop now, locally, then tell the server how much they heard. */
function barge(): void {
  if (serverVoice && player?.playing) {
    const chars = player.stop();
    send({ type: "barge", turn: player.turn, heardChars: chars });
  } else if (!serverVoice && speechSynthesis.speaking) {
    speechSynthesis.cancel();
    send({ type: "barge", turn: currentTurn, heardChars: browserHeard });
  }
}

let browserHeard = 0;
let browserViseme: Viseme | null = null;
/** No voice key on the server: speak with the browser's voice, and shape the mouth from word boundaries. */
function speakInBrowser(turn: number, charStart: number, text: string): void {
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.05;
  let word = "";
  let wordAt = 0;
  u.onboundary = (e) => {
    word = text.slice(e.charIndex, e.charIndex + (e.charLength || 6));
    wordAt = performance.now();
    browserHeard = charStart + e.charIndex;
  };
  const tick = window.setInterval(() => {
    const i = Math.floor((performance.now() - wordAt) / 70);
    browserViseme = word && i < word.length ? visemeAt([...word], i) : "sil";
  }, 30);
  u.onend = () => {
    window.clearInterval(tick);
    browserViseme = null;
    if (turn === currentTurn && !speechSynthesis.pending) setStage("listening");
  };
  setStage("speaking");
  speechSynthesis.speak(u);
}

type Recognition = { continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onspeechstart: (() => void) | null; onend: (() => void) | null };

/** No ears key on the server: use the browser's recogniser. Slower turn-taking, but it works. */
function listenInBrowser(): boolean {
  const Ctor = (window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;
  if (!Ctor) return false;
  const rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = "en-US";
  rec.onspeechstart = () => setStage("hearing");
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const result = e.results[i];
      const text = result?.[0]?.transcript.trim() ?? "";
      if (!text) continue;
      heard.textContent = text;
      if (result?.isFinal) send({ type: "text", text });
    }
  };
  rec.onend = () => rec.start();
  rec.start();
  return true;
}

function onMessage(message: ServerMessage): void {
  switch (message.type) {
    case "ready":
      serverVoice = message.voice;
      serverEars = message.ears;
      if (message.avatar && !new URLSearchParams(location.search).has("model")) void loadModel(message.avatar.split("#")[0] ?? message.avatar);
      send({ type: "hello" });
      if (!serverEars && !listenInBrowser()) heard.textContent = "Type below to talk to him. This browser has no speech recogniser.";
      break;
    case "caption":
      heard.textContent = message.text;
      heard.classList.toggle("final", message.final);
      break;
    case "stage":
      setStage(message.stage);
      break;
    case "part":
      showPart(message.turn, message.charStart, message.lines);
      if (!serverVoice) speakInBrowser(message.turn, message.charStart, message.lines.map((l) => l.text).join(" "));
      break;
    case "align":
      player?.align(message.turn, message.chars, message.startMs, message.durMs);
      break;
    case "stop":
      if (player && player.turn === message.turn) send({ type: "heard", turn: message.turn, heardChars: player.stop() });
      if (!serverVoice) speechSynthesis.cancel();
      break;
    case "audio-end":
      break;
    case "receipt":
      showReceipt(message.receipt);
      break;
    case "metrics":
      lastMetrics = message;
      showLatency();
      break;
    case "error":
      status.textContent = message.message;
      if (message.fatal) setStage("idle");
      break;
  }
}

async function start(): Promise<void> {
  startBtn.disabled = true;
  ctx = new AudioContext({ latencyHint: "interactive" });
  player = new Player(ctx);
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`;
  socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  socket.onmessage = (event) => {
    if (typeof event.data === "string") {
      try {
        onMessage(JSON.parse(event.data) as ServerMessage);
      } catch {
        /* ignore a malformed frame */
      }
      return;
    }
    const audio = decodeAudio(event.data as ArrayBuffer);
    if (audio && player) {
      player.play(audio.turn, audio.pcm);
      if (stage !== "speaking") setStage("speaking");
    }
  };
  socket.onclose = () => {
    setStage("idle");
    status.textContent = "Disconnected. Reload to talk again.";
  };
  stageEl.classList.add("live");
  startBtn.hidden = true;
  form.hidden = false;
  try {
    mic = new Mic(ctx, {
      onFrame: (pcm) => {
        if (serverEars && socket?.readyState === WebSocket.OPEN) socket.send(pcm);
      },
      onVoiceStart: () => barge(),
      onLevel: (level) => (visitorLevel = level),
    });
    await mic.start();
  } catch {
    heard.textContent = "No microphone. Type below to talk to him.";
  }
}

// ── Faces ────────────────────────────────────────────────────────────────

async function loadModel(url: string): Promise<void> {
  rigInfo.textContent = "Loading the 3D model…";
  try {
    const { ModelRig } = await import("./rig3d");
    const model = await ModelRig.load(canvas3d, url);
    rig.dispose();
    rig = model;
    stageEl.classList.add("has-model");
    resize();
    rigInfo.textContent = model.describe();
  } catch (error) {
    rigInfo.textContent = `Could not load that model: ${error instanceof Error ? error.message : "unknown error"}. Using the stand-in face.`;
  }
}

function resize(): void {
  const box = (stageEl.classList.contains("has-model") ? canvas3d : canvas2d).getBoundingClientRect();
  rig.resize(box.width, box.height);
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  let viseme: Viseme | null = browserViseme;
  let level = browserViseme && browserViseme !== "sil" ? 0.35 : 0;
  if (player) {
    const cur = player.current();
    if (cur) viseme = visemeAt(cur.chars, cur.index);
    level = Math.max(level, player.level());
    // Highlight the line being spoken.
    const spoken = player.heardChars();
    if (serverVoice) for (const p of parts) p.el.classList.toggle("said", spoken > p.charStart);
  }
  rig.apply(driver.step({ viseme, level, visitorLevel, stage, gaze, mood }, dt), dt);
  requestAnimationFrame(frame);
}

// ── Wiring ───────────────────────────────────────────────────────────────

startBtn.addEventListener("click", () => void start());
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  barge();
  send({ type: "text", text });
  input.value = "";
});
window.addEventListener("resize", resize);
window.addEventListener("pointermove", (e) => {
  gaze = { x: (e.clientX / window.innerWidth) * 2 - 1, y: -((e.clientY / window.innerHeight) * 2 - 1) };
});
window.addEventListener("pointerleave", () => (gaze = null));
// Drop a .glb or .vrm onto the page to try a face without touching the server.
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.hidden = false;
});
window.addEventListener("dragleave", () => (drop.hidden = true));
window.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file && /\.(glb|gltf|vrm)$/i.test(file.name)) void loadModel(URL.createObjectURL(file));
});

const param = new URLSearchParams(location.search).get("model");
if (param && /^\/[\w\-./]+$/.test(param)) void loadModel(param);
resize();
requestAnimationFrame(frame);
