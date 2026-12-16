#!/usr/bin/env node
// Designs Timoney's own voice with ElevenLabs Voice Design: no clone of anyone.
//
//   node --env-file=.env scripts/voice/design_voice.mjs design      # writes voice-previews/
//   node --env-file=.env scripts/voice/design_voice.mjs save <generated_voice_id> [name]
//
// "design" asks for three takes on each direction below and writes them as MP3s with
// an index.html to listen and compare. "save" turns the take you pick into a voice in
// your ElevenLabs library and prints the ELEVENLABS_VOICE_ID line for .env.
//
// API: POST /v1/text-to-voice/design, then POST /v1/text-to-voice
// (https://elevenlabs.io/docs/api-reference/text-to-voice/design).

import { mkdirSync, writeFileSync } from "node:fs";

const API = "https://api.elevenlabs.io/v1";
const key = process.env.ELEVENLABS_API_KEY;
if (!key) {
  console.error("ELEVENLABS_API_KEY is not set. Put it in .env or the environment.");
  process.exit(1);
}

// One character, three readings of him. Each keeps the same core: warm, quick, honest,
// funny without trying hard. None names or imitates a real person.
const DIRECTIONS = {
  "warm-baritone":
    "A warm, quick-witted American man in his mid thirties. Friendly salesman who is sharp but never pushy. " +
    "Clear mid-low baritone with a smile in the voice, relaxed confident pacing, a dry playful edge. " +
    "Studio quality, close microphone, neutral American accent.",
  "bright-showman":
    "An upbeat, charismatic American man around thirty, a charming late-night host energy. " +
    "Bright mid-range voice, crisp diction, lively rhythm with well-timed pauses, sounds like he is about to laugh. " +
    "Studio quality, close microphone, neutral American accent.",
  "calm-confidant":
    "A calm, self-assured American man in his late thirties who sounds like the smartest friend you have. " +
    "Smooth, rich lower voice, unhurried and intimate, gentle humor, trustworthy and direct. " +
    "Studio quality, close microphone, neutral American accent.",
};

// What he would actually say: an AI that admits it, sells with proof, and jokes a little.
const SAMPLE =
  "Hi, I'm Timoney, Tim's AI. Yes, an actual AI, I'd rather say that up front. " +
  "He built me to convince you to hire him, which is a little awkward, so I'll just show you instead. " +
  "Ask me anything he's built, and I'll tell you what's tested, what's not yet, and how I know. Deal?";

async function call(path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 409) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json();
  }
  throw new Error(`${path}: still busy after retries`);
}

async function design() {
  const out = new URL("../../voice-previews/", import.meta.url);
  mkdirSync(out, { recursive: true });
  const takes = [];
  for (const [direction, voice_description] of Object.entries(DIRECTIONS)) {
    console.log(`designing ${direction}...`);
    const result = await call("/text-to-voice/design?output_format=mp3_44100_128", {
      voice_description,
      text: SAMPLE,
      model_id: "eleven_ttv_v3",
      guidance_scale: 4,
    });
    result.previews.forEach((p, i) => {
      const file = `${direction}-${i + 1}.mp3`;
      writeFileSync(new URL(file, out), Buffer.from(p.audio_base_64, "base64"));
      takes.push({ file, direction, id: p.generated_voice_id, seconds: p.duration_secs, voice_description });
    });
  }
  writeFileSync(new URL("takes.json", out), JSON.stringify(takes, null, 2));
  const rows = takes
    .map((t) => `<li><b>${t.file}</b> <audio controls src="${t.file}"></audio><br><code>${t.id}</code></li>`)
    .join("\n");
  writeFileSync(
    new URL("index.html", out),
    `<!doctype html><meta charset="utf-8"><title>Timoney voice takes</title>` +
      `<body style="font:16px system-ui;max-width:760px;margin:40px auto;background:#14110f;color:#efe7dc">` +
      `<h1>Timoney voice takes</h1><p>${SAMPLE}</p><ol>${rows}</ol></body>`,
  );
  console.log(`wrote ${takes.length} takes to voice-previews/ (open index.html)`);
}

async function save(generated_voice_id, name = "Timoney") {
  if (!generated_voice_id) throw new Error("usage: save <generated_voice_id> [name]");
  const result = await call("/text-to-voice", {
    voice_name: name,
    voice_description: "Timoney, Tim's AI: warm, quick, honest, a little funny. Designed, not cloned.",
    generated_voice_id,
    labels: { project: "timoney" },
  });
  console.log(`saved. Add to .env:\nELEVENLABS_VOICE_ID=${result.voice_id}`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "design") await design();
else if (command === "save") await save(...args);
else {
  console.error("usage: design_voice.mjs design | save <generated_voice_id> [name]");
  process.exit(1);
}
