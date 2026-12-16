# ADR-011: Live voice is cascaded, and the gate checks one segment at a time

**Status:** Proposed
**Date:** 2026-12-16
**Deciders:** Claude; Tim to review
**Confidence:** Medium. Latency numbers are estimates until the live run.
**Reversibility:** Moderate. The core change is additive; the server and door are new.

## Context
Tim's own ChatGPT voice agents answer fast, can be interrupted, and have custom 3D faces with eye tracking and emotions. Timoney 0.3 waited for a whole reply, checked it, then read it out with a stand-in voice: two to four seconds of silence per turn. ADR-008 left full duplex open.

Speech-to-speech models (one model hears and speaks) are the fastest, but they speak while they think. Nothing can check a sentence before the visitor hears it, which breaks ADR-003.

## Decision
A cascaded loop that keeps the gate in front of every spoken word but stops it from adding a wait:

1. **Line-per-segment contract.** For voice the mind writes one JSON object per line, header (`{"gap":...}`) first, then segments (`core/stream.ts`). The header comes first so the gate knows whether a "no" was written down before it passes a segment that says no.
2. **Per-segment gate.** `checkLiveSegment` runs the same checks as `checkDraft` (they share `checkPart`) on one segment; `releaseLive` mints a speakable `GatedReply` for it. He starts talking when the first segment passes, not when the reply ends.
3. **Failure rules.** Before anything is spoken, a failed segment means redraft, as before. After he has started, a failed segment means he stops there. Nothing that failed is ever voiced. The receipt records the cut.
4. **Second reader only where needed.** Segments with soft flags wait for the second reader; clean segments do not. In strict mode a soft flag is a rejection.
5. **Speculative drafting.** Deepgram Flux reports an early "probably done". Drafting starts then, and gated parts are held. On the real end of turn the held parts go straight to the voice. If the visitor keeps talking, the draft is thrown away.
6. **Barge-in.** The browser's voice detector stops playback locally within a frame and reports how many characters were heard. The server aborts the draft and cancels the voice context. History keeps only what was heard.
7. **Faces are rigs.** `FaceDriver` turns speech timing, loudness, stage and mood into a `FaceState`. `ModelRig` drives a GLB/VRM (Oculus visemes, ARKit blendshapes or VRM expressions, plus eye and head bones). `DiscRig` is the 2D stand-in. Moods come from the kind of gated line, not from the model.

Defaults, each a setting: Claude Opus 5.5 at low effort with fast mode and a cached system prompt for the spoken reply; Claude Haiku 5.5 for the second reader and sizing; ElevenLabs Flash v2.5 over the multi-context WebSocket with character alignment for lip sync; Deepgram Flux for ears and turn detection.

## Alternatives considered
- **Speech-to-speech model (GPT realtime, Gemini Live).** About 300 ms faster per turn, but there is no point where a sentence can be checked before it is heard. It could come back as an "unchecked" register that is labelled as such, never as the default.
- **Gate the whole reply, then stream audio.** Simple, but the wait is the full reply's length.
- **Filler words while checking** ("hmm, let me think"). Hides the wait but adds words the gate did not approve, and it gets old.

## Consequences
- **Positive:** First audio is about the time to write and check one short sentence plus first audio from the voice. The gate's guarantees are unchanged. Every provider sits behind a port.
- **Negative:** He can stop mid-reply when a later segment fails. The prompt asks for the answering line first so a cut reply still answers.
- **Risks:** Recogniser and voice latency vary by region; measure on the real host. A visitor's speakers can trigger barge-in if echo cancellation fails; the detector needs 120 ms of voice above an adaptive floor.

## Traceability
- **Planner element(s):** Voice is the medium; truth is a gate, lifelikeness is the score; Tim designs the face
- **Affected modules:** core/stream.ts, core/gate.ts, core/live.ts, core/prompt.ts, adapters/claude.ts, adapters/elevenlabs.ts, adapters/deepgram.ts, server/*, doors/live/*
- **Affected contracts:** StreamMindPort, LiveReceipt, the wire protocol in server/protocol.ts
- **Related ADRs:** 002, 003, 004, 008
