# Timoney

Timoney (said "Tih-muh-nee") is the public persona agent for Tim Schmoyer's AI engineering
business: an AI salesman who can state a fact about Tim only by citing a ledger of facts
with evidence. Code checks every reply before a visitor sees or hears it.

- Design plan: https://claude.ai/artifact/4DJZbrzrJ9MHDQhzjoR4iw
- Build blueprint: [docs/blueprint.md](docs/blueprint.md)
- Decisions: [docs/adr/](docs/adr/)

## Run it

```
npm install
npm run check        # type check, tests, build the door
```

`dist/index.html` is the company-site door as one file. It is published as a private
Claude artifact, which supplies the model, storage and a stand-in voice.

## Talk to him live (0.4)

```
cp .env.example .env     # add ANTHROPIC_API_KEY; ElevenLabs, Deepgram and an avatar are optional
npm install && npm run build:live
node --env-file=.env dist/server.mjs     # then open http://localhost:8787
```

No keys yet? `TIMONEY_REHEARSAL=1 node dist/server.mjs` runs the page with canned replies.
Drop a `.glb` or `.vrm` onto the page to try any face, or set `TIMONEY_AVATAR`.

### His face

Timoney's face is his own: a porcelain bust in a navy suit and amber tie, with molded
hair, speaker-puck ears and glowing amber eyes. It is built entirely in code by
`scripts/avatar/build_timoney.py` (Blender 5 as a Python package: `pip install bpy`), so
every shape is reviewable and the model can be rebuilt or restyled in one run. It carries
30 ARKit-named blendshapes (jaw, 15 mouth shapes, blinks, squints, wide eyes, brows,
cheeks) plus eye and head nodes, which the live page drives for lip sync, gaze, blinks,
moods and head motion. The eyes close by squashing the lens, not with lids, because a
squash blends cleanly at every weight. `npx esbuild scripts/avatar/preview.ts` builds a
pose harness for screenshots.

### His voice

Designed, not cloned: `node --env-file=.env scripts/voice/design_voice.mjs design` asks
ElevenLabs Voice Design for three takes on each of three directions (warm baritone,
bright showman, calm confidant) and writes them to `voice-previews/` with a page to
compare them. `... design_voice.mjs save <generated_voice_id>` keeps the one you pick
and prints the `ELEVENLABS_VOICE_ID` line for `.env`.

How the live loop stays fast and honest (ADR-011): the mind writes one segment per line,
each line is fact-checked and spoken as soon as it passes, drafting starts when the
recogniser thinks you are probably done, and talking over him stops him at once.
Nothing that fails the check is ever voiced.

## What is built (0.3)

The core (`src/core`): ledger, reply contract, truth gate, gap tracker, bench, turn engine.
One door (`src/doors/site`): chat, a receipt per reply, fact approvals, the bench view,
the machine view. Tests include replies a jailbroken model might produce.

Three of Tim's rules are enforced in code (ADR-010):

- He may say something is not built yet. He may never say or imply Tim can't.
- Every ask he cannot answer from the ledger is written down.
- Nothing is built because somebody asked. A not-yet ask gets a size and an estimate
  from the evaluator and a claim ticket. Only when the visitor books a time to come back
  does it become a work order, and large ones wait for Tim. A scheduled worker
  (`bench/WORKER.md`) builds a demo from each work order and stops for Tim's approval.

## What is not built yet

A run against the live model and voice providers (needs keys), Tim's own 3D character
wired in (the page can load it; his files are not in the repo yet), the switch-sides act, the agent door's protocols, and a public
page. The scheduled worker has not completed a real build yet. See the blueprint, phase 5.

## Editing what he may say

- `seed/ledger.draft.json`: the facts. Every one needs evidence.
- `seed/rulebook.json`: door rules, every fixed line (opening, not-yet lines, booking lines,
  fallback) and the bench settings (estimate days by size, sizes held for Tim, daily cap).
- `seed/character.json`: voice rules and registers.
