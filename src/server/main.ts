/**
 * The voice server (ADR-011): serves the live door and runs one Conversation
 * per WebSocket. Keys stay here; the browser only ever gets gated text and audio.
 *
 * Every provider is optional except the mind, so keys can be added one at a time:
 * with no voice key the page speaks with the browser's voice, with no ears key
 * the page listens with the browser's recogniser or takes typing.
 */
import { createServer, type IncomingMessage } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import characterJson from "../../seed/character.json";
import ledgerJson from "../../seed/ledger.draft.json";
import rulebookJson from "../../seed/rulebook.json";
import { ClaudeMind, DEFAULT_CLAUDE_OPTIONS } from "../adapters/claude";
import { DEEPGRAM_DEFAULTS, DeepgramStt } from "../adapters/deepgram";
import { ELEVENLABS_DEFAULTS, ElevenLabsTts } from "../adapters/elevenlabs";
import { FileStore } from "../adapters/filestore";
import { liveLines, ScriptedMind, ScriptedStreamMind } from "../adapters/scripted";
import { DOOR_IDS, Ledger, newSession, type CheckMode, type Character, type DoorId, type Fact, type Rulebook } from "../core/index";
import { Conversation } from "./conversation";
import type { SttFactory, TtsFactory } from "./ports";
import { encodeAudio, parseClientMessage, type ServerMessage } from "./protocol";

const env = process.env;
const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const config = {
  port: num(env.PORT, 8787),
  origins: (env.TIMONEY_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  maxSessionMs: num(env.TIMONEY_MAX_SESSION_MIN, 15) * 60_000,
  maxSessions: num(env.TIMONEY_MAX_SESSIONS, 25),
  door: (DOOR_IDS as readonly string[]).includes(env.TIMONEY_DOOR ?? "") ? (env.TIMONEY_DOOR as DoorId) : ("company-site" as DoorId),
  check: (env.TIMONEY_CHECK === "rules" ? "rules" : "rules+reader") as CheckMode,
  dataPath: env.TIMONEY_DATA ?? "data/store.json",
  model: env.TIMONEY_MODEL ?? DEFAULT_CLAUDE_OPTIONS.models.default,
  quickModel: env.TIMONEY_QUICK_MODEL ?? DEFAULT_CLAUDE_OPTIONS.models.quick,
  effort: (["low", "medium", "high"].includes(env.TIMONEY_EFFORT ?? "") ? env.TIMONEY_EFFORT : DEFAULT_CLAUDE_OPTIONS.effort) as "low" | "medium" | "high",
  fast: env.TIMONEY_FAST !== "0",
};

/**
 * The live door has no way yet to pick a time to come back, so it must not offer one:
 * with the pipeline off, a not-yet ask is written down and the tracked line is spoken instead.
 */
const seedRulebook = rulebookJson as unknown as Rulebook;
const rulebook: Rulebook = { ...seedRulebook, bench: { ...seedRulebook.bench, pipelineOn: false } };
const character = characterJson as unknown as Character;
const store = new FileStore(config.dataPath);
const mind = new ClaudeMind({ ...DEFAULT_CLAUDE_OPTIONS, models: { default: config.model, complex: config.model, quick: config.quickModel }, effort: config.effort, fast: config.fast });

/**
 * Rehearsal: TIMONEY_REHEARSAL=1 runs the whole loop with canned replies and no model key,
 * to try the page, the face and barge-in. Never use it on a public address.
 */
const rehearsal = env.TIMONEY_REHEARSAL === "1";
const REHEARSAL_LINES = [
  liveLines([
    { t: "say", text: "Ha, okay, straight in." },
    { t: "claim", fact: "project-audit-platform", text: "He built an audit platform run by 14 agents, with 755 automated tests." },
    { t: "say", text: "What would you want an agent to check for you?" },
  ]),
  liveLines([
    { t: "say", text: "Honestly? Good question." },
    { t: "say", text: "That one isn't in my ledger yet." },
    { t: "say", text: "What system would it need to talk to?" },
  ], { kind: "not_yet", ask: "A rehearsal ask, for testing the page." }),
];
function rehearsalMind(): ScriptedStreamMind {
  return new ScriptedStreamMind(Array.from({ length: 200 }, (_, i) => REHEARSAL_LINES[i % REHEARSAL_LINES.length] ?? ""), 12);
}

const elevenKey = env.ELEVENLABS_API_KEY;
const elevenVoice = env.ELEVENLABS_VOICE_ID;
const tts: TtsFactory | null =
  elevenKey && elevenVoice
    ? (listener) =>
        new ElevenLabsTts(
          {
            apiKey: elevenKey,
            voiceId: elevenVoice,
            modelId: env.ELEVENLABS_MODEL ?? ELEVENLABS_DEFAULTS.modelId,
            stability: num(env.ELEVENLABS_STABILITY, ELEVENLABS_DEFAULTS.stability),
            similarityBoost: ELEVENLABS_DEFAULTS.similarityBoost,
            speed: num(env.ELEVENLABS_SPEED, ELEVENLABS_DEFAULTS.speed),
          },
          listener,
        )
    : null;
const deepgramKey = env.DEEPGRAM_API_KEY;
const stt: SttFactory | null = deepgramKey ? (listener) => new DeepgramStt({ ...DEEPGRAM_DEFAULTS, apiKey: deepgramKey }, listener) : null;

/**
 * The face, served at /avatar so the page can load it: GLB, glTF (embedded) or VRM.
 * Default is Timoney's own bust (assets/timoney.glb, built by scripts/avatar/build_timoney.py).
 * TIMONEY_AVATAR swaps in another model; TIMONEY_AVATAR=none falls back to the flat disc.
 */
// dist/server.mjs sits one level under the repo root, src/server/main.ts two.
const ownFace = ["../assets/timoney.glb", "../../assets/timoney.glb"].map((p) => fileURLToPath(new URL(p, import.meta.url))).find((p) => existsSync(p)) ?? null;
const avatarPath = env.TIMONEY_AVATAR === "none" ? null : env.TIMONEY_AVATAR ?? ownFace;
const avatarType = avatarPath && /\.vrm$/i.test(avatarPath) ? "vrm" : "glb";

const pagePath = fileURLToPath(new URL("./live.html", import.meta.url));
let page: string;
try {
  page = readFileSync(pagePath, "utf8");
} catch {
  page = "<!doctype html><p>Build the live door first: npm run build:live</p>";
}

function originAllowed(request: IncomingMessage): boolean {
  if (config.origins.length === 0) return true;
  const origin = request.headers.origin ?? "";
  return config.origins.includes(origin);
}

const http = createServer((request, response) => {
  if (request.url === "/healthz") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true, voice: tts !== null, ears: stt !== null, model: config.model }));
    return;
  }
  if (request.url === "/avatar" && avatarPath) {
    try {
      const body = readFileSync(avatarPath);
      response.writeHead(200, { "content-type": "model/gltf-binary", "cache-control": "public, max-age=300" });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
    return;
  }
  if (request.url === "/" || request.url?.startsWith("/?")) {
    response.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // The page runs only its own inline code and talks only to this server.
      "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' blob:; media-src 'self' blob:; worker-src blob:; img-src 'self' data: blob:",
      "permissions-policy": "microphone=(self)",
    });
    response.end(page);
    return;
  }
  response.writeHead(404).end();
});

const wss = new WebSocketServer({ server: http, path: "/live", maxPayload: 256 * 1024 });
let sessions = 0;

wss.on("connection", async (socket: WebSocket, request: IncomingMessage) => {
  const send = (message: ServerMessage): void => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };
  if (!originAllowed(request) || sessions >= config.maxSessions) {
    send({ type: "error", message: sessions >= config.maxSessions ? "Timoney is busy right now. Try again in a minute." : "This page may not use Timoney.", fatal: true });
    socket.close();
    return;
  }
  sessions += 1;
  const ledger = Ledger.from(ledgerJson.facts as unknown as Fact[], await store.loadOverlay().catch(() => ({})));
  let id = 0;
  const convo = new Conversation({
    engine: { mind: rehearsal ? new ScriptedMind(Array.from({ length: 50 }, () => '{"fit":true,"size":"small","demo":"A rehearsal demo."}')) : mind, streamMind: rehearsal ? rehearsalMind() : mind, store, ledger, rulebook, character, now: () => new Date(), newId: () => `gap-${Date.now().toString(36)}-${(id += 1)}`, timeZone: "America/New_York" },
    session: newSession({ door: config.door, register: "house", check: config.check, opened: true }),
    tts,
    stt,
    send,
    sendAudio: (turn, pcm) => {
      if (socket.readyState === socket.OPEN) socket.send(encodeAudio(turn, pcm), { binary: true });
    },
  });
  send({ type: "ready", voice: convo.hasVoice, ears: convo.hasEars, door: config.door, maxSessionMs: config.maxSessionMs, avatar: avatarPath ? `/avatar#${avatarType}` : null });

  const limit = setTimeout(() => {
    send({ type: "error", message: "That's the end of this session. Reload to start again.", fatal: true });
    socket.close();
  }, config.maxSessionMs);

  let opened = false;
  socket.on("message", (data, isBinary) => {
    if (isBinary) {
      const bytes = data instanceof Buffer ? data : Buffer.from(data as ArrayBuffer);
      convo.hearAudio(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return;
    }
    const message = parseClientMessage(data.toString());
    if (!message) return;
    if (message.type === "hello" && !opened) {
      opened = true;
      convo.open();
    } else if (message.type === "text") convo.hearText(message.text);
    else if (message.type === "barge") convo.barge(message.turn, message.heardChars);
    else if (message.type === "heard") convo.heard(message.turn, message.heardChars);
  });
  socket.on("close", () => {
    clearTimeout(limit);
    sessions -= 1;
    convo.close();
  });
});

http.listen(config.port, () => {
  if (rehearsal) console.log("REHEARSAL MODE: canned replies, no model.");
  console.log(`Timoney live on http://localhost:${config.port}  mind=${config.model}${config.fast ? " (fast)" : ""}  voice=${tts ? "elevenlabs" : "browser"}  ears=${stt ? "deepgram" : "browser"}`);
});
