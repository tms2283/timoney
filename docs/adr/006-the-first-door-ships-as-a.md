# ADR-006: The first door ships as a private Claude artifact

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High
**Reversibility:** Easy, because the door is an adapter.

## Context
Tim said build it and has no hosting, keys or voice accounts ready. tmschmoyer.com is not live. The artifact runtime offers a model, storage, speech to text and text to speech.

## Decision
v0.1 of the company-site door is one HTML file, bundled with esbuild, published as a private artifact. `src/adapters/artifact.ts` maps `sample` to MindPort and `db` to StorePort and wraps `tts` and `dictation`.

## Alternatives considered
- Wait for hosting and keys: nothing for Tim to try.
- A local dev server only: Tim would need to run it; no storage Claude can read.

## Consequences
- **Positive:** A Timoney Tim can talk to today; the outbox is readable by Claude.
- **Negative:** Only people in Tim's Claude organisation can use it; the stand-in voice is not Timoney's.
- **Risks:** Runtime behaviour differs from the docs; every capability is optional in the door.

## Traceability
- **Planner element(s):** Company-site door; text before voice
- **Affected modules:** adapters/artifact.ts, doors/site/*
- **Affected contracts:** MindPort, StorePort
- **Related ADRs:** 001, 008
